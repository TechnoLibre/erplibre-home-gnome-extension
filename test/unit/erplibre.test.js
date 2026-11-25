import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync}
    from 'node:fs';
import {join} from 'node:path';
import {fake, makeSettings, schemaDefaults, settle} from './gjs-fake.js';
import {masterPasswordCache, cacheKey} from '../../lib/keepass.js';
import {parseList} from '../../lib/settings.js';
import {resetProgramNotices} from '../../lib/programs.js';

// After gjs-fake.js: the indicator imports gi:// modules statically.
const {indicatorDescriptor} = await import('../../indicators/erplibre.js');

const INSTANCE = {
    id: 'r1', type: 'remote', name: 'R', url: 'https://erp.test',
    keepass_db: '/v/team.kdbx', keepass_entry: 'erp/admin',
    auto_login_method: 'selenium',
};

beforeEach(() => {
    fake.reset();
    resetProgramNotices();
    fake.programs = ['keepassxc-cli', 'keepassxc', 'xdotool'];
    masterPasswordCache.clear();
    // keepassxc-cli answers the attribute it is asked for.
    fake.onSpawn = argv => (argv[0] === 'keepassxc-cli'
        ? {stdout: {username: 'admin', password: 's3cret'}[argv[3]] + '\n'}
        : {});
});

function erplibre(instance = INSTANCE, overrides = {}) {
    const settings = makeSettings({'erplibre-auto-detect': false,
        'instances': JSON.stringify(instance ? [instance] : []),
        ...overrides});
    fake.settings = settings;
    return indicatorDescriptor.ctor({
        extension: {getSettings: () => settings, path: fake.root},
        openPrefs() {}});
}

function find(menu, label) {
    for (const it of menu.items) {
        if (it.text === label) return it;
        const found = it.menu ? find(it.menu, label) : null;
        if (found) return found;
    }
    return null;
}

/** The item labelled `label` in `menu`, searched through sub-menus. */
function item(menu, label) {
    const found = find(menu, label);
    assert.ok(found, `menu item ${label}`);
    return found;
}

async function activate(ind, label) {
    item(item(ind.menu, `⚪ ${INSTANCE.name}`).menu, label).activate();
    await settle();
}

function cachePassword(instance = INSTANCE) {
    masterPasswordCache.set(cacheKey({db: instance.keepass_db,
        keyfile: instance.keepass_keyfile,
        yubikey_serial: instance.keepass_yubikey_serial}), 'master');
}

const spawnedOutside = () => fake.spawned.map(s => s.argv)
    .filter(a => a[0] !== 'keepassxc-cli');

test('Open in KeePassXC opens the database with its key file', async () => {
    await activate(erplibre({...INSTANCE, keepass_keyfile: '/v/k.key'}),
        'Open in KeePassXC');
    assert.deepEqual(spawnedOutside(),
        [['keepassxc', '/v/team.kdbx', '--keyfile', '/v/k.key']]);

    fake.spawned = [];
    await activate(erplibre(), 'Open in KeePassXC');
    assert.deepEqual(spawnedOutside(), [['keepassxc', '/v/team.kdbx']]);
});

function projectWithVenv() {
    const root = join(fake.root, 'checkout');
    const bin = join(root, '.venv.erplibre', 'bin');
    mkdirSync(bin, {recursive: true});
    writeFileSync(join(bin, 'python'), '#!/bin/sh\n');
    chmodSync(join(bin, 'python'), 0o755);
    return root;
}

test('selenium auto-login runs web_login.py in .venv.erplibre', async () => {
    const root = projectWithVenv();
    cachePassword();
    await activate(erplibre(INSTANCE, {'git-sync-path': root}),
        'Auto-login (selenium)');
    assert.deepEqual(spawnedOutside(), [[
        `${root}/.venv.erplibre/bin/python`,
        `${root}/script/selenium/web_login.py`,
        '--url', 'https://erp.test', '--default_email_auth', 'admin',
        '--default_password_auth_env', 'ERPLIBRE_HOME_LOGIN_PASSWORD',
    ]]);
    const login = fake.spawned.find(s => s.argv[0] !== 'keepassxc-cli');
    assert.deepEqual(login.env, {ERPLIBRE_HOME_LOGIN_PASSWORD: 's3cret'});
    assert.equal(login.stdin, null);
});

