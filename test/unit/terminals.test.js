// indicators/terminals.js on the fakes of gjs-fake.js, its probe reading
// the in-memory fixtures of terminal-fixtures.js.
import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fake, makeSettings, settle} from './gjs-fake.js';
import {memoryIo, stat, terminalFiles} from './terminal-fixtures.js';

// After gjs-fake.js: the indicator imports gi:// modules statically.
const {indicatorDescriptor} = await import('../../indicators/terminals.js');

beforeEach(() => {
    fake.reset();
});

/**
 * A Meta.Window stand-in; `deleted` records its delete() calls, `emit`
 * runs the handlers connected to a signal.
 */
function metaWindow({id, title, wmClass = 'org.gnome.Ptyxis', pid = 400,
    workspace = 0, monitor = 0, userTime = 0}) {
    const handlers = new Map();
    let next = 0;
    const w = {
        deleted: [],
        handlers,
        connect: (signal, cb) => {
            handlers.set(++next, {signal, cb});
            return next;
        },
        disconnect: hid => handlers.delete(hid),
        emit: signal => {
            for (const h of [...handlers.values()])
                if (h.signal === signal) h.cb(w);
        },
        get_stable_sequence: () => id,
        get_title: () => title,
        get_wm_class: () => wmClass,
        get_pid: () => pid,
        get_workspace: () => ({index: () => workspace}),
        is_on_all_workspaces: () => false,
        get_monitor: () => monitor,
        get_user_time: () => userTime,
        delete: time => w.deleted.push(time),
    };
    return w;
}

const SCREENS = [{index: 0, monitors: [{connector: 'eDP-1',
    displayName: 'Built-in'}]}];

/**
 * The indicator over `windows` and the files of terminalFiles(); `ios`
 * records each io it creates, `activated` each window focused.
 */
function indicator({windows = null, settings = {}, files = null,
    extensionPath = '/opt/x'} = {}) {
    fake.settings = makeSettings(settings);
    const wins = windows ?? [
        metaWindow({id: 1, title: 'one', userTime: 5}),
        metaWindow({id: 2, title: 'two', workspace: 1, userTime: 9}),
        metaWindow({id: 3, title: 'console', wmClass: 'org.gnome.Console',
            pid: 600}),
    ];
    const fixture = files ?? terminalFiles();
    const ios = [];
    const activated = [];
    const ind = indicatorDescriptor.ctor({
        extension: {
            path: extensionPath,
            getSettings: () => fake.settings,
            _terminalWindows: () => wins,
            _activateWindow: w => { activated.push(w); return true; },
        },
        openPrefs: () => {},
        makeIo: () => {
            const io = memoryIo(fixture.files, fixture.links);
            ios.push(io);
            return io;
        },
        screens: () => SCREENS,
    });
    return {ind, wins, ios, activated, fixture};
}

/** Every item under `menu`, sections and sub-menus included. */
function allItems(menu) {
    const out = [];
    for (const it of menu.items) {
        out.push(it);
        if (Array.isArray(it.items)) out.push(...allItems(it));
        if (it.menu) out.push(...allItems(it.menu));
    }
    return out;
}

const texts = menu => allItems(menu).map(i => i.text).filter(Boolean);

function find(menu, pred) {
    const it = allItems(menu).find(i => typeof pred === 'string'
        ? i.text === pred : pred(i.text ?? ''));
    assert.ok(it, `menu item ${pred}`);
    return it;
}

async function opened(opts) {
    const t = indicator(opts);
    t.ind.menu.emit('open-state-changed', true);
    await settle(40);
    return t;
}

test('the descriptor: id terminals, on by default', () => {
    assert.equal(indicatorDescriptor.id, 'terminals');
    assert.equal(indicatorDescriptor.defaultEnabled, true);
});

test('nothing is read while the menu stays closed', async () => {
    const {ios} = indicator();
    await settle(40);
    assert.equal(ios.length, 0);
    assert.deepEqual(fake.spawned, []);
});

test('opening the menu lists screens, windows, shells and the total',
    async () => {
        const {ind, ios} = await opened();
        assert.equal(ios.length, 1);
        const all = texts(ind.menu);
        assert.ok(all.includes('Screen 1 — eDP-1 · Built-in'), all);
        assert.ok(all.includes('one · Workspace 1'));
        assert.ok(all.includes('two · Workspace 2'));
        assert.ok(all.includes('console · Workspace 1'));
        assert.ok(all.includes('GPU: unknown')
            || all.some(t => t.startsWith('Screen driven by: ')));
        assert.ok(all.includes(
            'Ptyxis process: 170 MiB, shared by its 2 window(s)'));
        assert.ok(all.includes(
            'bash · /home/u/proj · idle · 40 MiB (+4.0 MiB cache)'), all);
        assert.ok(all.includes('zsh · running: vim · ≈ 16 MiB'));
        assert.ok(all.some(t => t.startsWith('Total: ≈ ')));
        assert.ok(all.some(t => t.startsWith('≈ approximate')));
    });

