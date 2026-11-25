import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {fake, makeSettings, settle} from './gjs-fake.js';
import {MAX_RECENT, parseList} from '../../lib/settings.js';

// After gjs-fake.js: the indicator imports gi:// modules dynamically.
const {indicatorDescriptor} = await import('../../indicators/pencil.js');

const ENTRY = {id: 'p1', label: 'Lab', path: '/srv/lab',
    default_cmd: 'claude --resume'};

beforeEach(() => {
    fake.reset();
    fake.programs = ['gnome-terminal'];
});

function pencil(paths = [ENTRY], overrides = {}) {
    const settings = makeSettings({'enable-claude-state-watch': false,
        'paths': JSON.stringify(paths), ...overrides});
    fake.settings = settings;
    return indicatorDescriptor.ctor({
        extension: {getSettings: () => settings},
        openPrefs() { pencil.prefsOpened = (pencil.prefsOpened ?? 0) + 1; },
    });
}

/** The last St.Button labelled `label`: the row of the latest build. */
function button(label) {
    const found = fake.widgets.filter(w => w.type === 'Button' &&
        w.props.label === label);
    assert.ok(found.length, `button ${label}`);
    return found.at(-1).widget;
}

async function click(label) {
    button(label).emit('clicked');
    await settle();
}

const terminals = () => fake.spawned.map(s => s.argv)
    .filter(a => a[0] === 'gnome-terminal');

test('Resume runs claude --resume in a terminal at the path', async () => {
    pencil();
    await click('Resume');
    assert.deepEqual(terminals(), [['gnome-terminal',
        '--working-directory=/srv/lab', '--', 'bash', '-lc',
        'claude --resume; exec bash']]);
});

test('Fresh runs claude without a flag at the path', async () => {
    pencil();
    await click('Fresh');
    assert.deepEqual(terminals(), [['gnome-terminal',
        '--working-directory=/srv/lab', '--', 'bash', '-lc',
        'claude; exec bash']]);
});

test('Custom… asks the command, prefilled, and runs what is typed',
    async () => {
        pencil([ENTRY], {'terminal-claude-cmd': 'claude --continue'});
        await click('Custom…');
        assert.deepEqual(terminals(), [], 'nothing runs before the dialog');
        assert.equal(fake.dialogs.length, 1);
        const dlg = fake.dialogs[0];
        assert.equal(dlg.opened, true);
        assert.equal(dlg._entry.get_text(), 'claude --continue');
        dlg._entry.set_text('claude --model opus');
        dlg.buttons.find(b => b.default).action();
        await settle();
        assert.deepEqual(terminals(), [['gnome-terminal',
            '--working-directory=/srv/lab', '--', 'bash', '-lc',
            'claude --model opus; exec bash']]);
    });

test('Custom… cancelled or emptied runs nothing', async () => {
    pencil();
    await click('Custom…');
    fake.dialogs[0].buttons.find(b => b.label === 'Cancel').action();
    await click('Custom…');
    fake.dialogs[1]._entry.set_text('  ');
    fake.dialogs[1].buttons.find(b => b.default).action();
    await settle();
    assert.deepEqual(terminals(), []);
});

test('✎ opens the path dialog prefilled; Save updates the entry',
    async () => {
        pencil();
        await click('✎');
        const dlg = fake.dialogs.at(-1);
        assert.equal(dlg._labelEntry.get_text(), 'Lab');
        assert.equal(dlg._pathEntry.get_text(), '/srv/lab');
        dlg._labelEntry.set_text('Lab 2');
        dlg.buttons.find(b => b.label === 'Save').action();
        assert.deepEqual(parseList(fake.settings.get_string('paths'))
            .map(e => [e.id, e.label, e.path]), [['p1', 'Lab 2', '/srv/lab']]);
    });

