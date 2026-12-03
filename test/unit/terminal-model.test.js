// lib/terminal-model.js: grouping, sorting, totals and the menu texts.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appLabel, buildModel, fill, formatBytes, screenGpuLine, screenTitle,
    shortenPath, tabLabel, tabMemoryText, totalLabel, windowLabel}
    from '../../lib/terminal-model.js';
import {prefixOf} from '../../lib/workspace-snapshot.js';

const MiB = 1024 * 1024;

test('formatBytes uses binary units, one decimal below 10', () => {
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(3.4 * 1024), '3.4 KiB');
    assert.equal(formatBytes(51 * MiB), '51 MiB');
    assert.equal(formatBytes(1.25 * 1024 * MiB), '1.3 GiB');
    assert.equal(formatBytes(null), '?');
    assert.equal(formatBytes(NaN), '?');
});

test('shortenPath writes the home folder ~', () => {
    assert.equal(shortenPath('/home/u/proj', '/home/u'), '~/proj');
    assert.equal(shortenPath('/home/u', '/home/u'), '~');
    assert.equal(shortenPath('/home/user2/x', '/home/u'), '/home/user2/x');
    assert.equal(shortenPath(null, '/home/u'), '');
});

const windows = [
    {id: 3, title: 'b', app: 'ptyxis', pid: 400, workspace: 1,
        monitorIndex: 1},
    {id: 1, title: 'a', app: 'ptyxis', pid: 400, workspace: 0,
        monitorIndex: 0},
    {id: 2, title: 'c', app: 'kgx', pid: 600, workspace: 0,
        monitorIndex: 1},
    {id: 4, title: 'd', app: 'kgx', pid: 600, workspace: 0,
        monitorIndex: -1},
];

const tab = (pid, bytes, extra = {}) => ({pid, comm: 'bash', cwd: null,
    fg: null, mem: bytes === null ? null : {bytes, cacheBytes: 0,
        approx: false, source: 'cgroup'}, ...extra});

const apps = [
    {pid: 600, comm: 'kgx', anonBytes: 90 * MiB, tabs: [tab(601, 5 * MiB)]},
    {pid: 400, comm: 'ptyxis', anonBytes: 170 * MiB,
        tabs: [tab(502, 40 * MiB), tab(501, null),
            tab(503, 60 * MiB, {mem: {bytes: 60 * MiB, cacheBytes: null,
                approx: true, source: 'proctree'}})]},
];

const screens = [
    {index: 0, monitors: [{connector: 'eDP-1', displayName: 'Built-in'}]},
    {index: 1, monitors: [{connector: 'HDMI-1', displayName: 'Demo 27'}]},
];

const drm = {
    connectors: [
        {card: 'card0', kernelConn: 'eDP-1', status: 'connected', edid: null},
        {card: 'card1', kernelConn: 'HDMI-A-1', status: 'connected',
            edid: null},
    ],
    cards: {
        card0: {card: 'card0', driver: 'exgpu', slot: null,
            pciId: {vendor: 'abcd', device: '0100'},
            deviceName: 'Example GPU 100'},
        card1: {card: 'card1', driver: 'exother', slot: null, pciId: null},
    },
};

test('windows group by screen, sorted by workspace then title', () => {
    const m = buildModel({windows, apps, screens, drm});
    assert.deepEqual(m.screens.map(s => [s.index, s.windows.map(w => w.id)]),
        [[-1, [4]], [0, [1]], [1, [2, 3]]]);
    assert.deepEqual(m.screens[1].outputs[0].gpu.deviceName,
        'Example GPU 100');
    assert.equal(m.screens[2].outputs[0].match, 'name');
    assert.equal(m.screens[0].outputs.length, 0);
});

test('by monitor, processes and shells keep pid order', () => {
    const m = buildModel({windows, apps, screens, drm, sort: 'monitor'});
    assert.deepEqual(m.apps.map(a => [a.pid, a.app, a.windowCount]),
        [[400, 'ptyxis', 2], [600, 'kgx', 2]]);
    assert.deepEqual(m.apps[0].tabs.map(t => t.pid), [501, 502, 503]);
    assert.deepEqual(m.tabs.map(t => t.pid), [501, 502, 503, 601]);
});

test('by memory, the largest come first and the unknown last', () => {
    const m = buildModel({windows, apps, screens, drm, sort: 'memory'});
    assert.deepEqual(m.tabs.map(t => t.pid), [503, 502, 601, 501]);
    assert.deepEqual(m.apps.map(a => a.pid), [400, 600]);
    assert.ok(m.tabs.every(t => [400, 600].includes(t.appPid)));
});

test('totals add what is known and flag an approximation', () => {
    const m = buildModel({windows, apps, screens, drm});
    assert.deepEqual(m.totals, {tabsBytes: 105 * MiB,
        appsBytes: 260 * MiB, approx: true});
    const exact = buildModel({windows, apps: [apps[0]], screens, drm});
    assert.equal(exact.totals.approx, false);
});

test('a tab is never placed in a window', () => {
    const m = buildModel({windows, apps, screens, drm});
    for (const s of m.screens)
        for (const w of s.windows) assert.ok(!('tabs' in w));
});

