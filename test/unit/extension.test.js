import {test, beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fake, makeSettings, settle, udevDevice, answer, workspaceManager,
    mutterWindow} from './gjs-fake.js';

// After gjs-fake.js: extension.js imports gi:// modules statically.
const {default: ERPLibreHomeExtension, sessionLocked} =
    await import('../../extension.js');
const Main = await import('resource:///org/gnome/shell/ui/main.js');
const {openDialogCount} = await import('../../ui/open-dialogs.js');
const GI = globalThis.__gjsFake.gi;

let ext = null;

beforeEach(() => fake.reset());

afterEach(() => {
    try { ext?.disable(); } catch (_e) {}
    ext = null;
    delete Main.wm._workspaceTracker;
});

async function enabled(overrides = {}) {
    fake.settings = makeSettings({
        'enable-claude-state-watch': false, ...overrides});
    ext = new ERPLibreHomeExtension({
        uuid: 'erplibre-home@technolibre.ca', path: fake.root});
    ext.enable();
    await settle();
    return ext;
}

function mounted(id) {
    const rec = fake.panel.find(p => p.role.endsWith(`-${id}`));
    assert.ok(rec, `indicator ${id} is mounted`);
    return rec.indicator;
}

/** The panel icon of indicator `id`: its first St.Icon. */
function panelIcon(id) {
    const i = fake.panel.findIndex(p => p.role.endsWith(`-${id}`));
    assert.ok(i >= 0, `indicator ${id} is mounted`);
    const from = i === 0 ? 0 : fake.panel[i - 1].widgetCount;
    const icon = fake.widgets.slice(from, fake.panel[i].widgetCount)
        .find(w => w.type === 'Icon');
    assert.ok(icon, `indicator ${id} shows an icon`);
    return icon.props.icon_name ?? icon.props.gicon?.icon;
}

/** The exported interface: method name → {in, out} GVariant types. */
function exportedMethods() {
    assert.equal(fake.exported.length, 1);
    const methods = new Map();
    const re = /<method name="(\w+)">([\s\S]*?)<\/method>/g;
    for (const [, name, body] of fake.exported[0].xml.matchAll(re)) {
        const args = [...body.matchAll(
            /<arg type="([^"]+)" direction="(in|out)"/g)];
        methods.set(name, {
            in: args.filter(a => a[2] === 'in').map(a => a[1]).join(''),
            out: args.filter(a => a[2] === 'out').map(a => a[1]).join(''),
        });
    }
    return methods;
}

function assertSignatures(expected) {
    const methods = exportedMethods();
    for (const [name, sig] of Object.entries(expected)) {
        assert.deepEqual(methods.get(name), sig, name);
        assert.equal(typeof fake.exported[0].object[name], 'function',
            `${name} is implemented by the exported object`);
    }
}

test('the indicator methods keep their D-Bus signatures', async () => {
    // A caller built against a signature gets an error from the bus when
    // an argument is added, dropped or retyped.
    await enabled();
    assertSignatures({
        OpenPath: {in: 's', out: 'b'},
        OpenFilm: {in: 'ss', out: 'b'},
        OpenInstance: {in: 'ss', out: 'b'},
        ScanNetwork: {in: '', out: 's'},
        ListDevices: {in: '', out: 's'},
        ListPaths: {in: '', out: 's'},
        ListFilms: {in: '', out: 's'},
        ListInstances: {in: '', out: 's'},
    });
});

test('the tiling, tracker and hot-reload methods stay exported', async () => {
    // The deck's tiling, timers, layouts and dev-reload plugins call these.
    await enabled();
    assertSignatures({
        TileWindow: {in: 'iiiiii', out: 'b'},
        GetMonitorGeometry: {in: '', out: 'iiii'},
        GetGridSize: {in: 'ii', out: 'ii'},
        ListTrackerTimers: {in: '', out: 's'},
        ToggleTrackerTimer: {in: 's', out: 'b'},
        AddTrackerTimer: {in: '', out: 's'},
        HotReload: {in: '', out: 's'},
        HotExit: {in: '', out: 'b'},
        ResetAllTrackerTimers: {in: '', out: 'b'},
        ListWindows: {in: '', out: 's'},
        ApplyLayout: {in: 's', out: 'i'},
        GetFocusedWindowClass: {in: '', out: 's'},
    });
});

test('the deck doctor methods are exported with their signatures', async () => {
    // Contract 1.6: the Tracker's failure reason and the probe log windows.
    await enabled();
    assertSignatures({
        TrackerStatus: {in: '', out: 's'},
        AddTrackerTimerWithReason: {in: '', out: 's'},
        ShowProbeLog: {in: 'ss', out: 'b'},
        ShowAlertHistory: {in: 's', out: 'b'},
    });
});

test('ShowProbeLog opens one window and Copy puts the log on the clipboard',
    async () => {
        await enabled();
        const before = fake.dialogs.length;
        const payload = JSON.stringify({title: '<i>Tracker</i>',
            state: 'broken', entries: [
                {time: 1700000000, severity: 'broken', message: 'absent',
                    detail: 'AddTrackerTimer: tracker_absent'}]});
        assert.equal(ext.ShowProbeLog('tracker_absent', payload), true);
        const first = fake.dialogs.at(-1);
        assert.equal(fake.dialogs.length, before + 1);
        assert.equal(first.opened, true);
        // The title is shown as typed, never parsed as markup.
        assert.ok(fake.widgets.some(w => w.type === 'Label'
            && w.props.text === '<i>Tracker</i>'));
        first.buttons.find(b => b.label === 'Copy').action();
        const copied = fake.clipboard.at(-1);
        assert.ok(copied.startsWith('<i>Tracker</i>\nState: broken\n'));
        assert.ok(copied.includes('    AddTrackerTimer: tracker_absent'));
        // A second window replaces the first.
        assert.equal(ext.ShowAlertHistory('{"entries": []}'), true);
        assert.equal(first.closed, true);
        assert.equal(fake.dialogs.length, before + 2);
    });

test('the workspace methods are exported with their signatures', async () => {
    // Contract 1.7: the deck's workspace page.
    await enabled();
    assertSignatures({
        GetWorkspaces: {in: '', out: 's'},
        RenameWorkspace: {in: 'i', out: 'b'},
        ActivateWorkspace: {in: 'i', out: 'b'},
    });
});

test('the focused window method is exported with its signature', async () => {
    // Contract 1.8: the window the deck draws over its tiling grid.
    await enabled();
    assertSignatures({GetFocusedWindowRect: {in: '', out: 's'}});
});

/** The extension enabled with `win` as the focused window. */
async function withFocus(win) {
    globalThis.global = {display: {focus_window: win}};
    return enabled();
}

/** Runs the fake GLib sources still live, in time order, until none. */
function runSources() {
    for (let round = 0; round < 10; round++) {
        const live = fake.timeouts.filter(t => !t.removed)
            .sort((a, b) => a.ms - b.ms);
        if (!live.length) return;
        for (const t of live) {
            t.removed = true;
            t.fn();
        }
    }
}

const WORK_AREA = {x: 0, y: 32, width: 1920, height: 1048};

test('TileWindow puts a window on its box of the monitor work area',
    async () => {
        const win = mutterWindow();
        try {
            await withFocus(win);
            assert.equal(ext.TileWindow(4, 2, 2, 0, 3, 1), true);
            runSources();
            assert.deepEqual(win.rect,
                {x: 960, y: 32, width: 960, height: 1048});
            // No source removed after it fired: GLib logs a critical.
            assert.deepEqual(fake.staleRemovals, []);
        } finally {
            delete globalThis.global;
        }
    });

