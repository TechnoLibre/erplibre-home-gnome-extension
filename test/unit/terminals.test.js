// indicators/terminals.js on the fakes of gjs-fake.js, its probe reading
// the in-memory fixtures of terminal-fixtures.js.
import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync}
    from 'node:fs';
import {fake, makeSettings, placeable, settle} from './gjs-fake.js';
import {memoryIo, stat, terminalFiles} from './terminal-fixtures.js';

const {setNgettext} = await import('../../lib/i18n.js');
// After gjs-fake.js: the indicator imports gi:// modules statically.
const {indicatorDescriptor, claimSessionStart, forgetLoginClaim,
    shellStartKey} = await import('../../indicators/terminals.js');

beforeEach(() => {
    fake.reset();
    forgetLoginClaim();
});

/**
 * A Meta.Window stand-in; `deleted` records its delete() calls, `emit`
 * runs the handlers connected to a signal.
 */
function metaWindow({id, title, wmClass = 'org.gnome.Ptyxis', pid = 400,
    workspace = 0, monitor = 0, userTime = 0,
    rect = {x: 10, y: 40, width: 800, height: 600}}) {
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
    return placeable(w, rect);
}

const SCREENS = [{index: 0, monitors: [{connector: 'eDP-1',
    displayName: 'Built-in'}]}];

// Two screens for the layouts: eDP-1 primary, DP-3 to its right.
const DISPLAYS = {primary: 0, displays: [
    {index: 0, connectors: ['eDP-1'], names: ['Built-in'],
        geometry: {x: 0, y: 0, w: 1920, h: 1080},
        workArea: {x: 0, y: 32, w: 1920, h: 1048}},
    {index: 1, connectors: ['DP-3'], names: ['Example 27'],
        geometry: {x: 1920, y: 0, w: 2560, h: 1440},
        workArea: {x: 1920, y: 0, w: 2560, h: 1440}},
]};

/**
 * The indicator over `windows` and the files of terminalFiles(); `ios`
 * records each io it creates, `activated` each window focused.
 */
function indicator({windows = null, settings = {}, files = null,
    extensionPath = '/opt/x', displays = DISPLAYS, ext = {}} = {}) {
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
            ...ext,
        },
        openPrefs: () => {},
        makeIo: () => {
            const io = memoryIo(fixture.files, fixture.links);
            ios.push(io);
            return io;
        },
        screens: () => SCREENS,
        displays: () => displays,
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

test('the tooltip counts the terminal windows, singular for 0 and 1',
    () => {
        const tip = n => indicator({windows: Array.from({length: n},
            (_x, i) => metaWindow({id: i + 1, title: `t${i}`}))})
            .ind._tooltipText();
        assert.deepEqual([0, 1, 2, 3].map(tip),
            ['0 terminal', '1 terminal', '2 terminals', '3 terminals']);
        // A locale without a catalogue: gettext answers the msgids
        // by its own rule, the plural for 0; the singular stays.
        setNgettext((s, p, n) => (n !== 1 ? p : s));
        try {
            assert.deepEqual([0, 1, 2].map(tip),
                ['0 terminal', '1 terminal', '2 terminals']);
        } finally {
            setNgettext(null);
        }
    });

test('each window names its workspace place under the grid switches',
    async () => {
        // 2 x 2 grid filled row by row (columns fixed): workspace 2
        // (index 1) in row 1, column 2.
        globalThis.global = {workspace_manager: {layout_rows: 2,
            layout_columns: 2, get_n_workspaces: () => 4}};
        try {
            const {ind} = await opened({settings: {
                'workspace-layout': 'grid',
                'workspace-grid-fixed': 'columns',
                'workspace-grid-show-line': true,
                'workspace-grid-show-column': true}});
            assert.ok(texts(ind.menu).includes('two · R1C2 · Workspace 2'),
                texts(ind.menu));
            assert.ok(texts(ind.menu).includes('one · R1C1 · Workspace 1'));
            // A switch turned off while the menu is open: shown at once.
            fake.settings.set_boolean('workspace-grid-show-line', false);
            assert.ok(texts(ind.menu).includes('two · C2 · Workspace 2'),
                texts(ind.menu));
            fake.settings.set_string('workspace-layout', 'horizontal');
            assert.ok(texts(ind.menu).includes('two · Workspace 2'));
        } finally {
            delete globalThis.global;
        }
    });