const XDOTOOL = [
    ['xdg-open', 'https://erp.test'],
    ['sleep', '2'],
    ['xdotool', 'type', 'admin'],
    ['xdotool', 'key', 'Tab'],
    ['xdotool', 'type', '--file', '-'],
    ['xdotool', 'key', 'Return'],
];

/** The password reaches xdotool on stdin, never in an argv. */
function assertXdotoolStdin() {
    const outside = fake.spawned.filter(s => s.argv[0] !== 'keepassxc-cli');
    assert.deepEqual(outside.filter(s => s.stdin !== null)
        .map(s => [s.argv, s.stdin]),
    [[['xdotool', 'type', '--file', '-'], 's3cret']]);
    assert.ok(!outside.some(s => s.argv.includes('s3cret')));
}

test('xdotool auto-login opens the URL, then types the login', async () => {
    cachePassword();
    const inst = {...INSTANCE, auto_login_method: 'xdotool'};
    await activate(erplibre(inst), 'Auto-login (xdotool)');
    assert.deepEqual(spawnedOutside(), XDOTOOL);
    assertXdotoolStdin();
});

test('selenium without .venv.erplibre falls back to xdotool', async () => {
    cachePassword();
    await activate(erplibre(INSTANCE,
        {'git-sync-path': join(fake.root, 'no-venv')}),
    'Auto-login (selenium)');
    assert.deepEqual(spawnedOutside(), XDOTOOL);
    assertXdotoolStdin();
    assert.equal(fake.notified.length, 1);
});

function unlockDialogs() {
    return fake.dialogs.filter(d => d._entry);
}

test('a fresh cached master password unlocks without a prompt', async () => {
    const ind = erplibre();
    await activate(ind, 'Copy username');
    const [dialog] = unlockDialogs();
    assert.equal(dialog.opened, true);
    assert.deepEqual(fake.spawned, []);

    dialog._entry.set_text('master');
    dialog.buttons.find(b => b.default).action();
    await settle();
    assert.deepEqual(fake.clipboard, ['admin']);

    await activate(ind, 'Copy password');
    assert.equal(unlockDialogs().length, 1);
    assert.deepEqual(fake.clipboard, ['admin', 's3cret']);
    assert.deepEqual(fake.spawned.map(s => s.stdin),
        ['master\n', 'master\n']);
});

const UUID4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Save the add-instance dialog with `fields`, then the stored list. */
function addRemote(fields) {
    const ind = erplibre(null);
    item(ind.menu, '+ Add remote instance…').activate();
    const dialog = fake.dialogs.at(-1);
    for (const [k, v] of Object.entries(fields))
        dialog._fields[k].set_text(v);
    dialog.buttons.find(b => b.default).action();
    return parseList(fake.settings.get_string('instances'));
}

test('a remote instance is stored as type remote with a uuid', () => {
    const [entry] = addRemote({name: 'Prod', url: 'https://erp.test',
        keepass_db: '/v/team.kdbx', keepass_entry: 'erp/admin',
        auto_login_method: 'xdotool'});
    assert.match(entry.id, UUID4);
    assert.equal(entry.type, 'remote');
    assert.equal(entry.local_path, '');
    assert.equal(entry.name, 'Prod');
    assert.equal(entry.url, 'https://erp.test');
    assert.equal(entry.port, 8069);
    assert.equal(entry.keepass_db, '/v/team.kdbx');
    assert.equal(entry.keepass_entry, 'erp/admin');
    assert.equal(entry.auto_login_method, 'xdotool');
});

test('an unknown login method is stored as selenium', () => {
    for (const [given, stored] of [['none', 'none'], ['xdotool', 'xdotool'],
        ['selenium', 'selenium'], ['', 'selenium'], ['robot', 'selenium']]) {
        fake.reset();
        const [entry] = addRemote({name: 'P', url: 'https://erp.test',
            auto_login_method: given});
        assert.equal(entry.auto_login_method, stored, given);
    }
});