test('TileWindow places a maximized window whose restore arrives late',
    async () => {
        const win = mutterWindow({flags: 3, lateRestore: true,
            rect: {...WORK_AREA}});
        try {
            await withFocus(win);
            assert.equal(ext.TileWindow(2, 1, 0, 0, 0, 0), true);
            win.ack();
            runSources();
            assert.deepEqual(win.rect,
                {x: 0, y: 32, width: 960, height: 1048});
        } finally {
            delete globalThis.global;
        }
    });

test('TileWindow takes a fullscreen window out of fullscreen', async () => {
    const win = mutterWindow({fullscreen: true,
        rect: {x: 0, y: 0, width: 1920, height: 1080}});
    try {
        await withFocus(win);
        assert.equal(ext.TileWindow(2, 2, 1, 1, 1, 1), true);
        runSources();
        assert.equal(win.fullscreen, false);
        assert.deepEqual(win.rect, {x: 960, y: 556, width: 960, height: 524});
    } finally {
        delete globalThis.global;
    }
});

test('TileWindow keeps a window larger than its box on the work area',
    async () => {
        // A cell of an 8x4 grid is 240 x 262 px; the client needs more.
        const win = mutterWindow({minWidth: 360, minHeight: 300});
        try {
            await withFocus(win);
            assert.equal(ext.TileWindow(8, 4, 7, 3, 7, 3), true);
            runSources();
            assert.deepEqual(win.rect,
                {x: 1560, y: 780, width: 360, height: 300});
        } finally {
            delete globalThis.global;
        }
    });

test('TileWindow clamps a corner outside the grid', async () => {
    // A 4x2 deck's touch points arrive as keys 8 and 9: row 2.
    const win = mutterWindow();
    try {
        await withFocus(win);
        assert.equal(ext.TileWindow(4, 2, 0, 0, 1, 2), true);
        runSources();
        assert.deepEqual(win.rect, {x: 0, y: 32, width: 960, height: 1048});
    } finally {
        delete globalThis.global;
    }
});

test('TileWindow gives adjacent picks a common edge', async () => {
    // 1048 px over 3 rows is not whole: each edge is rounded once.
    const win = mutterWindow();
    try {
        await withFocus(win);
        ext.TileWindow(1, 3, 0, 0, 0, 0);
        const top = {...win.rect};
        ext.TileWindow(1, 3, 0, 1, 0, 1);
        const mid = {...win.rect};
        ext.TileWindow(1, 3, 0, 2, 0, 2);
        const low = {...win.rect};
        runSources();
        assert.equal(top.y + top.height, mid.y);
        assert.equal(mid.y + mid.height, low.y);
        assert.equal(low.y + low.height, 32 + 1048);
    } finally {
        delete globalThis.global;
    }
});

test('TileWindow refuses a grid without a cell and leaves the window',
    async () => {
        const win = mutterWindow();
        try {
            await withFocus(win);
            assert.equal(ext.TileWindow(0, 2, 0, 0, 0, 0), false);
            assert.equal(ext.TileWindow(4, -1, 0, 0, 0, 0), false);
            assert.deepEqual(win.calls, []);
        } finally {
            delete globalThis.global;
        }
    });

test('TileWindow answers false without a focused window', async () => {
    try {
        await withFocus(null);
        assert.equal(ext.TileWindow(2, 2, 0, 0, 0, 0), false);
    } finally {
        delete globalThis.global;
    }
});

test('disable ends the placements still settling', async () => {
    const win = mutterWindow();
    try {
        await withFocus(win);
        ext.TileWindow(2, 2, 0, 0, 0, 0);
        assert.equal(win.handlers.size, 1);
        ext.disable();
        ext = null;
        assert.equal(win.handlers.size, 0);
    } finally {
        delete globalThis.global;
    }
});

test('a second tile of the same window replaces its placement', async () => {
    const win = mutterWindow();
    try {
        await withFocus(win);
        ext.TileWindow(2, 2, 0, 0, 0, 0);
        ext.TileWindow(2, 2, 1, 1, 1, 1);
        assert.equal(win.handlers.size, 1);
        runSources();
        assert.deepEqual(win.rect, {x: 960, y: 556, width: 960, height: 524});
        assert.equal(win.handlers.size, 0);
        assert.deepEqual(fake.staleRemovals, []);
    } finally {
        delete globalThis.global;
    }
});

test('GetFocusedWindowRect answers the window and its work area as JSON',
    async () => {
        const win = mutterWindow({rect: {x: 10, y: 40, width: 640,
            height: 480}});
        try {
            await withFocus(win);
            assert.deepEqual(JSON.parse(ext.GetFocusedWindowRect()), {
                ok: true, id: '42',
                window: {x: 10, y: 40, width: 640, height: 480},
                workArea: WORK_AREA, monitor: 1, maximized: 0,
                fullscreen: false,
            });
            globalThis.global.display.focus_window = null;
            assert.deepEqual(JSON.parse(ext.GetFocusedWindowRect()),
                {ok: false});
        } finally {
            delete globalThis.global;
        }
    });

/** The extension enabled with `wm` as the Shell's workspace manager. */
async function withWorkspaces(wm, overrides = {}) {
    globalThis.global = {workspace_manager: wm, get_current_time: () => 0,
        display: {get_current_time_roundtrip: () => 4242}};
    return enabled(overrides);
}

test('GetWorkspaces answers the names, colours and labels the panel shows',
    async () => {
        const wm = workspaceManager({count: 4, active: 3});
        try {
            await withWorkspaces(wm, {'workspace-layout': 'grid',
                'workspace-grid-show-line': true,
                'workspace-colors': ['#62A0EA', 'none']});
            fake.schemas['org.gnome.desktop.wm.preferences'].set_strv(
                'workspace-names', ['Mail', 'Code']);
            const snap = JSON.parse(ext.GetWorkspaces());
            assert.equal(snap.active, 3);
            assert.equal(snap.count, 4);
            assert.equal(snap.dynamic, true);
            assert.deepEqual(snap.layout, {mode: 'grid', fixed: 'rows',
                rows: 2, columns: 2, vertical: true});
            assert.deepEqual(snap.workspaces.map(w => [w.name, w.color]),
                [['Mail', '#62a0ea'], ['Code', ''],
                    ['Workspace 3', '#f8e45c'], ['Workspace 4', '#ffa348']]);
            assert.equal(snap.workspaces[3].label, 'R2 · Workspace 4');
            assert.deepEqual([snap.workspaces[2].row, snap.workspaces[2].col],
                [0, 1]);
            assert.deepEqual(snap.workspaces.map(w => w.place),
                ['R1C1', 'R2C1', 'R1C2', 'R2C2']);
        } finally {
            delete globalThis.global;
        }
    });

test('GetWorkspaces reads the column switch, its place stays the cell',
    async () => {
        const wm = workspaceManager({count: 4, active: 0});
        try {
            await withWorkspaces(wm, {'workspace-layout': 'grid',
                'workspace-grid-show-column': true});
            const snap = JSON.parse(ext.GetWorkspaces());
            assert.equal(snap.workspaces[3].label, 'C2 · Workspace 4');
            assert.equal(snap.workspaces[3].place, 'R2C2');
        } finally {
            delete globalThis.global;
        }
    });

test('GetWorkspaces answers {} without a workspace manager', async () => {
    await enabled();
    assert.equal(ext.GetWorkspaces(), '{}');
});

