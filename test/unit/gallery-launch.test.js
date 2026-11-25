import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync}
    from 'node:fs';
import {join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {answer, fake, makeSettings, settle} from './gjs-fake.js';
import {
    GALLERY_ACTION_HEADER, launchRefusal, galleryTargets,
} from '../../lib/gallery-launch.js';

// After gjs-fake.js: the indicator imports gi:// modules statically.
const {indicatorDescriptor: controllerDescriptor} =
    await import('../../indicators/controller.js');

test('GALLERY_ACTION_HEADER: the header the gallery requires to act', () => {
    assert.equal(GALLERY_ACTION_HEADER, 'X-Stream-Deck-Gallery');
});

test('launchRefusal: a gallery without the header gives its line', () => {
    const body = JSON.stringify(
        {error: 'missing X-Stream-Deck-Gallery header'});
    assert.equal(launchRefusal(403, body),
        'missing X-Stream-Deck-Gallery header');
});

test('launchRefusal: a 2xx answer is no refusal', () => {
    assert.equal(launchRefusal(200, '{"ok": true}'), null);
    assert.equal(launchRefusal(204, ''), null);
});

test('launchRefusal: 403 gives the gallery error line', () => {
    const body = JSON.stringify({error: 'Games are disabled (GAMES=off).'});
    assert.equal(launchRefusal(403, body),
        'Games are disabled (GAMES=off).');
});

test('launchRefusal: 404 gives the gallery error line', () => {
    const body = JSON.stringify({error: 'Game not found: nope'});
    assert.equal(launchRefusal(404, body), 'Game not found: nope');
});

test('launchRefusal: 503 gives the gallery error line', () => {
    const body = JSON.stringify(
        {error: 'No terminal found (tried gnome-terminal, xterm)'});
    assert.equal(launchRefusal(503, body),
        'No terminal found (tried gnome-terminal, xterm)');
});

test('launchRefusal: a body without error falls back on the status', () => {
    assert.equal(launchRefusal(500, 'oops'), 'HTTP 500');
    assert.equal(launchRefusal(500, '{"error": 3}'), 'HTTP 500');
    assert.equal(launchRefusal(500, '{"error": "  "}'), 'HTTP 500');
    assert.equal(launchRefusal(502, null), 'HTTP 502');
});

const ROOT = '/opt/depot';
const yes = () => true;

test('galleryTargets: the checkout of the extension comes first', () => {
    const paths = [{label: 'Other', path: '/srv/autre'}];
    assert.deepEqual(galleryTargets(ROOT, paths, yes), [
        {path: ROOT, label: '', own: true, ready: true},
        {path: '/srv/autre', label: 'Other', own: false, ready: true},
    ]);
});

test('galleryTargets: a configured checkout appears once, as its own', () => {
    const paths = [
        {label: 'Here', path: `${ROOT}/`},
        {label: '', path: '/srv/autre'},
        {label: 'Twice', path: '/srv/autre//'},
    ];
    const targets = galleryTargets(ROOT, paths, yes);
    assert.deepEqual(targets.map((t) => [t.path, t.own]),
        [[ROOT, true], ['/srv/autre', false]]);
});

test('galleryTargets: ready comes from the callback, a throw is false', () => {
    const paths = [{path: '/srv/a'}, {path: '/srv/b'}];
    const ready = (p) => {
        if (p === '/srv/b') throw new Error('stat');
        return p === ROOT;
    };
    assert.deepEqual(galleryTargets(ROOT, paths, ready).map((t) => t.ready),
        [true, false, false]);
});

test('galleryTargets: no root, blank or missing paths are skipped', () => {
    const paths = [{path: ''}, {label: 'x'}, null, {path: '/srv/a'}];
    assert.deepEqual(galleryTargets('', paths, yes),
        [{path: '/srv/a', label: '', own: false, ready: true}]);
    assert.deepEqual(galleryTargets('', [], yes), []);
    assert.deepEqual(galleryTargets(ROOT, undefined, yes).length, 1);
});

function find(menu, label) {
    for (const it of menu.items) {
        if (it.text === label) return it;
        const found = it.menu ? find(it.menu, label) : null;
        if (found) return found;
    }
    return null;
}

test('the controller lists the :8042 games and launches one', async () => {
    fake.reset();
    const settings = makeSettings();
    const ind = controllerDescriptor.ctor({
        extension: {getSettings: () => settings, path: fake.root},
        openPrefs() {}});
    fake.http = [];
    ind.menu.emit('open-state-changed', true);
    const list = fake.http.find(m => m.uri.endsWith('/api/games'));
    assert.ok(list, 'the open menu asks the gallery for its games');
    assert.equal(list.method, 'GET');
    assert.equal(list.uri, 'http://localhost:8042/api/games');

    list.callback(list.session,
        {body: JSON.stringify([{id: 'snake', name: 'Snake'}])});
    await settle();
    find(ind.menu, 'Snake').activate();
    const launch = fake.http.at(-1);
    assert.equal(launch.uri, 'http://localhost:8042/launch/snake');
    assert.equal(launch.headers[GALLERY_ACTION_HEADER], '1');
});

// A controller on the fake checkout, its menu opened: the /api/games
// message the open menu sent, not yet answered.
function openedController() {
    const settings = makeSettings();
    const ind = controllerDescriptor.ctor({
        extension: {getSettings: () => settings, path: fake.root},
        openPrefs() {}});
    fake.http = [];
    ind.menu.emit('open-state-changed', true);
    const list = fake.http.find(m => m.uri.endsWith('/api/games'));
    return {ind, list};
}

test('the controller shows the line of a gallery no terminal can serve',
    async () => {
        fake.reset();
        const {ind, list} = openedController();
        answer(list, {body: JSON.stringify([{id: 'snake', name: 'Snake'}])});
        await settle();
        fake.notified = [];
        find(ind.menu, 'Snake').activate();
        const launch = fake.http.at(-1);
        assert.equal(launch.uri, 'http://localhost:8042/launch/snake');
        answer(launch, {status: 503, body: JSON.stringify(
            {error: 'No terminal found (tried gnome-terminal, xterm)'})});
        assert.deepEqual(fake.notified.map(([, body]) => body), [
            'Could not launch snake: No terminal found ' +
                '(tried gnome-terminal, xterm)',
        ]);
    });

// The extension's own sources: every .js file of the repository but its
// tests.
const REPO = fileURLToPath(new URL('../../', import.meta.url));
function extensionSources(dir = REPO) {
    const files = [];
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name.startsWith('.') ||
                ['node_modules', 'test'].includes(entry.name))
                continue;
            files.push(...extensionSources(full));
        } else if (entry.name.endsWith('.js')) {
            files.push(full);
        }
    }
    return files;
}

