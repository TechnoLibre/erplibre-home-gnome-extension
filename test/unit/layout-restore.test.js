// The deck's window layouts through extension.js: ListWindows,
// CaptureLayout, RestoreLayout and ApplyLayout on four simulated screens.

import {test, beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {fake, makeSettings, placeable, settle, workspaceManager}
    from './gjs-fake.js';
import {memoryIo, terminalFiles} from './terminal-fixtures.js';

const {default: ERPLibreHomeExtension} = await import('../../extension.js');
const Main = await import('resource:///org/gnome/shell/ui/main.js');
const {Meta} = globalThis.__gjsFake.gi;

let ext = null;
let savedWorkArea;

beforeEach(() => {
    fake.reset();
    savedWorkArea = Main.layoutManager.getWorkAreaForMonitor;
});

afterEach(() => {
    try { ext?.disable(); } catch (_e) {}
    ext = null;
    Main.layoutManager.getWorkAreaForMonitor = savedWorkArea;
    delete globalThis.global;
});

// Four invented screens: A primary, B right of it, C right of B, D under A.
const FOUR = [
    {connector: 'DP-1', name: 'Demo A', x: 0, y: 0, w: 1920, h: 1080},
    {connector: 'DP-2', name: 'Demo B', x: 1920, y: 0, w: 2560, h: 1440},
    {connector: 'HDMI-1', name: 'Demo C', x: 4480, y: 0, w: 1920, h: 1080},
    {connector: 'eDP-1', name: 'Demo D', x: 0, y: 1080, w: 1920, h: 1200},
];

/**
 * A Shell with `screens` (index = position), `count` workspaces and
 * `wins`: global.display, workspace_manager and backend's monitor
 * manager, and Main.layoutManager's work areas (each screen's geometry).
 */
function shell(screens, wins, count = 4) {
    const wm = workspaceManager({count});
    for (const w of wins) w._wm = wm;
    for (const w of wins) wm.workspaces[w._ws ?? 0].windows.push(w);
    const rect = s => ({x: s.x, y: s.y, width: s.w, height: s.h});
    globalThis.global = {
        workspace_manager: wm,
        get_current_time: () => 0,
        display: {
            focus_window: null,
            get_n_monitors: () => screens.length,
            get_monitor_geometry: i => rect(screens[i]),
            get_primary_monitor: () => 0,
            sort_windows_by_stacking: list => list.slice(),
            get_current_time_roundtrip: () => 1,
            connect: () => 0,
            disconnect: () => {},
        },
        backend: {get_monitor_manager: () => ({
            get_logical_monitors: () => screens.map((s, i) => ({
                get_number: () => i,
                get_monitors: () => [{get_connector: () => s.connector,
                    get_display_name: () => s.name}],
            })),
        })},
    };
    Main.layoutManager.getWorkAreaForMonitor = i => rect(screens[i]);
    return wm;
}

/** A normal window on workspace `ws`, monitor `monitor`. */
function window({id, title, wmClass = 'Demo-editor', monitor = 0, ws = 0,
    rect = {x: 10, y: 10, width: 400, height: 300}, flags = 0, pid = 900}) {
    const w = placeable({
        _ws: ws,
        get_stable_sequence: () => id,
        get_title: () => title,
        get_wm_class: () => wmClass,
        get_pid: () => pid,
        get_window_type: () => Meta.WindowType.NORMAL,
        is_skip_taskbar: () => false,
        get_workspace: () => w._wm.workspaces[w._ws],
        is_on_all_workspaces: () => false,
        is_always_on_all_workspaces: () => false,
        get_maximize_flags: () => w.flags,
        is_fullscreen: () => false,
        get_user_time: () => 0,
    }, rect);
    w.flags = flags;
    w.monitor = monitor;
    w.get_monitor = () => w.monitor;
    const record = w.move_to_monitor;
    w.move_to_monitor = m => { record(m); w.monitor = m; };
    const change = w.change_workspace_by_index;
    w.change_workspace_by_index = (i, ...rest) => {
        change(i, ...rest);
        w._ws = i;
    };
    return w;
}

async function enabled() {
    fake.settings = makeSettings({'enable-claude-state-watch': false});
    ext = new ERPLibreHomeExtension({
        uuid: 'erplibre-home@technolibre.ca', path: fake.root});
    ext.enable();
    await settle();
    return ext;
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

/**
 * Calls RestoreLayout with `payload` (an object, or text as is) the way
 * GJS does, and resolves with its answer. Without the terminals option
 * the windows are placed before this resolves, as before the answer.
 */
async function restore(payload) {
    let got = null;
    ext.RestoreLayoutAsync([typeof payload === 'string' ? payload
        : JSON.stringify(payload)], {return_value: v => { got = v; }});
    await settle(60);
    assert.equal(got?.type, '(i)');
    return got.value[0];
}

/** One window per screen, each 10, 40 from its screen's origin. */
function onePerScreen() {
    return FOUR.map((s, i) => window({id: i + 1, title: `w${i}`,
        monitor: i, ws: i,
        rect: {x: s.x + 10, y: s.y + 40, width: 400, height: 300}}));
}

test('CaptureLayout and RestoreLayout are exported with their signatures',
    async () => {
        shell(FOUR, []);
        await enabled();
        const xml = fake.exported[0].xml;
        assert.match(xml, /<method name="CaptureLayout">\s*<arg type="s" direction="in" name="options"\/>\s*<arg type="s" direction="out" name="json"\/>/);
        assert.match(xml, /<method name="RestoreLayout">\s*<arg type="s" direction="in" name="payload"\/>\s*<arg type="i" direction="out" name="placed"\/>/);
        const obj = fake.exported[0].object;
        assert.equal(typeof obj.CaptureLayoutAsync, 'function');
        assert.equal(typeof obj.RestoreLayoutAsync, 'function');
        // GJS answers a method from its synchronous form when both exist.
        assert.equal(obj.RestoreLayout, undefined);
    });

test('ListWindows answers each window with its screen on four screens',
    async () => {
        shell(FOUR, onePerScreen());
        await enabled();
        const out = JSON.parse(ext.ListWindows());
        assert.deepEqual(out.map(r => [r.id, r.monitor, r.workspace,
            r.screen.connector, r.screen.w, r.rect.x, r.rect.y, r.x, r.y]), [
            ['1', 0, 0, 'DP-1', 1920, 10, 40, 10, 40],
            ['2', 1, 1, 'DP-2', 2560, 10, 40, 1930, 40],
            ['3', 2, 2, 'HDMI-1', 1920, 10, 40, 4490, 40],
            ['4', 3, 3, 'eDP-1', 1920, 10, 1120 - 1080, 10, 1120],
        ]);
        assert.ok(out.every(r => !('cwds' in r)));
    });

test('RestoreLayout puts each window back on its re-plugged screen',
    async () => {
        const wins = onePerScreen();
        shell(FOUR, wins);
        await enabled();
        const saved = JSON.parse(ext.ListWindows());
        // The screens come back in another order, at other origins.
        const order = [2, 3, 0, 1];
        let x = 0;
        const moved = order.map(i => {
            const s = {...FOUR[i], x, y: 0};
            x += s.w;
            return s;
        });
        for (const w of wins) {
            w.rect = {x: 0, y: 0, width: 100, height: 100};
            w.monitor = 0;
            w.calls.length = 0;
        }
        shell(moved, wins);
        const n = await restore({windows: saved});
        assert.equal(n, 4);
        runSources();
        // w0 was on DP-1, now index 2 at x 1920+1920=3840.
        assert.deepEqual(wins.map(w => [w.monitor, w.rect.x, w.rect.y,
            w.rect.width]), [
            [2, 3850, 40, 400], [3, 5770, 40, 400], [0, 10, 40, 400],
            [1, 1930, 40, 400]]);
        assert.deepEqual(wins.map(w => w._ws), [0, 1, 2, 3]);
    });

test('a missing screen sends its window to the primary, scaled screens scale',
    async () => {
        const wins = [
            window({id: 1, title: 'half', monitor: 1,
                rect: {x: 1920, y: 0, width: 1280, height: 1440}}),
            window({id: 2, title: 'lost', monitor: 2,
                rect: {x: 4500, y: 20, width: 600, height: 400}}),
        ];
        shell(FOUR, wins);
        await enabled();
        const saved = JSON.parse(ext.ListWindows());
        const smaller = [FOUR[0], {...FOUR[1], w: 1920, h: 1080}];
        shell(smaller, wins);
        assert.equal(await restore({windows: saved}), 2);
        runSources();
        assert.deepEqual(wins[0].rect,
            {x: 1920, y: 0, width: 960, height: 1080});
        assert.equal(wins[1].monitor, 0);
        assert.deepEqual(wins[1].rect,
            {x: 20, y: 20, width: 600, height: 400});
    });

test('a maximized window is maximized on the frame it takes back',
    async () => {
        const wins = [window({id: 1, title: 'big', monitor: 1,
            rect: {x: 2020, y: 100, width: 800, height: 600}})];
        shell(FOUR, wins);
        await enabled();
        // Maximized after the extension saw its frame.
        wins[0].flags = 3;
        wins[0].rect = {x: 1920, y: 0, width: 2560, height: 1440};
        const saved = JSON.parse(ext.ListWindows());
        assert.deepEqual(saved[0].rect, {x: 0, y: 0, w: 2560, h: 1440});
        assert.deepEqual(saved[0].restore_rect,
            {x: 100, y: 100, w: 800, h: 600});
        saved[0].fullscreen = true;
        wins[0].calls.length = 0;
        ext.RestoreLayoutAsync([JSON.stringify({windows: saved})],
            {return_value: () => {}});
        const names = () => wins[0].calls.map(c => c[0]);
        assert.ok(names().includes('unmaximize'));
        assert.ok(!names().includes('set_maximize_flags'));
        assert.ok(!names().includes('make_fullscreen'));
        runSources();
        assert.deepEqual(names().slice(-2),
            ['set_maximize_flags', 'make_fullscreen']);
        const resize = wins[0].calls.findLast(c => c[0] === 'move_resize_frame');
        assert.deepEqual(resize, ['move_resize_frame', true, 2020, 100, 800,
            600]);
    });

test('a maximized window of unknown frame keeps its own, maximized at once',
    async () => {
        const wins = [window({id: 1, title: 'big', monitor: 1, flags: 3,
            rect: {x: 1920, y: 0, width: 2560, height: 1440}})];
        shell(FOUR, wins);
        await enabled();
        const saved = JSON.parse(ext.ListWindows());
        assert.equal(saved[0].restore_rect, null);
        // Now on screen A, out of the maximized state.
        wins[0].flags = 0;
        wins[0].monitor = 0;
        wins[0].calls.length = 0;
        assert.equal(await restore({windows: saved}), 1);
        runSources();
        const names = wins[0].calls.map(c => c[0]);
        assert.ok(!names.includes('move_resize_frame'));
        assert.ok(!names.includes('unmaximize'));
        assert.deepEqual(names.filter(n => n !== 'change_workspace_by_index'),
            ['move_to_monitor', 'set_maximize_flags']);
        assert.equal(wins[0].monitor, 1);
    });

/** Records each raise and activation of `wins` in `log`. */
function watchStack(wins, log) {
    for (const w of wins) {
        w.raise = () => log.push(['raise', w.get_title()]);
        w.activate = () => log.push(['activate', w.get_title()]);
    }
}

test('RestoreLayout raises the windows in saved order, the focused last',
    async () => {
        const wins = [window({id: 1, title: 'low'}),
            window({id: 2, title: 'mid'}), window({id: 3, title: 'top'})];
        shell(FOUR, wins);
        global.display.focus_window = wins[1];
        await enabled();
        const saved = JSON.parse(ext.ListWindows());
        assert.deepEqual(saved.map(r => [r.stacking, r.focused]),
            [[0, false], [1, true], [2, false]]);
        // Restored with the saved stacking reversed.
        saved[0].stacking = 2;
        saved[2].stacking = 0;
        const log = [];
        watchStack(wins, log);
        assert.equal(await restore({windows: saved}), 3);
        assert.deepEqual(log, [['raise', 'top'], ['raise', 'low'],
            ['raise', 'mid'], ['activate', 'mid']]);
        // A focused window put on another workspace is raised, not
        // focused: the restore does not switch the workspace.
        saved[1].workspace = 2;
        log.length = 0;
        await restore({windows: saved});
        assert.deepEqual(log.map(e => e[0]), ['raise', 'raise', 'raise']);
    });

test('without the workspaces option no window changes workspace',
    async () => {
        const wins = onePerScreen();
        shell(FOUR, wins);
        await enabled();
        const saved = JSON.parse(ext.ListWindows());
        for (const w of wins) w._ws = 0;
        for (const w of wins) w.calls.length = 0;
        await restore({windows: saved, workspaces: false});
        runSources();
        assert.ok(wins.every(w => !w.calls.some(c =>
            c[0] === 'change_workspace_by_index')));
        await restore({windows: saved});
        assert.deepEqual(wins.map(w => w._ws), [0, 1, 2, 3]);
    });

/** A saved ptyxis record on screen DP-2, workspace 2, in /srv/demo. */
function savedTerminal(extra = {}) {
    return {id: '5', wm_class: 'org.gnome.Ptyxis', title: 'gone', x: 1930,
        y: 40, w: 700, h: 500, workspace: 2, monitor: 1, maximized: 0,
        stacking: 2, fullscreen: false, sticky: false,
        all_workspaces: false, terminal: 'ptyxis', cwds: ['/srv/demo'],
        screen: {connector: 'DP-2', index: 1, name: 'Demo B', w: 2560,
            h: 1440},
        rect: {x: 10, y: 40, w: 700, h: 500}, ...extra};
}

/**
 * Lets global.display hand its 'window-created' handlers out:
 * `handlers` holds the live ones, by id.
 */
function createdSignal() {
    const handlers = new Map();
    let next = 1;
    global.display.connect = (signal, cb) => {
        if (signal !== 'window-created') return 0;
        handlers.set(next, cb);
        return next++;
    };
    global.display.disconnect = id => { handlers.delete(id); };
    return handlers;
}

/** A new ptyxis window whose 'shown' handler the test runs. */
function newTerminal(id) {
    const created = window({id, title: 'new', wmClass: 'org.gnome.Ptyxis'});
    created._wm = global.workspace_manager;
    created.connect = (signal, cb) => {
        if (signal === 'shown') created._shown = cb;
        return 1;
    };
    created.disconnect = () => {};
    return created;
}

test('a closed terminal is reopened in its folder, once', async () => {
    fake.programs = ['ptyxis'];
    const wins = [window({id: 1, title: 'Notes'})];
    shell(FOUR, wins);
    await enabled();
    const saved = [...JSON.parse(ext.ListWindows()), savedTerminal()];
    // Without the option, nothing opens.
    assert.equal(await restore({windows: saved}), 1);
    assert.deepEqual(fake.spawned, []);
    const handlers = createdSignal();
    assert.equal(await restore({windows: saved, terminals: true}), 2);
    assert.deepEqual(fake.spawned.map(s => s.argv), [['ptyxis',
        '--new-window', '--working-directory=/srv/demo']]);
    assert.equal(handlers.size, 1);
    // A restore while that window is still to come does not spawn it
    // again.
    assert.equal(await restore({windows: saved, terminals: true}), 1);
    assert.equal(fake.spawned.length, 1);
    const created = newTerminal(9);
    for (const cb of [...handlers.values()]) cb(global.display, created);
    created._shown?.();
    await settle(40);
    runSources();
    // The second restore cancelled the first: the window it brings is
    // not placed, and its wait is gone.
    assert.equal(handlers.size, 0);
    assert.equal(fake.spawned.length, 1);
});

test('a reopened terminal is placed on its screen and workspace',
    async () => {
        fake.programs = ['ptyxis'];
        shell(FOUR, []);
        await enabled();
        const handlers = createdSignal();
        assert.equal(await restore({windows: [savedTerminal()],
            terminals: true}), 1);
        const created = newTerminal(9);
        for (const cb of [...handlers.values()]) cb(global.display, created);
        created._shown();
        await settle(40);
        runSources();
        assert.equal(created.monitor, 1);
        assert.equal(created._ws, 2);
        assert.deepEqual(created.rect,
            {x: 1930, y: 40, width: 700, height: 500});
        assert.equal(handlers.size, 0);
    });

test('the reopened terminals take their saved place in the stacking',
    async () => {
        fake.programs = ['ptyxis'];
        const wins = [window({id: 1, title: 'Notes'})];
        shell(FOUR, wins);
        global.display.focus_window = wins[0];
        await enabled();
        const handlers = createdSignal();
        // The terminal was below the focused Notes, above nothing.
        const saved = [...JSON.parse(ext.ListWindows()),
            savedTerminal({stacking: 0})];
        saved[0].stacking = 1;
        const log = [];
        watchStack(wins, log);
        assert.equal(await restore({windows: saved, terminals: true}), 2);
        assert.deepEqual(log, [['raise', 'Notes'], ['activate', 'Notes']]);
        log.length = 0;
        const created = newTerminal(9);
        watchStack([created], log);
        for (const cb of [...handlers.values()]) cb(global.display, created);
        created._shown();
        await settle(40);
        runSources();
        await settle(40);
        // Only the new window is raised; the focus, still on Notes,
        // stays there.
        assert.deepEqual(log, [['raise', 'new'], ['activate', 'Notes']]);
    });

test('a reopen that ends after the focus moved elsewhere leaves it there',
    async () => {
        fake.programs = ['ptyxis'];
        const wins = [window({id: 1, title: 'Notes'}),
            window({id: 2, title: 'Other'})];
        shell(FOUR, wins);
        global.display.focus_window = wins[0];
        await enabled();
        const handlers = createdSignal();
        // Only Notes is restored; Other is a window outside the restore.
        const saved = [JSON.parse(ext.ListWindows())[0],
            savedTerminal({stacking: 0})];
        saved[0].stacking = 1;
        const log = [];
        watchStack(wins, log);
        assert.equal(await restore({windows: saved, terminals: true}), 2);
        assert.deepEqual(log, [['raise', 'Notes'], ['activate', 'Notes']]);
        log.length = 0;
        // The user turns to Other while the terminal is still to come.
        global.display.focus_window = wins[1];
        const created = newTerminal(9);
        watchStack([created], log);
        for (const cb of [...handlers.values()]) cb(global.display, created);
        created._shown();
        await settle(40);
        runSources();
        await settle(40);
        assert.deepEqual(log, [['raise', 'new']]);
    });

test('an open terminal whose title changed is placed, not reopened',
    async () => {
        fake.programs = ['ptyxis'];
        const open = window({id: 4, title: 'vim notes.txt',
            wmClass: 'org.gnome.Ptyxis', pid: 400});
        shell(FOUR, [open]);
        await enabled();
        const files = terminalFiles();
        ext._probeIo = () => memoryIo(files.files, files.links);
        // The probe gives this window /home/u/proj: a saved terminal of
        // another folder is opened, the one of its folder takes it.
        const other = savedTerminal({id: '6', title: 'other',
            cwds: ['/srv/other'], rect: {x: 900, y: 40, w: 700, h: 500}});
        const mine = savedTerminal({cwds: ['/home/u/proj']});
        assert.equal(await restore({windows: [other, mine],
            terminals: true}), 2);
        runSources();
        assert.deepEqual(open.rect, {x: 1930, y: 40, width: 700,
            height: 500});
        assert.equal(open.monitor, 1);
        assert.deepEqual(fake.spawned.map(s => s.argv), [['ptyxis',
            '--new-window', '--working-directory=/srv/other']]);
    });

test('disable during a reopen leaves no wait, source or placement behind',
    async () => {
        fake.programs = ['ptyxis'];
        const wins = [window({id: 1, title: 'Notes', flags: 3})];
        shell(FOUR, wins);
        await enabled();
        const handlers = createdSignal();
        const saved = JSON.parse(ext.ListWindows());
        saved[0].restore_rect = {x: 100, y: 100, w: 800, h: 600};
        wins[0].calls.length = 0;
        await restore({windows: [...saved, savedTerminal()],
            terminals: true});
        assert.equal(fake.spawned.length, 1);
        assert.equal(handlers.size, 1);
        ext.disable();
        ext = null;
        assert.equal(handlers.size, 0);
        assert.deepEqual(fake.timeouts.filter(t => !t.removed), []);
        runSources();
        await settle(40);
        assert.ok(!wins[0].calls.some(c => c[0] === 'set_maximize_flags'));
        assert.equal(fake.spawned.length, 1);
    });

test('a CaptureLayout whose probe fails answers the windows, no folder',
    async () => {
        const wins = [window({id: 1, title: 'proj',
            wmClass: 'org.gnome.Ptyxis', pid: 400})];
        shell(FOUR, wins);
        await enabled();
        ext._probeIo = () => { throw new Error('demo'); };
        let got = null;
        ext.CaptureLayoutAsync(['{"terminals": true}'], {return_value: v => {
            got = v;
        }});
        await settle(60);
        assert.deepEqual(JSON.parse(got.value[0]).map(r => r.cwds), [[]]);
        ext._windowRecords = () => { throw new Error('demo'); };
        got = null;
        ext.CaptureLayoutAsync(['{}'], {return_value: v => { got = v; }});
        await settle(60);
        assert.equal(got.value[0], '[]');
        ext._captureLayout = () => Promise.reject(new Error('demo'));
        got = null;
        ext.CaptureLayoutAsync(['{}'], {return_value: v => { got = v; }});
        await settle(60);
        assert.equal(got.value[0], '[]');
    });

test('CaptureLayout gives the terminals the folders of their shells',
    async () => {
        const wins = [
            window({id: 1, title: 'proj', wmClass: 'org.gnome.Ptyxis',
                pid: 400}),
            window({id: 2, title: 'console', wmClass: 'org.gnome.Console',
                pid: 600}),
            window({id: 3, title: 'Notes'}),
        ];
        shell(FOUR, wins);
        await enabled();
        const files = terminalFiles();
        ext._probeIo = () => memoryIo(files.files, files.links);
        const answer = async options => {
            let got = null;
            ext.CaptureLayoutAsync([options], {return_value: v => {
                got = v;
            }});
            await settle(60);
            assert.equal(got.type, '(s)');
            return JSON.parse(got.value[0]);
        };
        const on = await answer('{"terminals": true}');
        assert.deepEqual(on.map(r => [r.terminal, r.cwds]), [
            ['ptyxis', ['/home/u/proj']], ['kgx', ['/tmp']], [null, []]]);
        const off = await answer('{}');
        assert.deepEqual(off.map(r => r.cwds), [[], [], []]);
    });

test('ApplyLayout restores a slot saved before the screens were recorded',
    async () => {
        const wins = [window({id: 1, title: 'Notes', monitor: 0})];
        shell(FOUR, wins);
        await enabled();
        const old = [{id: '7', wm_class: 'Demo-editor', title: 'Notes',
            x: 4500, y: 60, w: 640, h: 480, workspace: 2, monitor: 2,
            maximized: 0, stacking: 1}];
        assert.equal(ext.ApplyLayout(JSON.stringify(old)), 1);
        runSources();
        assert.deepEqual(wins[0].rect, {x: 4500, y: 60, width: 640,
            height: 480});
        assert.equal(wins[0]._ws, 2);
        assert.ok(!wins[0].calls.some(c => c[0] === 'move_to_monitor'));
        assert.equal(ext.ApplyLayout('{"windows": []}'), 0);
        assert.equal(await restore('[]'), 0);
    });
