import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {fake, makeSettings, settle} from './gjs-fake.js';
import {parseList} from '../../lib/settings.js';
import {resetProgramNotices} from '../../lib/programs.js';

// After gjs-fake.js: the indicator imports gi:// modules statically.
const {indicatorDescriptor} = await import('../../indicators/media.js');

const FILM = {id: 'f1', kind: 'video', name: 'Film', url: 'https://v.test/f1',
    position: ''};

beforeEach(() => fake.reset());

function media(entries = [FILM]) {
    const settings = makeSettings({'media': JSON.stringify(entries)});
    fake.settings = settings;
    return indicatorDescriptor.ctor({
        extension: {getSettings: () => settings}, openPrefs() {}});
}

const texts = menu => menu.items.map(i => i.text);

function row(ind, name) {
    const found = ind.menu.items.find(i => i.text.startsWith(name));
    assert.ok(found, `row ${name}`);
    return found;
}

test('a film row offers Browser, mpv and Edit', () => {
    const ind = media();
    const sub = texts(row(ind, 'Film').menu);
    for (const label of ['▶ Browser', '▶ mpv', '✎ Edit'])
        assert.ok(sub.includes(label), label);
    assert.equal(sub.at(-1), '✎ Edit');
    assert.ok(texts(ind.menu).includes('+ Add media…'));
});

test('the media dialog refuses an empty URL, nothing saved', () => {
    const ind = media([]);
    ind.menu.items.find(i => i.text === '+ Add media…').activate();
    const dialog = fake.dialogs.at(-1);
    dialog._nameEntry.set_text('No link');
    dialog._urlEntry.set_text('   ');
    dialog.buttons.find(b => b.default).action();
    assert.notEqual(dialog.closed, true, 'the dialog stays open');
    assert.equal(fake.settings.get_string('media'), '[]');

    dialog._urlEntry.set_text('https://v.test/ok');
    dialog.buttons.find(b => b.default).action();
    assert.equal(dialog.closed, true);
    assert.deepEqual(parseList(fake.settings.get_string('media'))
        .map(e => [e.name, e.url]), [['No link', 'https://v.test/ok']]);
});

async function mpvStart(position) {
    fake.reset();
    fake.programs = ['mpv'];
    const ind = media([{...FILM, position}]);
    ind.menu.items.find(i => i.text.startsWith('Film')).menu.items
        .find(i => i.text === '▶ mpv').activate();
    await settle();
    const mpv = fake.spawned.find(s => s.argv[0] === 'mpv');
    assert.ok(mpv, 'mpv runs');
    return mpv.argv.filter(a => a.startsWith('--start='));
}

test('mpv starts at the position written as HH:MM:SS', async () => {
    assert.deepEqual(await mpvStart('65'), ['--start=00:01:05']);
    assert.deepEqual(await mpvStart('1:05'), ['--start=00:01:05']);
    assert.deepEqual(await mpvStart('01:02:03'), ['--start=01:02:03']);
    assert.deepEqual(await mpvStart(''), []);
    assert.deepEqual(await mpvStart('xx'), []);
});

test('without mpv, the mpv item notifies once and runs nothing',
    async () => {
        resetProgramNotices();
        const ind = media();
        for (let i = 0; i < 2; i++) {
            row(ind, 'Film').menu.items.find(i => i.text === '▶ mpv')
                .activate();
            await settle();
        }
        assert.deepEqual(fake.spawned, []);
        assert.deepEqual(fake.notified.map(n => n[1]),
            ['mpv is missing: install it to use this action.']);
    });