test('RenameWorkspace opens the indicator dialog, -1 for the active one',
    async () => {
        const wm = workspaceManager({count: 3, active: 1});
        try {
            await withWorkspaces(wm);
            const prefs = fake.schemas['org.gnome.desktop.wm.preferences'];
            prefs.set_strv('workspace-names', ['Mail', 'Code']);
            const before = fake.dialogs.length;
            assert.equal(ext.RenameWorkspace(-1), true);
            const first = fake.dialogs.at(-1);
            assert.equal(fake.dialogs.length, before + 1);
            assert.ok(first.opened);
            const entry = fake.widgets.filter(w => w.type === 'Entry').at(-1);
            assert.equal(entry.props.text, 'Code');
            // A second call replaces the open dialog.
            assert.equal(ext.RenameWorkspace(2), true);
            assert.equal(first.closed, true);
            const second = fake.dialogs.at(-1);
            fake.widgets.filter(w => w.type === 'Entry').at(-1)
                .widget.set_text(' Docs ');
            // The active workspace changes before Save: the index given
            // is the one renamed.
            wm.set_active(0);
            second.buttons.find(b => b.default).action();
            assert.deepEqual(prefs.get_strv('workspace-names'),
                ['Mail', 'Code', 'Docs']);
        } finally {
            delete globalThis.global;
        }
    });

test('RenameWorkspace refuses an index out of range', async () => {
    const wm = workspaceManager({count: 2});
    try {
        await withWorkspaces(wm);
        const before = fake.dialogs.length;
        for (const i of [2, -2, 36])
            assert.equal(ext.RenameWorkspace(i), false, String(i));
        assert.equal(fake.dialogs.length, before);
    } finally {
        delete globalThis.global;
    }
});

test('ActivateWorkspace switches with the display\'s current time',
    async () => {
        const wm = workspaceManager({count: 3});
        try {
            await withWorkspaces(wm);
            assert.equal(ext.ActivateWorkspace(2), true);
            assert.equal(wm.active, 2);
            assert.deepEqual(wm.activations, [4242]);
            assert.equal(ext.ActivateWorkspace(3), false);
            assert.equal(ext.ActivateWorkspace(-2), false);
            assert.equal(wm.active, 2);
        } finally {
            delete globalThis.global;
        }
    });

test('the terminal methods are exported with their signatures', async () => {
    // Contract 1.9: the deck's terminals page.
    await enabled();
    assertSignatures({
        ListTerminals: {in: '', out: 's'},
        RenameTerminal: {in: 's', out: 'b'},
        SetTerminalColor: {in: 'ss', out: 'b'},
    });
});

/** A terminal Meta.Window as describeWindow reads it. */
function terminalWindow({id, title = '', pid = 400, workspace = 0,
    wmClass = 'org.gnome.Ptyxis', monitor = 0}) {
    return {
        get_stable_sequence: () => id,
        get_title: () => title,
        get_wm_class: () => wmClass,
        get_pid: () => pid,
        get_workspace: () => (workspace === null ? null
            : {index: () => workspace}),
        is_on_all_workspaces: () => workspace === null,
        is_always_on_all_workspaces: () => workspace === null,
        get_monitor: () => monitor,
        get_user_time: () => 0,
    };
}

/** The extension enabled over terminal windows `wins`, `focus` focused. */
async function withTerminals(wins, focus = null, overrides = {}) {
    globalThis.global = {display: {focus_window: focus}};
    await enabled(overrides);
    ext._terminalWindows = () => wins;
    return ext;
}

const storedTerminalLabels = () => JSON.parse(
    fake.settings.get_string('terminal-labels') || '{"entries": []}').entries;

test('ListTerminals answers the windows with their names and colours',
    async () => {
        const wins = [terminalWindow({id: 31, title: 'demo: ~', workspace: 1}),
            terminalWindow({id: 12, title: 'logs', workspace: null}),
            terminalWindow({id: 20, title: 'build', wmClass: 'org.gnome.Console',
                pid: 600})];
        try {
            await withTerminals(wins, wins[0], {'terminal-labels':
                JSON.stringify({version: 1, entries: [{seq: 20, app: 'kgx',
                    pid: 600, title: 'build', name: 'Make', color: '#f66151'}]})});
            const out = JSON.parse(ext.ListTerminals());
            assert.equal(out.palette.length, 8);
            assert.deepEqual(out.palette[0], {name: 'Blue', color: '#62a0ea'});
            assert.deepEqual(out.terminals.map(t => [t.id, t.label, t.color,
                t.workspace, t.focused]), [
                ['20', 'Make', '#f66151', 0, false],
                ['31', 'demo: ~', '', 1, true],
                ['12', 'logs', '', null, false]]);
            assert.equal(out.terminals[0].app_name, 'Console');
        } finally {
            delete globalThis.global;
        }
    });

test('ListTerminals writes back a re-match and a prune', async () => {
    const wins = [terminalWindow({id: 50, title: 'make'})];
    try {
        await withTerminals(wins, null, {'terminal-labels': JSON.stringify({
            version: 1, entries: [
                {seq: 3, app: 'ptyxis', pid: 400, title: 'make', name: 'M',
                    color: ''},
                {seq: 4, app: 'ptyxis', pid: 999, title: 'x', name: 'Gone',
                    color: ''}]})});
        assert.equal(JSON.parse(ext.ListTerminals()).terminals[0].label, 'M');
        assert.deepEqual(storedTerminalLabels().map(e => [e.seq, e.name]),
            [[50, 'M']]);
    } finally {
        delete globalThis.global;
    }
});

test('a store of a newer version is shown empty and never written',
    async () => {
        const newer = JSON.stringify({version: 2, entries: []});
        try {
            await withTerminals([terminalWindow({id: 5, title: 't'})], null,
                {'terminal-labels': newer});
            assert.equal(JSON.parse(ext.ListTerminals()).terminals[0].label,
                't');
            assert.equal(ext.SetTerminalColor('5', '#62a0ea'), false);
            assert.equal(fake.settings.get_string('terminal-labels'), newer);
        } finally {
            delete globalThis.global;
        }
    });

test('SetTerminalColor stores a colour, clears it, refuses another text',
    async () => {
        try {
            await withTerminals([terminalWindow({id: 5, title: 't'})]);
            assert.equal(ext.SetTerminalColor('5', '#57E389'), true);
            assert.deepEqual(storedTerminalLabels().map(e => e.color),
                ['#57e389']);
            assert.equal(ext.SetTerminalColor('5', 'green'), false);
            assert.equal(ext.SetTerminalColor('6', '#57e389'), false);
            assert.equal(ext.SetTerminalColor('5', ''), true);
            assert.deepEqual(storedTerminalLabels(), []);
        } finally {
            delete globalThis.global;
        }
    });

test('RenameTerminal opens one prefilled dialog and Save stores the name',
    async () => {
        const wins = [terminalWindow({id: 5, title: 'demo: ~'})];
        try {
            await withTerminals(wins, null, {'terminal-labels':
                JSON.stringify({version: 1, entries: [{seq: 5, app: 'ptyxis',
                    pid: 400, title: 'demo: ~', name: 'Old', color: ''}]})});
            const before = fake.dialogs.length;
            assert.equal(ext.RenameTerminal('5'), true);
            const first = fake.dialogs.at(-1);
            assert.equal(fake.dialogs.length, before + 1);
            const entry = () => fake.widgets.filter(w => w.type === 'Entry')
                .at(-1);
            assert.equal(entry().props.text, 'Old');
            assert.equal(entry().props.hint_text, 'demo: ~');
            // The workspace rename shares the one dialog.
            const wm = workspaceManager({count: 2});
            globalThis.global.workspace_manager = wm;
            assert.equal(ext.RenameWorkspace(0), true);
            assert.equal(first.closed, true);
            assert.equal(ext.RenameTerminal('5'), true);
            const second = fake.dialogs.at(-1);
            entry().widget.set_text('  Build ');
            second.buttons.find(b => b.default).action();
            assert.deepEqual(storedTerminalLabels().map(e => e.name),
                ['Build']);
            assert.equal(ext.RenameTerminal('77'), false);
        } finally {
            delete globalThis.global;
        }
    });