// ------------------------------------------------- menu, scan, dialogs

/** Directories that look like ERPLibre checkouts, under fake.root. */
function checkouts(...names) {
    return names.map(n => {
        const dir = join(fake.root, n);
        mkdirSync(join(dir, '.git'), {recursive: true});
        writeFileSync(join(dir, 'env_var.sh'),
            'export ERPLIBRE_PORT_HTTP=8071\n');
        return dir;
    });
}

/** Answer the glob scan of detectLocalInstancesGjs with `dirs`. */
function answerScan(dirs) {
    const scans = [];
    const previous = fake.onSpawn;
    fake.onSpawn = (argv, record) => {
        if (argv[0] === '__sync__') {
            scans.push(argv[1]);
            return {stdout: dirs.join('\n') + '\n'};
        }
        return previous(argv, record);
    };
    return scans;
}

const texts = menu => menu.items.map(i => i.text);

test('local instances come from the pattern only with auto-detect on',
    async () => {
        const [dir] = checkouts('erplibre01');
        const scans = answerScan([dir]);
        const ind = erplibre(null, {'erplibre-auto-detect': false,
            'erplibre-local-pattern': `${fake.root}/erplibre*`});
        await settle();
        assert.deepEqual(scans, []);
        assert.ok(texts(ind.menu).includes('(no local instances)'));

        fake.settings.set_boolean('erplibre-auto-detect', true);
        await settle();
        assert.equal(scans.length, 1);
        assert.match(scans[0], new RegExp(`for d in ${fake.root}/erplibre\\*;`));
        assert.ok(find(ind.menu, '⚪ erplibre01'), 'the local row');

        fake.settings.set_string('erplibre-local-pattern', '~/odoo*');
        await settle();
        assert.equal(scans.length, 2);
        assert.match(scans[1], new RegExp(`for d in ${fake.env.HOME}/odoo\\*;`));

        fake.settings.set_boolean('erplibre-auto-detect', false);
        await settle();
        assert.equal(scans.length, 2);
        assert.equal(find(ind.menu, '⚪ erplibre01'), null);
    });

async function localIndicator(overrides = {}) {
    const [dir] = checkouts('erplibre01');
    answerScan([dir]);
    fake.programs = ['gnome-terminal', 'keepassxc-cli'];
    const ind = erplibre(null, {'erplibre-auto-detect': true,
        'erplibre-local-pattern': `${fake.root}/erplibre*`, ...overrides});
    await settle();
    return {ind, dir};
}

test('Start server runs make run in the local path, local only',
    async () => {
        const {ind, dir} = await localIndicator({'instances':
            JSON.stringify([INSTANCE])});
        item(item(ind.menu, '⚪ erplibre01').menu, 'Start server').activate();
        await settle();
        assert.deepEqual(spawnedOutside().filter(a => a[0] !== '__sync__'),
            [['gnome-terminal', `--working-directory=${dir}`, '--', 'bash',
                '-lc', 'make run; exec bash']]);
        assert.equal(find(item(ind.menu, `⚪ ${INSTANCE.name}`).menu,
            'Start server'), null);
    });

test('without a terminal Start server and TODO notify', async () => {
    const {ind} = await localIndicator();
    fake.programs = [];
    for (const label of ['Start server', 'TODO']) {
        fake.notified = [];
        item(item(ind.menu, '⚪ erplibre01').menu, label).activate();
        await settle();
        assert.equal(fake.notified.length, 1, label);
        assert.match(fake.notified[0][1], /No terminal found/, label);
    }
    assert.deepEqual(fake.spawned.filter(s => s.argv[0] !== '__sync__'), []);
});

test('the login method none hides Auto-login', () => {
    const ind = erplibre({...INSTANCE, auto_login_method: 'none'});
    const sub = item(ind.menu, `⚪ ${INSTANCE.name}`).menu;
    assert.deepEqual(texts(sub), ['Open URL', 'Copy username',
        'Copy password', 'Open in KeePassXC', 'Edit instance']);
});