test('the screen title counts from 1 and joins mirrored outputs', () => {
    assert.equal(screenTitle({index: 0, outputs: [
        {connector: 'eDP-1', displayName: 'Built-in'}]}),
    'Screen 1 — eDP-1 · Built-in');
    assert.equal(screenTitle({index: 1, outputs: [
        {connector: 'DP-1', displayName: null},
        {connector: 'DP-2', displayName: 'Demo'}]}),
    'Screen 2 — DP-1 + DP-2 · Demo');
    assert.equal(screenTitle({index: 2, outputs: []}), 'Screen 3');
    assert.equal(screenTitle({index: -1, outputs: []}), 'Unknown screen');
});

test('the GPU line names the GPU driving the screen', () => {
    const m = buildModel({windows, apps, screens, drm});
    assert.equal(screenGpuLine(m.screens[1]),
        'Screen driven by: Example GPU 100 (exgpu)');
    assert.equal(screenGpuLine(m.screens[2]),
        'Screen driven by: card1 (exother)');
    assert.equal(screenGpuLine({outputs: [{gpu: null, match: 'ambiguous'}]}),
        'Screen driven by: several cards match');
    assert.equal(screenGpuLine({outputs: []}), 'GPU: unknown');
});

test('window, tab, process and total texts', () => {
    assert.equal(windowLabel(windows[0]), 'b · Workspace 2');
    // GNOME's workspace names replace the number, unnamed ones keep it.
    assert.equal(windowLabel(windows[0], ['Mail', 'Code']), 'b · Code');
    assert.equal(windowLabel(windows[0], ['Mail']), 'b · Workspace 2');
    assert.equal(windowLabel({title: '', app: 'kgx', workspace: null}),
        'Console');
    assert.equal(tabLabel({comm: 'bash', cwd: '/home/u/p',
        fg: {idle: false, comm: 'make'},
        mem: {bytes: 51 * MiB, cacheBytes: 2 * MiB, approx: false}},
    '/home/u'), 'bash · ~/p · running: make · 51 MiB (+2.0 MiB cache)');
    assert.equal(tabLabel({comm: 'zsh', fg: {idle: true}, mem: null}, ''),
        'zsh · idle · memory unknown');
    assert.equal(tabMemoryText({bytes: MiB, cacheBytes: null, approx: true}),
        '≈ 1.0 MiB');
    assert.equal(appLabel({app: 'ptyxis', anonBytes: 170 * MiB,
        windowCount: 2}),
    'Ptyxis process: 170 MiB, shared by its 2 window(s)');
    assert.equal(totalLabel({tabsBytes: 10 * MiB, appsBytes: 20 * MiB,
        approx: false}),
    'Total: 30 MiB (shells 10 MiB + terminal processes 20 MiB)');
    assert.match(totalLabel({tabsBytes: 0, appsBytes: 0, approx: true}),
        /^Total: ≈ /);
});

test('fill takes values literally, in one pass', () => {
    // `$&`, `$'` and a placeholder inside a value stay as they are.
    assert.equal(fill('“{title}” closes', {title: "make $` $& $' {n}"}),
        "“make $` $& $' {n}” closes");
    assert.equal(fill('{a} and {b}', {a: 1}), '1 and {b}');
    assert.equal(windowLabel({title: 'a $& b', app: 'kgx', workspace: 0}),
        'a $& b · Workspace 1');
});

test('windowLabel: the workspace place before its name when given', () => {
    const w = {title: 'b', app: 'ptyxis', workspace: 1};
    const grid = prefixOf({mode: 'grid', fixed: 'columns',
        layout: {rows: 2, columns: 2}, count: 4, showRow: true,
        showColumn: true});
    assert.equal(windowLabel(w, ['Mail', 'Code'], grid), 'b · R1C2 · Code');
    assert.equal(windowLabel(w, [], grid), 'b · R1C2 · Workspace 2');
    // The row switch alone, then the column switch alone.
    assert.equal(windowLabel(w, ['Mail', 'Code'], prefixOf({mode: 'grid',
        fixed: 'columns', layout: {rows: 2, columns: 2}, count: 4,
        showRow: true})), 'b · R1 · Code');
    assert.equal(windowLabel(w, ['Mail', 'Code'], prefixOf({mode: 'grid',
        fixed: 'columns', layout: {rows: 2, columns: 2}, count: 4,
        showColumn: true})), 'b · C2 · Code');
    // Both switches off, or a layout that is not the grid: the name only.
    assert.equal(windowLabel(w, ['Mail', 'Code'], prefixOf({mode: 'grid',
        fixed: 'columns', layout: {rows: 2, columns: 2}, count: 4})),
    'b · Code');
    assert.equal(windowLabel(w, ['Mail', 'Code'], prefixOf({
        mode: 'horizontal', layout: {rows: 1, columns: -1}, count: 4,
        showRow: true, showColumn: true})), 'b · Code');
    // A window on every workspace has neither place nor name.
    assert.equal(windowLabel({title: 'b', app: 'kgx', workspace: null},
        [], grid), 'b');
});