test('an empty name gives the window its title back', async () => {
    try {
        await withTerminals([terminalWindow({id: 5, title: 'demo'})], null,
            {'terminal-labels': JSON.stringify({version: 1, entries: [
                {seq: 5, app: 'ptyxis', pid: 400, title: 'demo', name: 'X',
                    color: ''}]})});
        ext.RenameTerminal('5');
        fake.widgets.filter(w => w.type === 'Entry').at(-1)
            .widget.set_text('');
        fake.dialogs.at(-1).buttons.find(b => b.default).action();
        assert.deepEqual(storedTerminalLabels(), []);
        assert.equal(JSON.parse(ext.ListTerminals()).terminals[0].label,
            'demo');
    } finally {
        delete globalThis.global;
    }
});

test('a refused probe payload opens nothing', async () => {
    await enabled();
    const before = fake.dialogs.length;
    assert.equal(ext.ShowProbeLog('Not An Id', '{}'), false);
    assert.equal(ext.ShowProbeLog('p', '{'), false);
    assert.equal(ext.ShowAlertHistory('x'.repeat(70000)), false);
    assert.equal(fake.dialogs.length, before);
});

const REMOTE = {id: 'r1', type: 'remote', name: 'R', url: 'https://r.test'};
const LOCAL = {id: 'l1', type: 'local', name: 'L',
    url: 'http://localhost:8069', local_path: '/srv/erp'};

async function erplibreSpy() {
    await enabled({instances: JSON.stringify([REMOTE])});
    const ind = mounted('erplibre');
    ind._localCache = [LOCAL];
    const calls = [];
    ind._launchBrowser = inst => calls.push(['url', inst.id]);
    ind._autoLogin = inst => calls.push(['login', inst.id]);
    ind._copyAttr = (inst, attr) => calls.push([`copy ${attr}`, inst.id]);
    ind._openInKeepassXC = inst => calls.push(['keepass', inst.id]);
    ind._startServer = inst => calls.push(['server', inst.id]);
    return calls;
}

test('OpenInstance maps each action to its instance action', async () => {
    const calls = await erplibreSpy();
    const expected = {
        url: ['url', 'r1'],
        login: ['login', 'r1'],
        copy_user: ['copy username', 'r1'],
        copy_pass: ['copy password', 'r1'],
        open_keepass: ['keepass', 'r1'],
    };
    for (const [action, call] of Object.entries(expected)) {
        calls.length = 0;
        assert.equal(ext.OpenInstance('r1', action), true, action);
        assert.deepEqual(calls, [call], action);
    }
});

test('OpenInstance answers false to an unknown action or id', async () => {
    const calls = await erplibreSpy();
    assert.equal(ext.OpenInstance('r1', 'reboot'), false);
    assert.equal(ext.OpenInstance('r1', ''), false);
    assert.equal(ext.OpenInstance('nope', 'url'), false);
    assert.deepEqual(calls, []);
});

test('OpenInstance starts a server for a local instance only', async () => {
    const calls = await erplibreSpy();
    assert.equal(ext.OpenInstance('r1', 'start_server'), false);
    assert.deepEqual(calls, []);
    assert.equal(ext.OpenInstance('l1', 'start_server'), true);
    assert.deepEqual(calls, [['server', 'l1']]);
});

test('OpenFilm plays in mpv or the browser, the default', async () => {
    const film = {id: 'f1', name: 'F', url: 'https://v.test/f1'};
    await enabled({media: JSON.stringify([film])});
    const ind = mounted('media');
    const launched = [];
    ind._launch = (entry, player) => launched.push([entry.id, player]);
    for (const player of ['mpv', 'browser', '', 'vlc'])
        assert.equal(ext.OpenFilm('f1', player), true, player);
    assert.deepEqual(launched, [['f1', 'mpv'], ['f1', 'browser'],
        ['f1', 'browser'], ['f1', 'browser']]);
    assert.equal(ext.OpenFilm('nope', 'mpv'), false);
    assert.equal(launched.length, 4);
    assert.equal(ext.ListFilms(), JSON.stringify([film]));
});

test('each indicator shows its default symbolic icon', async () => {
    await enabled();
    assert.deepEqual(
        Object.fromEntries(['controller', 'pencil', 'media', 'erplibre',
            'network', 'device'].map(id => [id, panelIcon(id)])),
        {
            controller: 'input-gaming-symbolic',
            pencil: 'document-edit-symbolic',
            media: 'video-x-generic-symbolic',
            erplibre: 'network-server-symbolic',
            network: 'network-wired-symbolic',
            device: 'input-tablet-symbolic',
        });
});

test('icon-overrides replaces the icons of the named indicators', async () => {
    await enabled({'icon-overrides': JSON.stringify({
        pencil: 'emblem-ok-symbolic', network: '/opt/icons/net.svg'})});
    assert.equal(panelIcon('pencil'), 'emblem-ok-symbolic');
    assert.equal(panelIcon('network'), '/opt/icons/net.svg');
    assert.equal(panelIcon('device'), 'input-tablet-symbolic');

    // A change remounts the indicators with the new icons.
    fake.panel = [];
    fake.widgets = [];
    fake.settings.set_string('icon-overrides',
        JSON.stringify({device: 'emblem-system-symbolic'}));
    assert.equal(panelIcon('device'), 'emblem-system-symbolic');
    assert.equal(panelIcon('pencil'), 'document-edit-symbolic');
});

test('a non-object icon-overrides keeps the default icons', async () => {
    for (const bad of ['not json', '["pencil"]']) {
        fake.panel = [];
        fake.widgets = [];
        ext?.disable();
        await enabled({'icon-overrides': bad});
        assert.equal(panelIcon('pencil'), 'document-edit-symbolic', bad);
    }
});

const PULL_ARGV = repo => ['git', '-C', repo, 'pull', '--rebase',
    '--strategy-option=theirs'];

test('enable pulls the sync repository, theirs on conflict', async () => {
    const repo = join(fake.root, 'sync');
    await enabled({'enable-git-sync': true, 'git-sync-path': repo});
    assert.deepEqual(fake.spawned.filter(s => s.argv[0] === 'git')
        .map(s => s.argv), [PULL_ARGV(repo)]);
});

test('a failed pull leaves enable whole', async () => {
    const repo = join(fake.root, 'sync');
    fake.onSpawn = argv => (argv[0] === 'git' ? {exit: 1} : {});
    await enabled({'enable-git-sync': true, 'git-sync-path': repo});
    assert.equal(fake.panel.length, 8);
    assert.ok(fake.spawned.some(s => s.argv[0] === 'git'));
});

test('the workspaces indicator mounts first and follows its toggle',
    async () => {
        await enabled();
        assert.ok(fake.panel[0].role.endsWith('-workspaces'));
        const ind = mounted('workspaces');
        fake.settings.set_boolean('enable-workspaces', false);
        assert.ok(ind.destroyed);
        fake.settings.set_boolean('enable-workspaces', true);
        const again = fake.panel.at(-1);
        assert.ok(again.role.endsWith('-workspaces'));
        assert.notEqual(again.indicator, ind);
    });

test('the workspace layout is applied from enable to disable', async () => {
    const wm = workspaceManager({count: 4});
    globalThis.global = {workspace_manager: wm};
    try {
        await enabled({'workspace-layout': 'grid'});
        // The default grid: 2 fixed rows, filled column by column.
        assert.deepEqual(wm.overrides, [[0, true, 2, 2]]);
        fake.settings.set_string('workspace-layout', 'vertical');
        assert.deepEqual(wm.overrides.at(-1), [0, true, -1, 1]);
        ext.disable();
        ext = null;
        // GNOME's own layout back: one row.
        assert.deepEqual(wm.overrides.at(-1), [0, false, 1, -1]);
        // Neither GNOME setting is touched by enable or disable.
        assert.equal(fake.schemas['org.gnome.mutter']
            .get_boolean('dynamic-workspaces'), true);
        assert.equal(fake.schemas['org.gnome.desktop.wm.preferences']
            .get_int('num-workspaces'), 4);
    } finally {
        delete globalThis.global;
    }
});