test('the GPU line comes from the DRM connector of the screen', async () => {
    const fixture = terminalFiles();
    Object.assign(fixture.files, {
        '/sys/class/drm/card0/device/uevent':
            'DRIVER=exgpu\nPCI_ID=ABCD:0100\nPCI_SLOT_NAME=0000:00:02.0\n',
        '/sys/class/drm/card0-eDP-1/status': 'connected\n',
        '/sys/class/drm/card0-eDP-1/enabled': 'enabled\n',
    });
    const {ind} = await opened({files: fixture});
    assert.ok(texts(ind.menu).includes(
        'Screen driven by: PCI abcd:0100 (exgpu, 0000:00:02.0)'),
    texts(ind.menu));
});

test('without terminal window the menu says so', async () => {
    const {ind} = await opened({windows: []});
    assert.ok(texts(ind.menu).includes('No terminal window'));
});

test('closing the menu before the probe ends drops its result', async () => {
    const {ind} = indicator();
    ind.menu.emit('open-state-changed', true);
    ind.menu.emit('open-state-changed', false);
    await settle(40);
    assert.ok(texts(ind.menu).includes('Reading…'));
    assert.ok(!texts(ind.menu).some(t => t.startsWith('Total')));
});

test('New terminal opens a window of the configured terminal', async () => {
    fake.programs = ['ptyxis', 'kgx'];
    const {ind} = await opened({settings: {'terminal-app': 'kgx',
        'recent-paths': '["/srv/recent", "/srv/recent"]'},
    extensionPath: '/srv/co/script/gnome-extension/erplibre_home'});
    const labels = ind._newSub.menu.items.map(i => i.text);
    assert.deepEqual(labels, ['Home folder', 'ERPLibre project',
        '/srv/recent']);
    ind._newSub.menu.items[1].activate();
    await settle();
    assert.deepEqual(fake.spawned.map(s => s.argv),
        [['kgx', '--working-directory=/srv/co']]);
});

test('auto opens ptyxis in the home folder', async () => {
    fake.programs = ['ptyxis', 'gnome-terminal'];
    const {ind} = await opened();
    find(ind._newSub.menu, 'Home folder').activate();
    await settle();
    assert.deepEqual(fake.spawned.map(s => s.argv), [['ptyxis',
        '--new-window', `--working-directory=${fake.env.HOME}`]]);
});

test('without any terminal, New terminal notifies and spawns nothing',
    async () => {
        const {ind} = await opened();
        find(ind._newSub.menu, 'Home folder').activate();
        await settle();
        assert.deepEqual(fake.spawned, []);
        assert.deepEqual(fake.notified, [['Terminals',
            'No terminal found. Install ptyxis, gnome-terminal, xterm or '
            + 'kgx.']]);
    });

test('Focus activates the window', async () => {
    const {ind, wins, activated} = await opened();
    const sub = find(ind.menu, 'two · Workspace 2');
    find(sub.menu, 'Focus').activate();
    assert.deepEqual(activated, [wins[1]]);
});

test('a shell focuses the last used window of its terminal', async () => {
    const {ind, wins, activated} = await opened();
    const sub = find(ind.menu, t => t.startsWith('zsh · '));
    find(sub.menu, 'Focus its terminal').activate();
    assert.deepEqual(activated, [wins[1]]);
});

test('Close window asks first, and only the confirm deletes', async () => {
    const {ind, wins} = await opened();
    const sub = find(ind.menu, 'one · Workspace 1');
    find(sub.menu, 'Close window…').activate();
    assert.equal(fake.dialogs.length, 1);
    const dlg = fake.dialogs[0];
    assert.ok(dlg.opened);
    assert.deepEqual(wins[0].deleted, []);
    dlg.buttons[0].action(); // Cancel
    assert.deepEqual(wins[0].deleted, []);
    find(sub.menu, 'Close window…').activate();
    const again = fake.dialogs[1];
    assert.equal(again.buttons[1].label, 'Close window');
    again.buttons[1].action();
    assert.equal(wins[0].deleted.length, 1);
});

test('a window gone while the dialog is open is not deleted', async () => {
    const {ind, wins} = await opened();
    const sub = find(ind.menu, 'one · Workspace 1');
    find(sub.menu, 'Close window…').activate();
    const gone = wins.shift();
    fake.dialogs[0].buttons[1].action();
    assert.deepEqual(gone.deleted, []);
    assert.deepEqual(fake.notified, [['Terminals',
        'The window has already closed; nothing was closed.']]);
});

test('Focus looks the window up again when it runs', async () => {
    const {ind, wins, activated} = await opened();
    const sub = find(ind.menu, 'two · Workspace 2');
    wins.splice(1, 1);
    find(sub.menu, 'Focus').activate();
    assert.deepEqual(activated, []);
});

test('the menu keeps window records, never a Meta.Window', async () => {
    const {ind} = await opened();
    assert.ok(ind._last.windows.every(w =>
        typeof w.get_stable_sequence !== 'function'));
});