test('the extension calls no gallery route but /api/games and /launch/<id>',
    () => {
        const routes = new Set();
        for (const file of extensionSources()) {
            const src = readFileSync(file, 'utf8');
            const name = relative(REPO, file);
            assert.doesNotMatch(src,
                /\/(?:stop|api\/restart|api\/saves)(?![\w-])/, name);
            if (/\b8042\b|GALLERY_URL|GALLERY_PORT/.test(src))
                assert.equal(name, 'indicators/controller.js');
            for (const m of src.matchAll(/\$\{GALLERY_URL\}(\/[^`'"\s)]*)/g))
                routes.add(m[1].replace(/\$\{[^}]*\}/g, '<id>'));
        }
        assert.deepEqual([...routes].sort(), ['/api/games', '/launch/<id>']);
    });

// Lays the Stream Deck venv's python and the games' gallery server in the
// fake checkout, so that its folder can start the gallery.
function installGallery() {
    const python = join(fake.root, '.venv.streamdeck/bin/python');
    mkdirSync(join(fake.root, '.venv.streamdeck/bin'), {recursive: true});
    writeFileSync(python, '#!/bin/sh\n');
    chmodSync(python, 0o755);
    const games = join(fake.root, 'script/stream_deck/games');
    mkdirSync(games, {recursive: true});
    writeFileSync(join(games, 'gallery_server.py'), '');
}

test('the Games submenu hides while the games are absent', async () => {
    fake.reset();
    const {ind, list} = openedController();
    assert.equal(ind._gamesSection.visible, false);
    answer(list, {error: 'Connection refused'});
    await settle();
    assert.equal(ind._gamesSection.visible, false);
    // A gallery started from another folder answers: its games show.
    ind.menu.emit('open-state-changed', true);
    answer(fake.http.at(-1), {body: '[]'});
    await settle();
    assert.equal(ind._gamesSection.visible, true);
});

test('the Games submenu shows when the checkout can start the gallery',
    () => {
        fake.reset();
        installGallery();
        const {ind} = openedController();
        assert.equal(ind._gamesSection.visible, true);
    });