test('each mounted button carries the panel-icon-spacing padding',
    async () => {
        await enabled({'panel-icon-spacing': 2});
        assert.ok(fake.panel.length > 0);
        for (const {indicator} of fake.panel) {
            assert.equal(indicator.get_style(),
                '-natural-hpadding: 2px; -minimum-hpadding: 2px;');
        }
    });

test('a panel-icon-spacing change restyles the buttons in place',
    async () => {
        await enabled();
        const before = fake.panel.map(p => p.indicator);
        for (const ind of before) {
            assert.equal(ind.get_style(),
                '-natural-hpadding: 4px; -minimum-hpadding: 4px;');
        }
        fake.settings.set_int('panel-icon-spacing', 9);
        // No remount: the same buttons, none destroyed, none added.
        assert.deepEqual(fake.panel.map(p => p.indicator), before);
        for (const ind of before) {
            assert.ok(!ind.destroyed);
            assert.equal(ind.get_style(),
                '-natural-hpadding: 9px; -minimum-hpadding: 9px;');
        }
    });

test('a button mounted after a spacing change gets the new spacing',
    async () => {
        await enabled({'enable-workspaces': false});
        fake.settings.set_int('panel-icon-spacing', 0);
        fake.settings.set_boolean('enable-workspaces', true);
        assert.equal(mounted('workspaces').get_style(),
            '-natural-hpadding: 0px; -minimum-hpadding: 0px;');
    });

test('the terminals indicator mounts before the controller and follows '
    + 'its toggle', async () => {
    await enabled();
    const roles = fake.panel.map(p => p.role.split('-').pop());
    assert.equal(roles.indexOf('terminals'), roles.indexOf('controller') - 1);
    const ind = mounted('terminals');
    fake.settings.set_boolean('enable-terminals', false);
    assert.ok(ind.destroyed);
});

test('_terminalWindows keeps the windows of ptyxis, gnome-terminal and kgx',
    async () => {
        await enabled();
        const win = (wmClass, appId = null) => ({
            get_wm_class: () => wmClass,
            get_gtk_application_id: () => appId,
        });
        const all = [win('org.gnome.Ptyxis'), win('firefox'),
            win('Gnome-terminal', 'org.gnome.Terminal'),
            win('org.gnome.Console'), win('code')];
        ext._collectAllWindows = () => all;
        assert.deepEqual(ext._terminalWindows(), [all[0], all[2], all[3]]);
    });

test('enable pulls nothing when the sync is off', async () => {
    await enabled({'git-sync-path': join(fake.root, 'sync')});
    assert.deepEqual(fake.spawned.filter(s => s.argv[0] === 'git'), []);
});

test('a settings change is written 5 s later, on a single timer', async () => {
    const repo = join(fake.root, 'sync');
    mkdirSync(repo);
    await enabled({'enable-git-sync': true, 'git-sync-path': repo});
    const before = fake.timeouts.length;
    fake.settings.set_string('paths', '[{"path": "/a"}]');
    fake.settings.set_string('paths', '[{"path": "/b"}]');
    const sync = fake.timeouts.slice(before).filter(t => t.ms === 5000);
    assert.equal(sync.length, 2);
    assert.deepEqual(sync.map(t => t.removed), [true, false]);
    assert.equal(existsSync(join(repo, 'erplibre-home.json')), false);
    sync[1].fn();
    await settle();
    const written = JSON.parse(
        readFileSync(join(repo, 'erplibre-home.json'), 'utf8'));
    assert.equal(written.settings.paths, '[{"path": "/b"}]');
});

test('the inventory service runs from enable to disable', async () => {
    // GUdev drives it; the device indicator and ListDevices read its decks.
    fake.udevDevices = [udevDevice('1-2', {idVendor: '0fd9',
        idProduct: '0084', serial: 'SN-INVENTED-1', product: 'Stream Deck +',
        busnum: '1', devnum: '4'})];
    await enabled();
    assert.equal(fake.udevClients.length, 1);
    assert.equal(fake.udevClients[0].handlers.length, 1);
    const decks = JSON.parse(fake.exported[0].object.ListDevices());
    assert.deepEqual(decks.map(d => [d.serial, d.usb_path, d.bus, d.device]),
        [['SN-INVENTED-1', '1-2', '001', '004']]);
    assert.ok(mounted('device').menu.items.some(i =>
        i.text === 'Stream Deck + (SN-INVENTED-1)'));
    // No synchronous spawn: the shell never waits on lsusb.
    assert.ok(!fake.spawned.some(s => s.argv[0] === '__sync__'));
    ext.disable();
    ext = null;
    assert.equal(fake.udevClients[0].handlers.length, 0);
});

test('a destination with a token gets a report once enabled', async () => {
    fake.secrets.set('d1', {schema: 'ca.technolibre.erplibre-home.inventory',
        attrs: {destination: 'd1', url: 'https://odoo.example.invalid',
            db: 'base1'},
        password: 'TOKEN-INVENTED'});
    fake.onSpawn = argv => (argv[0] === 'systemctl'
        ? {stdout: 'LoadState=not-found\nActiveState=inactive\n'} : {});
    await enabled({'inventory-destinations': JSON.stringify([{id: 'd1',
        url: 'https://odoo.example.invalid', db: 'base1'}])});
    await settle(60);
    const login = fake.http.find(m => m.method === 'GET');
    assert.equal(login?.uri,
        'https://odoo.example.invalid/web/login?db=base1');
    ext.disable();
    ext = null;
    assert.equal(login.cancellable.is_cancelled(), true,
        'disable cancels the call in flight');
});

// ------------------------------------------------ Odoo configuration

const PILOT_CONF = '# kept\nDECK_PROGRAM=tiler\nDECK_SESSION_REFRESH_SEC=5\n';

function deckConfPath() {
    return join(fake.env.XDG_CONFIG_HOME, 'erplibre-home', 'streamdeck.conf');
}

/**
 * The extension enabled with destination d1 as the pilot, a token for
 * it and streamdeck.conf holding PILOT_CONF; its first report waits.
 */
async function pilotEnabled() {
    mkdirSync(join(fake.env.XDG_CONFIG_HOME, 'erplibre-home'),
        {recursive: true});
    writeFileSync(deckConfPath(), PILOT_CONF);
    fake.secrets.set('d1', {schema: 'ca.technolibre.erplibre-home.inventory',
        attrs: {destination: 'd1', url: 'https://odoo.example.invalid',
            db: 'base1'},
        password: 'TOKEN-INVENTED'});
    fake.onSpawn = argv => (argv[0] === 'systemctl' ? {stdout:
        'LoadState=loaded\nActiveState=active\nSubState=running\n'}
        : {exit: 1});
    await enabled({'inventory-destinations': JSON.stringify([{id: 'd1',
        label: 'Head office', url: 'https://odoo.example.invalid',
        db: 'base1'}]), 'inventory-pilot': 'd1'});
    await settle(60);
}

/** Answers the GET /web/login of the next report; resolves to its POST. */
async function nextPost() {
    const login = fake.http.filter(m => m.method === 'GET' &&
        m.status !== 303).at(-1);
    assert.ok(login, 'a report is on its way');
    answer(login, {status: 303});
    await settle(40);
    return fake.http.filter(m => m.method === 'POST').at(-1);
}

/** Answers the next report with `json`; resolves to the body it sent. */
async function answerReport(json) {
    const post = await nextPost();
    answer(post, {status: 200, body: JSON.stringify({protocol: '1.1',
        accepted: [], heartbeat_s: 900, ...json})});
    await settle(80);
    return JSON.parse(post.body);
}

const HASH = '0123456789abcdef'.repeat(4);