test('✎ then Delete removes the entry from paths', async () => {
    const other = {id: 'p2', label: 'Other', path: '/srv/other'};
    pencil([ENTRY, other]);
    // Two rows: the first ✎ is the one of ENTRY.
    fake.widgets.find(w => w.type === 'Button' && w.props.label === '✎')
        .widget.emit('clicked');
    const dlg = fake.dialogs.at(-1);
    const del = dlg.buttons.find(b => b.label === 'Delete');
    assert.ok(del, 'the edit dialog has a Delete button');
    del.action();
    assert.equal(dlg.closed, true);
    assert.deepEqual(parseList(fake.settings.get_string('paths'))
        .map(e => e.id), ['p2']);
});

test('the Add path dialog has no Delete button', () => {
    const ind = pencil();
    ind.menu.items.find(i => i.text === '+ Add path…').activate();
    const dlg = fake.dialogs.at(-1);
    assert.deepEqual(dlg.buttons.map(b => b.label), ['Cancel', 'Save']);
});

test('the menu ends with a separator, Add path and Open prefs', () => {
    const ind = pencil();
    const texts = ind.menu.items.map(i => i.text);
    const add = texts.indexOf('+ Add path…');
    assert.ok(add > 0);
    assert.equal(ind.menu.items[add - 1].text, '', 'a separator before');
    assert.equal(texts[add + 1], '⚙ Open prefs');
    ind.menu.items[add + 1].activate();
    assert.equal(pencil.prefsOpened, 1);
    // What follows is the legend only.
    assert.equal(texts[add + 3], '— Legend —');
});

test('Add path: label, path, a folder chooser and recent paths', async () => {
    const ind = pencil([], {'recent-paths': JSON.stringify(['/srv/r1'])});
    const before = fake.widgets.length;
    ind.menu.items.find(i => i.text === '+ Add path…').activate();
    const dlg = fake.dialogs.at(-1);
    const made = fake.widgets.slice(before);
    assert.deepEqual(made.filter(w => w.type === 'Entry')
        .map(w => w.props.hint_text), ['Label (optional)', '/path/to/project']);
    // The recent path fills the path field.
    made.find(w => w.type === 'Button' && w.props.label === '/srv/r1')
        .widget.emit('clicked');
    assert.equal(dlg._pathEntry.get_text(), '/srv/r1');
    // The chooser asks zenity for a folder and fills the path field.
    fake.onSpawn = argv => (argv[0] === 'zenity'
        ? {stdout: '/srv/picked\n'} : {});
    made.find(w => w.type === 'Button' && w.props.label === '📁')
        .widget.emit('clicked');
    await settle();
    assert.deepEqual(fake.spawned.at(-1).argv.slice(0, 3),
        ['zenity', '--file-selection', '--directory']);
    assert.equal(dlg._pathEntry.get_text(), '/srv/picked');
    dlg._labelEntry.set_text('Picked');
    dlg.buttons.find(b => b.label === 'Save').action();
    assert.deepEqual(parseList(fake.settings.get_string('paths'))
        .map(e => [e.label, e.path]), [['Picked', '/srv/picked']]);
});

test('each launch pushes its path to recent-paths, capped', async () => {
    const many = Array.from({length: MAX_RECENT}, (_v, i) => `/old/${i}`);
    pencil([ENTRY], {'recent-paths': JSON.stringify(many)});
    await click('Resume');
    let recent = parseList(fake.settings.get_string('recent-paths'));
    assert.equal(recent.length, MAX_RECENT);
    assert.equal(recent[0], '/srv/lab');
    assert.ok(!recent.includes(`/old/${MAX_RECENT - 1}`));

    for (const label of ['Fresh', 'Custom…']) {
        fake.settings.set_string('recent-paths', '[]');
        await click(label);
        if (label === 'Custom…') {
            fake.dialogs.at(-1).buttons.find(b => b.default).action();
            await settle();
        }
        recent = parseList(fake.settings.get_string('recent-paths'));
        assert.deepEqual(recent, ['/srv/lab'], label);
    }
});

test('without a terminal a launch notifies and runs nothing', async () => {
    fake.programs = [];
    pencil();
    await click('Resume');
    assert.deepEqual(fake.spawned, []);
    assert.equal(fake.notified.length, 1);
    assert.match(fake.notified[0][1], /No terminal found/);
    assert.equal(fake.settings.get_string('recent-paths'), '[]');
});