test('the KeePassXC items need both a database and an entry', () => {
    for (const missing of ['keepass_db', 'keepass_entry']) {
        fake.reset();
        const ind = erplibre({...INSTANCE, [missing]: ''});
        const sub = item(ind.menu, `⚪ ${INSTANCE.name}`).menu;
        assert.deepEqual(texts(sub), ['Open URL', 'Edit instance'], missing);
    }
});

test('Copy username and password copy what keepassxc-cli shows',
    async () => {
        const shown = readFileSync(new URL(
            '../fixtures/keepassxc-cli-show.txt', import.meta.url), 'utf8');
        fake.onSpawn = argv => (argv[0] === 'keepassxc-cli'
            ? {stdout: argv[3] === 'username' ? shown : 'pw-invented\n'}
            : {});
        cachePassword();
        const ind = erplibre();
        await activate(ind, 'Copy username');
        await activate(ind, 'Copy password');
        assert.deepEqual(fake.clipboard, [shown.replace(/\n$/, ''),
            'pw-invented']);
        assert.deepEqual(fake.spawned.map(s => s.argv), [
            ['keepassxc-cli', 'show', '-a', 'username', '/v/team.kdbx',
                'erp/admin'],
            ['keepassxc-cli', 'show', '-a', 'password', '/v/team.kdbx',
                'erp/admin']]);
    });

/** Every regular file under `dir`, recursively. */
function filesUnder(dir) {
    return readdirSync(dir, {recursive: true, withFileTypes: true})
        .filter(e => e.isFile())
        .map(e => join(e.parentPath ?? e.path, e.name));
}

test('the master password reaches keepassxc-cli stdin, nothing else',
    async () => {
        const MASTER = 'Inv3nted-Master-Pw';
        const ind = erplibre();
        await activate(ind, 'Copy username');
        const [dialog] = unlockDialogs();
        dialog._entry.set_text(MASTER);
        dialog.buttons.find(b => b.default).action();
        await settle();
        await activate(ind, 'Copy password');
        assert.deepEqual(fake.clipboard, ['admin', 's3cret']);

        assert.deepEqual(fake.spawned.map(s => s.stdin),
            [`${MASTER}\n`, `${MASTER}\n`]);
        for (const s of fake.spawned) {
            assert.ok(!s.argv.join(' ').includes(MASTER), 'not in an argv');
            assert.ok(!JSON.stringify(s.env ?? {}).includes(MASTER));
        }
        for (const file of filesUnder(fake.root))
            assert.ok(!readFileSync(file, 'utf8').includes(MASTER), file);
        for (const key of schemaDefaults().keys()) {
            const value = fake.settings.get_value(key).deep_unpack();
            assert.ok(!JSON.stringify(value).includes(MASTER), key);
        }
        assert.ok(!JSON.stringify(fake.notified).includes(MASTER));
    });

test('a wrong master password notifies and prompts again once',
    async () => {
        let calls = 0;
        fake.onSpawn = argv => {
            if (argv[0] !== 'keepassxc-cli') return {};
            calls++;
            return calls === 1 ? {exit: 1} : {stdout: 'admin\n'};
        };
        const ind = erplibre();
        await activate(ind, 'Copy username');
        unlockDialogs()[0]._entry.set_text('wrong');
        unlockDialogs()[0].buttons.find(b => b.default).action();
        await settle();
        assert.deepEqual(fake.notified.map(n => n[1]),
            ['KeePassXC unlock failed']);
        assert.equal(unlockDialogs().length, 2, 'prompted again');
        assert.equal(unlockDialogs()[1].opened, true);
        assert.equal(masterPasswordCache.get(cacheKey({
            db: INSTANCE.keepass_db})), undefined, 'the cache is cleared');
        unlockDialogs()[1]._entry.set_text('master');
        unlockDialogs()[1].buttons.find(b => b.default).action();
        await settle();
        assert.deepEqual(fake.clipboard, ['admin']);
    });

test('a second wrong master password stops prompting', async () => {
    fake.onSpawn = argv => (argv[0] === 'keepassxc-cli' ? {exit: 1} : {});
    const ind = erplibre();
    await activate(ind, 'Copy username');
    for (const i of [0, 1]) {
        unlockDialogs()[i]._entry.set_text(`wrong${i}`);
        unlockDialogs()[i].buttons.find(b => b.default).action();
        await settle();
    }
    assert.equal(unlockDialogs().length, 2);
    assert.equal(fake.notified.length, 2);
    assert.deepEqual(fake.clipboard, []);
});