test('the_first_pilot_asks_before_applying', async () => {
    await pilotEnabled();
    const sent = await answerReport({config: {revision: 3, hash: HASH,
        settings: {session_refresh_sec: 2}, locked: [],
        ask: ['session_refresh_sec']}});
    assert.equal(sent.config.pilot, true);
    assert.equal(fake.notifications.length, 1);
    const [n] = fake.notifications;
    assert.equal(n.title, 'Stream Deck: keep your settings or use Odoo\'s?');
    assert.ok(n.body.includes('Head office'));
    assert.ok(n.body.includes('session_refresh_sec'));
    assert.deepEqual(n.actions.map(a => a.label),
        ['Use Odoo\'s settings', 'Keep my settings']);
    const menu = mounted('device').menu.items.map(i => i.text);
    assert.ok(menu.includes('Use Odoo\'s settings (rev. 3)'));
    assert.ok(menu.includes('Keep my settings (rev. 3)'));
    assert.ok(!menu.some(t => t.startsWith('Apply Stream Deck')));
    assert.equal(readFileSync(deckConfPath(), 'utf8'), PILOT_CONF,
        'nothing written before the answer');
    n.actions[1].cb();
    await settle(60);
    assert.equal(readFileSync(deckConfPath(), 'utf8'), PILOT_CONF,
        'keeping writes nothing');
    const next = JSON.parse((await nextPost()).body);
    assert.equal(next.config.choice, 'keep_local');
    assert.ok(!mounted('device').menu.items.some(i =>
        i.text === 'Keep my settings (rev. 3)'), 'the question is gone');
});

test('a new revision is notified once, its Apply action applies it',
    async () => {
        await pilotEnabled();
        await answerReport({config: {revision: 4, hash: HASH,
            settings: {deck_program: 'controller'}, locked: []}});
        assert.equal(fake.notifications.length, 1);
        const [n] = fake.notifications;
        assert.equal(n.title, 'New Stream Deck configuration — Head office');
        assert.ok(n.body.includes('deck_program'));
        assert.deepEqual(n.actions.map(a => a.label), ['Apply']);
        assert.ok(mounted('device').menu.items.some(i => i.text ===
            'Apply Stream Deck configuration (rev. 4): deck_program'));
        n.actions[0].cb();
        await settle(80);
        assert.equal(readFileSync(deckConfPath(), 'utf8'),
            '# kept\nDECK_PROGRAM=controller\nDECK_SESSION_REFRESH_SEC=5\n');
        assert.ok(fake.spawned.some(s => s.argv.join(' ') ===
            'systemctl --user restart erplibre-home-streamdeck.service'));
        assert.equal(fake.notifications.length, 1, 'notified once');
    });

test('disable withdraws the notification source', async () => {
    await pilotEnabled();
    await answerReport({config: {revision: 4, hash: HASH,
        settings: {deck_program: 'controller'}, locked: []}});
    const source = fake.notifications[0].source;
    ext.disable();
    ext = null;
    assert.equal(source.destroyed, true);
});

test('the strings of the deck menu and the notification are translated',
    () => {
        const catalog = rel => readFileSync(new URL(`../../${rel}`,
            import.meta.url), 'utf8');
        const fr = catalog('po/fr.po');
        const strings = ['Apply Stream Deck configuration (rev. {n}): {keys}',
            'Stream Deck: keep your settings or use Odoo\'s? ({keys})',
            'Use Odoo\'s settings (rev. {n})', 'Keep my settings (rev. {n})',
            'New Stream Deck configuration — {label}',
            'Revision {n} changes: {keys}',
            'Stream Deck: keep your settings or use Odoo\'s?',
            '{label} sets other values for: {keys}',
            'Apply', 'Use Odoo\'s settings', 'Keep my settings'];
        for (const id of strings) {
            const m = fr.match(new RegExp(`msgid "${id.replace(
                /[.*+?^${}()|[\]\\]/g, '\\$&')}"\\nmsgstr "(.+)"`));
            assert.ok(m && m[1] !== id, `fr: ${id}`);
            for (const other of ['po/en.po', 'po/erplibre-home.pot'])
                assert.ok(catalog(other).includes(`msgid "${id}"`),
                    `${other}: ${id}`);
        }
    });

test('a second enable does not rerun the v1 to v2 migration', async () => {
    await enabled({'migration-done': false, 'schema-version': 1,
        'films': '[{"id": "f1"}]'});
    assert.equal(fake.settings.get_int('schema-version'), 2);
    assert.equal(fake.settings.get_boolean('migration-done'), true);
    assert.deepEqual(JSON.parse(fake.settings.get_string('media')),
        [{kind: 'video', id: 'f1'}]);
    // The user empties the media list; the films list stays as it was.
    fake.settings.set_string('media', '[]');
    const settings = fake.settings;
    ext.disable();
    ext = new ERPLibreHomeExtension({
        uuid: 'erplibre-home@technolibre.ca', path: fake.root});
    ext.enable();
    await settle();
    assert.equal(settings.get_int('schema-version'), 2);
    assert.equal(settings.get_string('media'), '[]');
});

test('enable keeps the column of a fixed-columns grid once', async () => {
    await enabled({'workspace-grid-fixed': 'columns',
        'workspace-grid-show-line': true});
    const settings = fake.settings;
    assert.equal(settings.get_boolean('workspace-grid-show-column'), true);
    assert.equal(settings.get_boolean('workspace-grid-show-line'), false);
    assert.equal(settings.get_boolean('workspace-grid-prefix-migrated'),
        true);
    // The user then asks for the row: a second enable keeps it.
    settings.set_boolean('workspace-grid-show-line', true);
    settings.set_boolean('workspace-grid-show-column', false);
    ext.disable();
    ext = new ERPLibreHomeExtension({
        uuid: 'erplibre-home@technolibre.ca', path: fake.root});
    ext.enable();
    await settle();
    assert.equal(settings.get_boolean('workspace-grid-show-line'), true);
    assert.equal(settings.get_boolean('workspace-grid-show-column'), false);
});

test('enable leaves the switches of a fixed-rows grid as they are',
    async () => {
        await enabled({'workspace-grid-fixed': 'rows',
            'workspace-grid-show-line': true});
        assert.equal(fake.settings.get_boolean('workspace-grid-show-line'),
            true);
        assert.equal(fake.settings.get_boolean('workspace-grid-show-column'),
            false);
        assert.equal(fake.settings.get_boolean(
            'workspace-grid-prefix-migrated'), true);
    });

/** One ERPLibre checkout under fake.root, answered by the glob scan. */
async function enabledWithCheckout(overrides = {}) {
    const dir = join(fake.root, 'erplibre01');
    mkdirSync(join(dir, '.git'), {recursive: true});
    writeFileSync(join(dir, 'env_var.sh'), 'export ERPLIBRE_PORT_HTTP=8071\n');
    fake.programs = ['gnome-terminal'];
    fake.onSpawn = argv => (argv[0] === '__sync__'
        ? {stdout: `${dir}\n`} : {});
    await enabled({'erplibre-auto-detect': true,
        'erplibre-local-pattern': `${fake.root}/erplibre*`, ...overrides});
    return dir;
}

test('ListInstances lists the remote and the local instances', async () => {
    const dir = await enabledWithCheckout(
        {instances: JSON.stringify([REMOTE])});
    const listed = JSON.parse(ext.ListInstances());
    assert.deepEqual(listed.map(i => [i.id, i.type]),
        [['r1', 'remote'], [`local:${dir}`, 'local']]);
    // The id is the same after a rescan.
    await mounted('erplibre')._rescanThenRebuild();
    assert.deepEqual(JSON.parse(ext.ListInstances()).map(i => i.id),
        ['r1', `local:${dir}`]);
});