test('a window ending off screen recounts the badge', () => {
    const wins = [metaWindow({id: 1, title: 'one'}),
        metaWindow({id: 2, title: 'two', workspace: 1})];
    const display = {handlers: [], connect(signal, cb) {
        this.handlers.push({signal, cb});
        return this.handlers.length;
    }, disconnect() {}, list_all_windows: () => [...wins]};
    globalThis.global = {display};
    try {
        const {ind} = indicator({windows: wins});
        let shown = null;
        ind._badged.setBadges = b => { shown = b; };
        // A minimized window, or one on another workspace, ends with
        // 'unmanaged' and no compositor 'destroy'.
        const gone = wins.pop();
        gone.emit('unmanaged');
        assert.equal(gone.handlers.size, 0);
        const timer = fake.timeouts.find(t => !t.removed);
        assert.ok(timer);
        timer.fn();
        assert.deepEqual(shown, [{count: 1}]);
        // A window created later is watched too.
        const late = metaWindow({id: 3, title: 'three'});
        display.handlers.find(h => h.signal === 'window-created')
            .cb(display, late);
        assert.equal(late.handlers.size, 1);
        ind.destroy();
        assert.equal(late.handlers.size, 0);
        assert.equal(wins[0].handlers.size, 0);
    } finally {
        delete globalThis.global;
    }
});

test('Close shell asks first, then sends SIGHUP to that shell', async () => {
    const {ind} = await opened();
    const sub = find(ind.menu, t => t.startsWith('bash · ') && t.includes('idle'));
    find(sub.menu, 'Close shell…').activate();
    assert.equal(fake.dialogs.length, 1);
    assert.deepEqual(fake.spawned, []);
    fake.dialogs[0].buttons[1].action();
    await settle(40);
    assert.deepEqual(fake.spawned.map(s => s.argv), [['kill', '-HUP', '501']]);
});

test('a shell whose pid now names another process is left alone',
    async () => {
        const {ind, fixture} = await opened();
        const sub = find(ind.menu, t => t.startsWith('zsh · '));
        find(sub.menu, 'Close shell…').activate();
        fixture.files['/proc/502/stat'] = stat(502, 'python3', 1, 502, -1);
        fake.dialogs[0].buttons[1].action();
        await settle(40);
        assert.deepEqual(fake.spawned, []);
        assert.equal(fake.notified.length, 1);
    });

test('the sort switch stores memory and reorders the shells', async () => {
    const {ind} = await opened();
    const shells = () => texts(ind.menu)
        .filter(t => /^(bash|zsh) · /.test(t));
    assert.match(shells()[0], /^bash · .*idle/);
    // activate() only toggles: the stock one would close the menu.
    const item = find(ind.menu, 'Sort shells by memory');
    let closing = false;
    item.handlers.activate = () => { closing = true; };
    item.activate();
    assert.equal(closing, false);
    assert.equal(fake.settings.get_string('terminals-sort'), 'memory');
    // bash 40 MiB in its scope, zsh ≈ 16 MiB, the kgx bash unknown.
    assert.match(shells()[0], /^bash · .*40 MiB/);
    assert.match(shells()[1], /^zsh · /);
    assert.match(shells()[2], /memory unknown$/);
});

test('destroy disconnects its settings handlers', () => {
    const {ind} = indicator();
    const before = fake.settings.handlers.length;
    assert.ok(before > 0);
    ind.destroy();
    assert.equal(fake.settings.handlers.length, 0);
});

/** The literals passed to _() in `rel`, concatenations joined. */
function translatable(rel) {
    const src = readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
    const lit = String.raw`'(?:[^'\\]|\\.)*'`;
    const re = new RegExp(String.raw`\b_\(\s*(${lit}(?:\s*\+\s*${lit})*)\s*\)`,
        'g');
    return [...src.matchAll(re)].map(m => [...m[1].matchAll(new RegExp(lit,
        'g'))].map(p => p[0].slice(1, -1).replace(/\\'/g, '\'')).join(''));
}

test('every string of the indicator and its helpers is translated', () => {
    const catalog = rel => readFileSync(new URL(`../../${rel}`,
        import.meta.url), 'utf8');
    const fr = catalog('po/fr.po');
    const ids = new Set(['indicators/terminals.js', 'lib/terminal-model.js',
        'ui/confirm-dialog.js']
        .flatMap(translatable));
    ids.add('Terminals');
    ids.add('Terminal application');
    assert.ok(ids.size > 20, [...ids].join('|'));
    const esc = s => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
        .replace(/\n/g, '\\n');
    for (const id of ids) {
        const m = fr.match(new RegExp(`msgid "${esc(id).replace(
            /[.*+?^${}()|[\]\\]/g, '\\$&')}"\\nmsgstr "(.+)"`));
        assert.ok(m, `fr: ${id}`);
        for (const other of ['po/en.po', 'po/erplibre-home.pot'])
            assert.ok(catalog(other).includes(`msgid "${esc(id)}"`),
                `${other}: ${id}`);
    }
});