test('the menu ends with Add remote and Re-scan local', () => {
    const ind = erplibre();
    assert.deepEqual(texts(ind.menu).slice(-3),
        ['', '+ Add remote instance…', '🔄 Re-scan local']);
});

test('Edit instance opens the instance dialog prefilled', () => {
    const ind = erplibre();
    item(item(ind.menu, `⚪ ${INSTANCE.name}`).menu, 'Edit instance')
        .activate();
    const dialog = fake.dialogs.at(-1);
    assert.equal(dialog.opened, true);
    assert.deepEqual(Object.fromEntries(Object.entries(dialog._fields)
        .map(([k, e]) => [k, e.get_text()])), {
        name: 'R', url: 'https://erp.test', port: '',
        keepass_db: '/v/team.kdbx', keepass_keyfile: '',
        keepass_yubikey_slot: '', keepass_yubikey_serial: '',
        keepass_entry: 'erp/admin', auto_login_method: 'selenium'});
    assert.deepEqual(dialog.buttons.map(b => b.label),
        ['Delete', 'Cancel', 'Save']);
});

test('the instance dialog marks xdotool as experimental', () => {
    const before = fake.widgets.length;
    const ind = erplibre(null);
    item(ind.menu, '+ Add remote instance…').activate();
    const made = fake.widgets.slice(before);
    const method = fake.dialogs.at(-1)._fields.auto_login_method;
    assert.match(method.props.hint_text, /xdotool \(experimental\)/);
    assert.ok(made.some(w => w.type === 'Label' &&
        /xdotool.*experimental/i.test(w.props.text ?? '')),
    'a line under the field says why');
});

test('Edit on a local instance keeps it local, KeePassXC across scans',
    async () => {
        const {ind, dir} = await localIndicator();
        item(item(ind.menu, '⚪ erplibre01').menu, 'Edit instance')
            .activate();
        const dialog = fake.dialogs.at(-1);
        dialog._fields.keepass_db.set_text('/v/team.kdbx');
        dialog._fields.keepass_entry.set_text('erp/admin');
        dialog.buttons.find(b => b.default).action();
        await settle();
        const saved = parseList(fake.settings.get_string('instances'));
        assert.deepEqual(saved.map(e => [e.id, e.type, e.local_path]),
            [[`local:${dir}`, 'local', dir]]);
        // Not listed among the remote ones.
        assert.ok(texts(ind.menu).includes('(no remote instances — use Add)'));

        item(ind.menu, '🔄 Re-scan local').activate();
        await settle();
        const sub = item(ind.menu, '⚪ erplibre01').menu;
        for (const label of ['Start server', 'Copy username',
            'Open in KeePassXC'])
            assert.ok(find(sub, label), label);

        // Edited again: the same entry is updated, not duplicated.
        item(sub, 'Edit instance').activate();
        fake.dialogs.at(-1)._fields.name.set_text('Mine');
        fake.dialogs.at(-1).buttons.find(b => b.default).action();
        await settle();
        assert.equal(parseList(fake.settings.get_string('instances')).length,
            1);
        assert.ok(find(ind.menu, '⚪ Mine'));
    });

test('without keepassxc-cli the KeePassXC actions notify once', async () => {
    fake.programs = [];
    const ind = erplibre();
    await activate(ind, 'Copy username');
    await activate(ind, 'Copy password');
    await activate(ind, 'Auto-login (selenium)');
    assert.deepEqual(unlockDialogs(), [], 'no master password asked');
    assert.deepEqual(fake.spawned, []);
    assert.deepEqual(fake.notified.map(n => n[1]),
        ['keepassxc-cli is missing: install it to use this action.']);
    await activate(ind, 'Open in KeePassXC');
    assert.equal(fake.notified.length, 2, 'keepassxc has its own notice');
    assert.deepEqual(fake.spawned, []);
});