test('OpenInstance start_server on a local id runs make run there',
    async () => {
        const dir = await enabledWithCheckout();
        assert.equal(ext.OpenInstance(`local:${dir}`, 'start_server'), true);
        await settle();
        assert.deepEqual(fake.spawned.map(s => s.argv)
            .filter(a => a[0] === 'gnome-terminal'),
        [['gnome-terminal', `--working-directory=${dir}`, '--', 'bash',
            '-lc', 'make run; exec bash']]);
    });

const panelIds = () => fake.panel.map(p => p.role.split('-').at(-1));

test('enable-<id> and button-order apply live, without re-enable',
    async () => {
        await enabled();
        const pencil = mounted('pencil');
        fake.panel = [];
        fake.settings.set_boolean('enable-pencil', false);
        assert.equal(pencil.destroyed, true, 'unmounted');
        assert.deepEqual(fake.panel, [], 'nothing else remounted');
        fake.settings.set_boolean('enable-pencil', true);
        assert.deepEqual(panelIds(), ['pencil']);
        assert.notEqual(mounted('pencil'), pencil, 'a new indicator');

        fake.panel = [];
        const order = ['controller', 'pencil', 'media', 'erplibre',
            'network', 'device', 'terminals', 'workspaces', 'summary'];
        fake.settings.set_strv('button-order', order);
        assert.deepEqual(panelIds(), order.filter(id => id !== 'summary'));
        fake.panel = [];
        fake.settings.set_strv('button-order', [...order].reverse());
        assert.deepEqual(panelIds(),
            [...order].reverse().filter(id => id !== 'summary'));
    });

test('the controller\'s Open prefs opens the preferences', async () => {
    await enabled();
    const item = mounted('controller').menu.items
        .find(i => i.text === '⚙ Open prefs');
    assert.ok(item);
    item.activate();
    assert.equal(fake.prefsOpened, 1);
});

test('disable destroys every indicator and leaves nothing running',
    async () => {
        fake.programs = ['nmap'];
        fake.onSpawn = argv => (argv[0] === 'nmap' ? {hang: true} : {});
        await enabled({'network-cidrs': ['10.4.4.0/24'],
            'network-auto-refresh-sec': 60, 'device-auto-refresh-sec': 30});
        const settings = fake.settings;
        const indicators = fake.panel.map(p => p.indicator);
        assert.equal(indicators.length, 8);
        mounted('network')._startScan();
        await settle();
        const nmap = fake.spawned.find(s => s.argv[0] === 'nmap');
        assert.ok(nmap, 'a scan runs');
        ext.disable();
        ext = null;
        await settle();
        assert.ok(indicators.every(i => i.destroyed), 'all destroyed');
        assert.equal(nmap.killed, true, 'the scan is cancelled');
        const repeating = fake.timeouts.filter(t =>
            !t.removed && [60000, 30000].includes(t.ms));
        assert.deepEqual(repeating, [], 'the refresh timers are removed');
        assert.deepEqual(settings.handlers.map(h => h.signal), [],
            'every settings handler is disconnected');
    });

test('a failed pull aborts the rebase, notifies, imports nothing',
    async () => {
        const repo = join(fake.root, 'sync');
        mkdirSync(repo);
        writeFileSync(join(repo, 'erplibre-home.json'), JSON.stringify({
            schema_version: 2, settings: {paths: '[{"path": "/theirs"}]'}}));
        fake.onSpawn = argv => (argv[0] === 'git' && argv[3] === 'pull'
            ? {exit: 1} : {});
        await enabled({'enable-git-sync': true, 'git-sync-path': repo});
        await settle();
        assert.deepEqual(fake.spawned.filter(s => s.argv[0] === 'git')
            .map(s => s.argv), [PULL_ARGV(repo),
            ['git', '-C', repo, 'rebase', '--abort']]);
        assert.equal(fake.notified.length, 1);
        assert.match(fake.notified[0][1], /Manual merge required/);
        assert.equal(fake.settings.get_string('paths'), '[]');
    });

test('a successful pull imports the sync file', async () => {
    const repo = join(fake.root, 'sync');
    mkdirSync(repo);
    writeFileSync(join(repo, 'erplibre-home.json'), JSON.stringify({
        schema_version: 2, settings: {paths: '[{"path": "/theirs"}]'}}));
    await enabled({'enable-git-sync': true, 'git-sync-path': repo});
    await settle();
    assert.equal(fake.settings.get_string('paths'), '[{"path": "/theirs"}]');
    assert.deepEqual(fake.notified, []);
    // The import itself schedules no write back.
    assert.deepEqual(fake.timeouts.filter(t => t.ms === 5000 && !t.removed),
        []);
});

test('a change of any synced key schedules the sync write', async () => {
    const repo = join(fake.root, 'sync');
    mkdirSync(repo);
    await enabled({'enable-git-sync': true, 'git-sync-path': repo});
    const changes = [
        ['set_string', 'terminal-claude-cmd', 'claude --continue'],
        ['set_strv', 'network-cidrs', ['10.9.9.0/24']],
        ['set_string', 'network-ssh-user', 'ops'],
        ['set_string', 'erplibre-local-pattern', '~/odoo*'],
        ['set_boolean', 'erplibre-auto-detect', false],
        ['set_int', 'device-auto-refresh-sec', 15],
        ['set_string', 'media-sort-mode', 'alpha'],
    ];
    for (const [setter, key, value] of changes) {
        const before = fake.timeouts.length;
        fake.settings[setter](key, value);
        assert.equal(fake.timeouts.slice(before)
            .filter(t => t.ms === 5000).length, 1, key);
    }
    for (const key of ['schema-version']) {
        const before = fake.timeouts.length;
        fake.settings.set_int(key, 2);
        assert.equal(fake.timeouts.slice(before)
            .filter(t => t.ms === 5000).length, 0, key);
    }
});

// ------------------------------------------------- screen lock

/**
 * A Shell for the lock tests: a workspace manager of `count` workspaces
 * as `global.workspace_manager`, and GNOME Shell's WorkspaceTracker cut
 * down to what GridDynamicWorkspaces reads, its own _checkWorkspaces
 * counting its runs in `gnomeRuns`. `gnomeCheck` is that original
 * member, there to tell whether the grid's policy is installed.
 */
function lockShell({count = 4} = {}) {
    const wm = workspaceManager({count});
    class Tracker {
        constructor() {
            this._checkWorkspacesId = 0;
            this._pauseWorkspaceCheck = false;
            this.gnomeRuns = 0;
        }

        get _workspaces() {
            return wm.workspaces;
        }

        _checkWorkspaces() {
            this.gnomeRuns++;
            this._checkWorkspacesId = 0;
            return false;
        }

        _queueCheckWorkspaces() {}
    }
    globalThis.global = {
        workspace_manager: wm,
        get_window_actors: () => [],
        get_current_time: () => 0,
        compositor: {get_laters: () => ({remove() {}})},
    };
    GI.Meta.prefs_get_dynamic_workspaces = () =>
        fake.schemas['org.gnome.mutter'].get_boolean('dynamic-workspaces');
    GI.Shell.WindowTracker = {get_default: () => ({
        get_startup_sequences: () => []})};
    const tracker = new Tracker();
    Main.wm._workspaceTracker = tracker;
    return {wm, tracker, Tracker,
        gnomeCheck: Tracker.prototype._checkWorkspaces};
}

// Mutter's own layout, written back when the extension's layout stops.
const GNOME_LAYOUT = [0, false, 1, -1];
// The default grid with 4 workspaces: 2 fixed rows, column by column.
const GRID_LAYOUT = [0, true, 2, 2];

function lock() {
    fake.sessionMode.setMode('unlock-dialog');
}

function unlock() {
    fake.sessionMode.setMode('user');
}