test('the open menu follows Mutter\'s grid; destroy lets go of it',
    async () => {
        const handlers = new Map();
        let next = 0;
        const wm = {layout_rows: 2, layout_columns: 2,
            get_n_workspaces: () => 4,
            connect: (signal, cb) => {
                handlers.set(++next, {signal, cb});
                return next;
            },
            disconnect: id => handlers.delete(id),
            emit: signal => {
                for (const h of [...handlers.values()])
                    if (h.signal === signal) h.cb(wm);
            }};
        globalThis.global = {workspace_manager: wm};
        try {
            const {ind} = await opened({settings: {
                'workspace-layout': 'grid',
                'workspace-grid-fixed': 'columns',
                'workspace-grid-show-line': true,
                'workspace-grid-show-column': true}});
            assert.deepEqual([...handlers.values()].map(h => h.signal)
                .sort(), ['notify::layout-columns', 'notify::layout-rows',
                'notify::n-workspaces']);
            assert.ok(texts(ind.menu).includes('two · R1C2 · Workspace 2'));
            // One column of four: workspace 2 drops to row 2.
            wm.layout_rows = 4;
            wm.layout_columns = 1;
            wm.emit('notify::layout-columns');
            assert.ok(texts(ind.menu).includes('two · R2C1 · Workspace 2'),
                texts(ind.menu));
            ind.destroy();
            assert.equal(handlers.size, 0);
        } finally {
            delete globalThis.global;
        }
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

/**
 * The extension's terminal label methods over a Map id -> {name, color}:
 * `calls` records each rename and colour asked.
 */
function labelExt(labels = new Map()) {
    const calls = [];
    return {calls, ext: {
        _terminalLabelMap: () => labels,
        RenameTerminal: id => { calls.push(['rename', id]); return true; },
        SetTerminalColor: (id, color) => {
            calls.push(['color', id, color]);
            return true;
        },
    }};
}

test('a named window shows its name and a dot of its colour', async () => {
    const {ext} = labelExt(new Map([[2, {name: 'Build',
        color: '#f66151'}]]));
    const {ind} = await opened({ext});
    const all = texts(ind.menu);
    assert.ok(all.includes('Build · Workspace 2'), all);
    assert.ok(!all.includes('two · Workspace 2'));
    assert.ok(fake.widgets.some(w => w.type === 'Label'
        && w.props.text === '●' && w.props.style === 'color: #f66151;'));
});

test('Rename and the colours go through the extension', async () => {
    const {ext, calls} = labelExt(new Map([[1, {name: '',
        color: '#62a0ea'}]]));
    const {ind} = await opened({ext});
    const sub = find(ind.menu, 'one · Workspace 1');
    find(sub.menu, 'Rename…').activate();
    const items = sub.menu.items;
    const blue = items.find(i => i.text === 'Blue');
    const none = items.find(i => i.text === 'No colour');
    assert.notEqual(blue.ornament, none.ornament);
    assert.equal(items.filter(i => i.ornament === blue.ornament).length, 1);
    find(sub.menu, 'Red').activate();
    none.activate();
    assert.deepEqual(calls, [['rename', '1'], ['color', '1', '#f66151'],
        ['color', '1', '']]);
});

test('a change of the labels redraws the open menu', async () => {
    const labels = new Map();
    const {ext} = labelExt(labels);
    const {ind} = await opened({ext});
    assert.ok(texts(ind.menu).includes('one · Workspace 1'));
    labels.set(1, {name: 'Logs', color: ''});
    fake.settings.set_string('terminal-labels', '{"version": 1}');
    assert.ok(texts(ind.menu).includes('Logs · Workspace 1'));
});

test('a labels write during the render lists each window once',
    async () => {
        // The first read writes the key, as a re-match or prune does;
        // the fake settings emit 'changed' synchronously, like GSettings.
        let writes = 0;
        const {ext} = labelExt();
        const read = ext._terminalLabelMap;
        ext._terminalLabelMap = () => {
            if (writes++ === 0)
                fake.settings.set_string('terminal-labels',
                    '{"version": 1, "entries": []}');
            return read();
        };
        const {ind} = await opened({ext});
        assert.equal(writes, 2);
        const all = texts(ind.menu);
        for (const t of ['one · Workspace 1', 'two · Workspace 2',
            'console · Workspace 1'])
            assert.equal(all.filter(x => x === t).length, 1, t);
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
        'ui/confirm-dialog.js', 'lib/terminal-layout.js']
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

// ------------------------------------------------------------ layouts

/** A Mutter display and workspace manager, installed as `global`. */
function fakeGlobal({workspaces = 2} = {}) {
    const display = {handlers: [], connect(signal, cb) {
        this.handlers.push({signal, cb});
        return this.handlers.length;
    }, disconnect(id) {
        this.handlers[id - 1] = {signal: null};
    }, emitCreated(win) {
        for (const h of this.handlers.filter(x => x.signal
            === 'window-created'))
            h.cb(this, win);
    }};
    const wm = {n: workspaces, appended: 0,
        get_n_workspaces() { return this.n; },
        append_new_workspace() { this.n++; this.appended++; }};
    globalThis.global = {display, workspace_manager: wm};
    return {display, wm};
}

const storedLayouts = () => JSON.parse(
    fake.settings.get_string('terminal-layouts'));

function savedLayout(name, windows) {
    return JSON.stringify({version: 1, layouts: [{name, savedAt: 'T',
        screens: 2, windows}]});
}

function savedEntry(over = {}) {
    return {app: 'ptyxis', title: 'one', workspace: 1,
        monitor: {connector: 'DP-3', index: 1, name: 'Example 27'},
        rect: {x: 100, y: 50, w: 700, h: 500}, maximized: 0,
        fullscreen: false, cwds: ['/srv/a'], ...over};
}

test('Save layout proposes a free name and records the windows',
    async () => {
        const {ind, wins} = await opened({settings: {'terminal-layouts':
            savedLayout('2 screens', [savedEntry()])}});
        wins[1].rect = {x: 2020, y: 100, width: 900, height: 700};
        wins[1].get_monitor = () => 1;
        find(ind.menu, 'Save layout…').activate();
        const dlg = fake.dialogs[0];
        assert.equal(dlg._entry.get_text(), '2 screens (2)');
        dlg._entry.set_text('  desk  ');
        dlg.buttons[1].action();
        await settle(40);
        const {layouts} = storedLayouts();
        assert.deepEqual(layouts.map(l => l.name), ['2 screens', 'desk']);
        const desk = layouts[1];
        assert.equal(desk.screens, 2);
        assert.deepEqual(desk.windows.map(e => [e.app, e.title,
            e.monitor.connector, e.workspace, e.rect, e.cwds]), [
            ['ptyxis', 'one', 'eDP-1', 0, {x: 10, y: 40, w: 800, h: 600},
                ['/home/u/proj']],
            ['ptyxis', 'two', 'DP-3', 1, {x: 100, y: 100, w: 900, h: 700},
                []],
            ['kgx', 'console', 'eDP-1', 0, {x: 10, y: 40, w: 800, h: 600},
                ['/tmp']],
        ]);
        assert.deepEqual(fake.notified.at(-1), ['Terminals',
            'Layout “desk” saved: 3 window(s), 2 folder(s).']);
    });

test('saving under a taken name asks before replacing', async () => {
    const before = savedLayout('desk', [savedEntry()]);
    const {ind} = indicator({settings: {'terminal-layouts': before}});
    ind._onLayoutName('desk');
    assert.equal(fake.dialogs.length, 1);
    assert.equal(fake.dialogs[0].buttons[1].label, 'Replace');
    fake.dialogs[0].buttons[0].action(); // Cancel
    await settle(40);
    assert.equal(fake.settings.get_string('terminal-layouts'), before);
    ind._onLayoutName('desk');
    fake.dialogs[1].buttons[1].action();
    await settle(40);
    const {layouts} = storedLayouts();
    assert.equal(layouts.length, 1);
    assert.equal(layouts[0].windows.length, 3);
});

test('an empty name saves nothing', async () => {
    const {ind} = indicator();
    assert.equal(ind._onLayoutName('   '), null);
    await settle(40);
    assert.equal(fake.settings.get_string('terminal-layouts'), '');
    assert.deepEqual(fake.notified, [['Terminals',
        'A layout needs a name; nothing was saved.']]);
});

test('a store from a newer version is never written over', async () => {
    const newer = '{"version": 99, "layouts": []}';
    const {ind} = await opened({settings: {'terminal-layouts': newer}});
    assert.ok(texts(ind._layoutsSub.menu).includes(
        'Saved by a newer version of the extension'));
    assert.equal(ind._askSaveLayout(), null);
    assert.equal(await ind._saveLayout('x'), false);
    assert.equal(ind._deleteLayout('x'), false);
    assert.equal(fake.settings.get_string('terminal-layouts'), newer);
});

test('Layouts lists each layout; Delete asks, then clears the login one',
    async () => {
        const {ind} = await opened({settings: {
            'terminal-layouts': savedLayout('desk', [savedEntry()]),
            'terminal-layout-autorestore': 'desk'}});
        const all = texts(ind._layoutsSub.menu);
        assert.deepEqual(all, ['Restore “desk” (1 window(s)) · at login',
            'Delete “desk”…']);
        find(ind._layoutsSub.menu, 'Delete “desk”…').activate();
        assert.equal(fake.dialogs.length, 1);
        assert.equal(storedLayouts().layouts.length, 1);
        fake.dialogs[0].buttons[1].action();
        assert.deepEqual(storedLayouts().layouts, []);
        assert.equal(fake.settings.get_string('terminal-layout-autorestore'),
            '');
        assert.deepEqual(texts(ind._layoutsSub.menu), ['No saved layout']);
    });

test('Restore moves the matching window to its screen and workspace',
    async () => {
        fakeGlobal({workspaces: 4});
        try {
            const {ind, wins} = indicator({settings: {'terminal-layouts':
                savedLayout('desk', [savedEntry({maximized: 3}),
                    savedEntry({app: 'kgx', title: 'console',
                        workspace: 0, cwds: [],
                        monitor: {connector: 'HDMI-9', index: 2,
                            name: null},
                        rect: {x: 1800, y: 0, w: 400, h: 300}})])}});
            const report = await ind._restoreLayout('desk');
            const names = wins[0].calls.map(c => c[0]);
            assert.deepEqual(names.filter(n => n !== 'unmaximize'), [
                'change_workspace_by_index', 'move_to_monitor',
                'move_resize_frame', 'maximize']);
            assert.deepEqual(wins[0].calls.find(c =>
                c[0] === 'move_resize_frame'),
            ['move_resize_frame', true, 2020, 50, 700, 500]);
            // The kgx window's screen is gone: primary, clamped.
            assert.deepEqual(wins[2].calls.find(c =>
                c[0] === 'move_resize_frame'),
            ['move_resize_frame', true, 1520, 32, 400, 300]);
            assert.deepEqual(wins[1].calls, []);
            assert.equal(report.moved, 2);
            assert.equal(report.displaced, 1);
            assert.deepEqual(fake.spawned, []);
            assert.deepEqual(fake.notified, [['Terminals',
                'Layout “desk” restored: 2 window(s) moved, 0 opened. '
                + '1 window(s) placed on the primary screen: their screen '
                + 'is absent.']]);
        } finally {
            delete globalThis.global;
        }
    });

test('Restore opens a missing window, places it, then adds its tabs',
    async () => {
        const {display, wm} = fakeGlobal({workspaces: 1});
        fake.programs = ['ptyxis'];
        try {
            const wins = [metaWindow({id: 1, title: 'one'})];
            const {ind, activated} = indicator({windows: wins,
                settings: {'terminal-layouts': savedLayout('desk', [
                    savedEntry({workspace: 0, rect: {x: 0, y: 0, w: 640,
                        h: 480}, monitor: {connector: 'eDP-1', index: 0,
                        name: null}}),
                    savedEntry({title: 'gone', workspace: 2,
                        cwds: ['/srv/a', '/srv/b']}),
                ])}});
            const done = ind._restoreLayout('desk');
            await settle(40);
            assert.deepEqual(fake.spawned.map(s => s.argv), [['ptyxis',
                '--new-window', '--working-directory=/srv/a']]);
            // A window of another application is not taken.
            const other = metaWindow({id: 7, title: 'x', wmClass: 'Firefox'});
            display.emitCreated(other);
            other.emit('shown');
            const created = metaWindow({id: 9, title: 'new'});
            wins.push(created);
            display.emitCreated(created);
            created.emit('shown');
            await settle(40);
            assert.deepEqual(other.calls, []);
            assert.deepEqual(created.calls.find(c =>
                c[0] === 'move_resize_frame'),
            ['move_resize_frame', true, 2020, 50, 700, 500]);
            // Dynamic workspaces are off in the fake: the last one.
            assert.deepEqual(created.calls.find(c =>
                c[0] === 'change_workspace_by_index'),
            ['change_workspace_by_index', 0, false]);
            assert.equal(wm.appended, 0);
            assert.deepEqual(activated, [created]);
            const pause = fake.timeouts.find(t => t.ms === 500 && !t.removed);
            assert.ok(pause);
            pause.fn();
            const report = await done;
            assert.deepEqual(fake.spawned.map(s => s.argv).at(-1),
                ['ptyxis', '--tab', '--working-directory=/srv/b']);
            assert.equal(report.opened, 1);
            assert.equal(report.moved, 1);
            // The wait is disconnected once done; the badge's stays.
            assert.equal(display.handlers.filter(h =>
                h.signal === 'window-created').length, 1);
            assert.equal(created.handlers.size, 1); // 'unmanaged' watch
            assert.match(fake.notified.at(-1)[1],
                /restored: 1 window\(s\) moved, 1 opened\.$/);
        } finally {
            delete globalThis.global;
        }
    });

/**
 * fakeGlobal with dynamic workspaces whose windows are tracked: `wins`
 * move between workspace objects through change_workspace_by_index, and
 * `track()` does what GNOME's tracker does, removing every empty
 * workspace but the active (first) and last ones, then adding an empty
 * last one when the last holds a window.
 */
function trackedGlobal(wins, count) {
    const {display, wm} = fakeGlobal({workspaces: count});
    const list = Array.from({length: count}, () => ({}));
    const own = ws => wins.filter(w => w.ws === ws);
    for (const ws of list) ws.list_windows = () => own(ws);
    wm.list = list;
    wm.get_n_workspaces = () => list.length;
    wm.get_workspace_by_index = i => list[i] ?? null;
    wm.append_new_workspace = () => {
        const ws = {list_windows: () => own(ws)};
        list.push(ws);
        wm.appended++;
        return ws;
    };
    const adopt = w => {
        w.ws ??= list[0];
        const record = w.change_workspace_by_index;
        w.change_workspace_by_index = (i, ...rest) => {
            record(i, ...rest);
            w.ws = list[i];
        };
    };
    wins.forEach(adopt);
    const track = () => {
        for (let i = list.length - 2; i > 0; i--)
            if (!own(list[i]).length) list.splice(i, 1);
        if (own(list.at(-1)).length) wm.append_new_workspace();
    };
    const indexOf = w => list.indexOf(w.ws);
    return {display, wm, adopt, track, indexOf};
}

test('Restore keeps the workspaces apart and together on dynamic ones',
    async () => {
        const Meta = globalThis.__gjsFake.gi.Meta;
        Meta.prefs_get_dynamic_workspaces = () => true;
        fake.programs = ['kgx'];
        const kgx = (id, title) => metaWindow({id, title,
            wmClass: 'org.gnome.Console'});
        const wins = [kgx(1, 'a'), kgx(2, 'd')];
        const {display, adopt, track, indexOf, wm} = trackedGlobal(wins, 2);
        try {
            const at = (title, workspace, cwds = []) => savedEntry({
                app: 'kgx', title, workspace, cwds,
                monitor: {connector: 'eDP-1', index: 0, name: null}});
            const {ind} = indicator({windows: wins, settings: {
                'terminal-layouts': savedLayout('desk', [at('d', 5),
                    at('b', 3, ['/srv/b']), at('a', 0),
                    at('c', 3, ['/srv/c'])])}});
            const done = ind._restoreLayout('desk');
            const appear = async (id, title) => {
                await settle(40);
                const w = kgx(id, title);
                adopt(w);
                wins.push(w);
                display.emitCreated(w);
                w.emit('shown');
                await settle(40);
                track();
            };
            await appear(8, 'b');
            await appear(9, 'c');
            const report = await done;
            // The tracker of dynamic workspaces ran between the windows:
            // b and c, saved together, share one; d, saved above them,
            // comes next; no workspace was left empty under a window.
            assert.deepEqual(wins.map(w => [w.get_title(), indexOf(w)]), [
                ['a', 0], ['d', 2], ['b', 1], ['c', 1]]);
            assert.equal(report.moved, 2);
            assert.equal(report.opened, 2);
            assert.equal(wm.list.length, 4);
        } finally {
            delete Meta.prefs_get_dynamic_workspaces;
            delete globalThis.global;
        }
    });

test('a window on a secondary screen is restored without stick()',
    async () => {
        fakeGlobal({workspaces: 2});
        try {
            const wins = [metaWindow({id: 1, title: 'one'})];
            wins[0].is_on_all_workspaces = () => true;
            wins[0].is_always_on_all_workspaces = () => true;
            const {ind} = indicator({windows: wins, settings: {
                'terminal-layouts': savedLayout('desk', [
                    savedEntry({workspace: null})])}});
            await ind._restoreLayout('desk');
            const names = wins[0].calls.map(c => c[0]);
            assert.ok(!names.includes('stick'));
            assert.ok(!names.includes('unstick'));
            assert.ok(!names.includes('change_workspace_by_index'));
            // A window that asked for every workspace keeps asking.
            const asked = [metaWindow({id: 2, title: 'one'})];
            const again = indicator({windows: asked, settings: {
                'terminal-layouts': savedLayout('desk', [
                    savedEntry({workspace: null, sticky: true})])}});
            await again.ind._restoreLayout('desk');
            assert.ok(asked[0].calls.some(c => c[0] === 'stick'));
        } finally {
            delete globalThis.global;
        }
    });

test('a window that never appears is reported, not waited for forever',
    async () => {
        fakeGlobal();
        fake.programs = ['kgx'];
        try {
            const {ind} = indicator({windows: [],
                settings: {'terminal-layouts': savedLayout('desk', [
                    savedEntry({app: 'kgx', cwds: ['/a', '/b', '/c', '/d']}),
                ])}});
            const done = ind._restoreLayout('desk');
            await settle(40);
            assert.deepEqual(fake.spawned.map(s => s.argv),
                [['kgx', '--working-directory=/a']]);
            // A second restore while one runs is refused.
            assert.equal(await ind._restoreLayout('desk'), null);
            fake.timeouts.find(t => t.ms === 10000 && !t.removed).fn();
            const report = await done;
            // Its tabs need the window: none is added to another one.
            assert.deepEqual(fake.spawned.map(s => s.argv),
                [['kgx', '--working-directory=/a']]);
            assert.equal(report.lost, 1);
            assert.equal(report.dropped, 0);
            assert.deepEqual(fake.notified.at(-1), ['Terminals',
                'Layout “desk” restored: 0 window(s) moved, 1 opened. '
                + '1 new window(s) did not appear in time and were not '
                + 'placed.']);
            assert.ok(fake.notified[0][1].includes('already being'));
        } finally {
            delete globalThis.global;
        }
    });

test('destroy ends a restore in progress and disconnects its waits',
    async () => {
        const {display} = fakeGlobal();
        fake.programs = ['ptyxis'];
        try {
            const {ind} = indicator({windows: [],
                settings: {'terminal-layouts': savedLayout('desk',
                    [savedEntry()])}});
            const done = ind._restoreLayout('desk');
            await settle(40);
            assert.ok(display.handlers.some(h =>
                h.signal === 'window-created'));
            ind.destroy();
            assert.equal(await done, null);
            assert.ok(display.handlers.every(h => h.signal === null));
            assert.ok(fake.timeouts.filter(t => t.ms === 10000)
                .every(t => t.removed));
            assert.deepEqual(fake.notified, []);
        } finally {
            delete globalThis.global;
        }
    });

test('Restore of an unknown layout says so', async () => {
    const {ind} = indicator();
    assert.equal(await ind._restoreLayout('nope'), null);
    assert.deepEqual(fake.notified, [['Terminals',
        'No layout named “nope”.']]);
});

/** The session markers under the runtime directory of the fake. */
function sessionMarkers() {
    const dir = `${fake.env.XDG_RUNTIME_DIR}/erplibre-home`;
    return existsSync(dir) ? readdirSync(dir) : [];
}

test('shellStartKey reads field 22 after the command name', async () => {
    // A command name with a space and a parenthesis.
    const fields = Array.from({length: 50}, (_v, i) => String(i + 3));
    const stat = `1234 (a b) c) ${fields.join(' ')}`;
    assert.equal(await shellStartKey(async () => stat), '22');
    assert.equal(await shellStartKey(async () => null), null);
    assert.equal(await shellStartKey(async () => 'garbled'), null);
    assert.match(await shellStartKey() ?? '', /^\d+$/);
});

test('a marker left by another Shell process does not block the claim',
    async () => {
        const run = fake.env.XDG_RUNTIME_DIR;
        // The runtime directory outlived the previous login.
        mkdirSync(`${run}/erplibre-home/terminal-layout-session-111`,
            {recursive: true});
        assert.equal(await claimSessionStart(run, '222'), true);
        assert.equal(await claimSessionStart(run, '222'), false);
        assert.equal(await claimSessionStart(run, null), false);
        assert.equal(await claimSessionStart('', '333'), false);
    });

test('the session claim makes erplibre-home private, as the deck needs',
    async () => {
        const run = fake.env.XDG_RUNTIME_DIR;
        rmSync(`${run}/erplibre-home`, {recursive: true, force: true});
        assert.equal(await claimSessionStart(run, '444'), true);
        assert.equal(statSync(`${run}/erplibre-home`).mode & 0o777, 0o700);
    });

test('the session claim closes an erplibre-home left open to the group',
    async () => {
        const run = fake.env.XDG_RUNTIME_DIR;
        rmSync(`${run}/erplibre-home`, {recursive: true, force: true});
        mkdirSync(`${run}/erplibre-home`);
        chmodSync(`${run}/erplibre-home`, 0o775);
        assert.equal(await claimSessionStart(run, '555'), true);
        assert.equal(statSync(`${run}/erplibre-home`).mode & 0o777, 0o700);
    });

test('the login restore runs once per session, after a delay', async () => {
    const settings = {'terminal-layouts': savedLayout('desk',
        [savedEntry()]), 'terminal-layout-autorestore': 'desk'};
    const first = indicator({settings});
    await settle(40);
    const key = await shellStartKey();
    assert.deepEqual(sessionMarkers(), [`terminal-layout-session-${key}`]);
    const timer = fake.timeouts.find(t => t.ms === 5000);
    assert.ok(timer);
    let restored = null;
    first.ind._restoreLayout = name => { restored = name; };
    timer.fn();
    assert.equal(restored, 'desk');
    // A second start in the same session (unlock, reload) does not.
    const again = indicator({settings});
    await settle(40);
    assert.equal(fake.timeouts.filter(t => t.ms === 5000).length, 1);
    again.ind.destroy();
    // Nor does a restart that keeps the Shell process: its marker exists.
    forgetLoginClaim();
    indicator({settings});
    await settle(40);
    assert.equal(fake.timeouts.filter(t => t.ms === 5000).length, 1);
});

test('a session started without login restore claims the start anyway',
    async () => {
        indicator();
        await settle(40);
        assert.equal(sessionMarkers().length, 1);
        assert.equal(fake.timeouts.filter(t => t.ms === 5000).length, 0);
        // Turning it on later in the session waits for the next one.
        indicator({settings: {'terminal-layouts': savedLayout('desk',
            [savedEntry()]), 'terminal-layout-autorestore': 'desk'}});
        await settle(40);
        assert.equal(fake.timeouts.filter(t => t.ms === 5000).length, 0);
    });

test('an indicator built again before the login delay restores', async () => {
    const settings = {'terminal-layouts': savedLayout('desk',
        [savedEntry()]), 'terminal-layout-autorestore': 'desk'};
    const {ind} = indicator({settings});
    await settle(40);
    const timer = fake.timeouts.find(t => t.ms === 5000);
    // The panel is rearranged: the indicator goes, another one comes.
    ind.destroy();
    assert.equal(timer.removed, true);
    const next = indicator({settings});
    await settle(40);
    const timers = fake.timeouts.filter(t => t.ms === 5000 && !t.removed);
    assert.equal(timers.length, 1);
    let restored = null;
    next.ind._restoreLayout = name => { restored = name; };
    timers[0].fn();
    assert.equal(restored, 'desk');
});

test('an indicator destroyed while it claims leaves the restore pending',
    async () => {
        const settings = {'terminal-layout-autorestore': 'desk'};
        const {ind} = indicator({settings});
        ind.destroy();
        await settle(40);
        assert.equal(fake.timeouts.filter(t => t.ms === 5000).length, 0);
        indicator({settings});
        await settle(40);
        assert.equal(fake.timeouts.filter(t => t.ms === 5000).length, 1);
    });