test('sessionLocked reads the lock screen from the session mode', () => {
    assert.equal(sessionLocked({currentMode: 'unlock-dialog'}), true);
    assert.equal(sessionLocked({currentMode: 'x', isLocked: true}), true);
    assert.equal(sessionLocked({currentMode: 'user', isLocked: false}),
        false);
    // A mode derived from 'user', as GNOME Classic's, is unlocked.
    assert.equal(sessionLocked({currentMode: 'classic', parentMode: 'user',
        isLocked: false}), false);
    assert.equal(sessionLocked(null), false);
});

test('metadata.json keeps the extension enabled on the lock screen', () => {
    const metadata = JSON.parse(readFileSync(new URL('../../metadata.json',
        import.meta.url), 'utf8'));
    assert.deepEqual(metadata['session-modes'], ['user', 'unlock-dialog']);
});

test('the lock keeps the grid and stops the panel and D-Bus, by default',
    async () => {
        const {wm, tracker, Tracker, gnomeCheck} = lockShell();
        try {
            await enabled({'workspace-layout': 'grid'});
            assert.equal(fake.settings.get_boolean('keep-active-when-locked'),
                true);
            const indicators = fake.panel.map(p => p.indicator);
            assert.ok(indicators.length > 0);
            assert.equal(fake.exported[0].exported, true);
            assert.equal(ext.ShowAlertHistory('{"entries": []}'), true);
            const dialog = fake.dialogs.at(-1);

            lock();
            assert.equal(ext.userActive, false);
            assert.ok(indicators.every(i => i.destroyed));
            assert.equal(fake.exported[0].exported, false);
            assert.equal(dialog.closed, true);
            // The grid stays: Mutter's layout and the grid's policy.
            assert.equal(ext.layoutActive, true);
            assert.deepEqual(wm.overrides.at(-1), GRID_LAYOUT);
            assert.notEqual(Tracker.prototype._checkWorkspaces, gnomeCheck);
            tracker._checkWorkspaces();
            assert.equal(tracker.gnomeRuns, 0);
            // An indicator toggled while locked mounts nothing.
            const mounts = fake.panel.length;
            fake.settings.set_boolean('enable-workspaces', false);
            fake.settings.set_boolean('enable-workspaces', true);
            assert.equal(fake.panel.length, mounts);
        } finally {
            delete globalThis.global;
        }
    });

test('the lock closes a dialog opened from a panel menu, its action unrun',
    async () => {
        const {wm} = lockShell();
        try {
            await enabled({'workspace-layout': 'grid'});
            const before = fake.dialogs.length;
            mounted('workspaces')._startRenameAll();
            assert.equal(fake.dialogs.length, before + 1);
            const dialog = fake.dialogs.at(-1);
            assert.equal(dialog.constructor.name, 'WorkspaceNamesDialog');
            assert.ok(openDialogCount() >= 1);
            const names = wm.overrides.length;

            lock();
            assert.equal(dialog.closed, true);
            assert.equal(openDialogCount(), 0);
            // Closing is not confirming: no name was written.
            assert.deepEqual(fake.schemas['org.gnome.desktop.wm.preferences']
                .get_strv('workspace-names'), []);
            assert.equal(wm.overrides.length, names);
        } finally {
            delete globalThis.global;
        }
    });

test('the unlock rebuilds the panel and D-Bus, the grid untouched',
    async () => {
        const {wm, Tracker, gnomeCheck} = lockShell();
        try {
            await enabled({'workspace-layout': 'grid'});
            const mounted = fake.panel.length;
            lock();
            const writes = wm.overrides.length;
            unlock();
            assert.equal(ext.userActive, true);
            assert.equal(fake.panel.length, 2 * mounted);
            assert.ok(fake.panel.slice(mounted).every(p =>
                !p.indicator.destroyed));
            assert.equal(fake.exported.length, 2);
            assert.equal(fake.exported[1].exported, true);
            // The layout never stopped: nothing written again.
            assert.equal(wm.overrides.length, writes);
            assert.notEqual(Tracker.prototype._checkWorkspaces, gnomeCheck);
        } finally {
            delete globalThis.global;
        }
    });

test('with keep-active-when-locked off the lock stops the grid as well',
    async () => {
        const {wm, tracker, Tracker, gnomeCheck} = lockShell();
        try {
            await enabled({'workspace-layout': 'grid',
                'keep-active-when-locked': false});
            assert.notEqual(Tracker.prototype._checkWorkspaces, gnomeCheck);
            lock();
            assert.equal(ext.userActive, false);
            assert.equal(ext.layoutActive, false);
            assert.equal(fake.exported[0].exported, false);
            // GNOME's layout and GNOME's own policy while locked.
            assert.deepEqual(wm.overrides.at(-1), GNOME_LAYOUT);
            assert.equal(Tracker.prototype._checkWorkspaces, gnomeCheck);
            tracker._checkWorkspaces();
            assert.equal(tracker.gnomeRuns, 1);
            unlock();
            assert.equal(ext.userActive, true);
            assert.equal(ext.layoutActive, true);
            assert.deepEqual(wm.overrides.at(-1), GRID_LAYOUT);
            assert.notEqual(Tracker.prototype._checkWorkspaces, gnomeCheck);
        } finally {
            delete globalThis.global;
        }
    });

test('keep-active-when-locked applies live, the lock screen staying bare',
    async () => {
        const {wm, Tracker, gnomeCheck} = lockShell();
        try {
            await enabled({'workspace-layout': 'grid'});
            // Unlocked, the key changes nothing.
            fake.settings.set_boolean('keep-active-when-locked', false);
            assert.equal(ext.layoutActive, true);
            assert.equal(ext.userActive, true);
            fake.settings.set_boolean('keep-active-when-locked', true);

            lock();
            const mounts = fake.panel.length;
            const exports = fake.exported.length;
            fake.settings.set_boolean('keep-active-when-locked', false);
            assert.equal(ext.layoutActive, false);
            assert.deepEqual(wm.overrides.at(-1), GNOME_LAYOUT);
            assert.equal(Tracker.prototype._checkWorkspaces, gnomeCheck);
            fake.settings.set_boolean('keep-active-when-locked', true);
            assert.equal(ext.layoutActive, true);
            assert.deepEqual(wm.overrides.at(-1), GRID_LAYOUT);
            assert.notEqual(Tracker.prototype._checkWorkspaces, gnomeCheck);
            // Neither change brought the panel or D-Bus back.
            assert.equal(ext.userActive, false);
            assert.equal(fake.panel.length, mounts);
            assert.equal(fake.exported.length, exports);
        } finally {
            delete globalThis.global;
        }
    });

test('disable while locked stops everything and lets go of the session',
    async () => {
        const {wm, Tracker, gnomeCheck} = lockShell();
        try {
            await enabled({'workspace-layout': 'grid'});
            lock();
            ext.disable();
            ext = null;
            assert.deepEqual(wm.overrides.at(-1), GNOME_LAYOUT);
            assert.equal(Tracker.prototype._checkWorkspaces, gnomeCheck);
            assert.equal(fake.sessionMode.handlers.length, 0);
            assert.equal(fake.settings.handlers.length, 0);
            // An unlock after disable rebuilds nothing.
            const mounts = fake.panel.length;
            unlock();
            assert.equal(fake.panel.length, mounts);
        } finally {
            delete globalThis.global;
        }
    });

test('enable on the lock screen starts the grid only', async () => {
    const {wm, Tracker, gnomeCheck} = lockShell();
    try {
        lock();
        await enabled({'workspace-layout': 'grid'});
        assert.equal(fake.panel.length, 0);
        assert.equal(fake.exported.length, 0);
        assert.equal(ext.layoutActive, true);
        assert.deepEqual(wm.overrides.at(-1), GRID_LAYOUT);
        assert.notEqual(Tracker.prototype._checkWorkspaces, gnomeCheck);
        unlock();
        assert.ok(fake.panel.length > 0);
        assert.equal(fake.exported.at(-1).exported, true);
    } finally {
        delete globalThis.global;
    }
});
