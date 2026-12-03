import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attachCwds, displayAt, entryTarget, parseOptions,
    parseRestorePayload, placementBox, planLayout, raiseOrder, savedEntry,
    windowRecord}
    from '../../lib/window-layout.js';
import {MAX_OPEN_PER_RESTORE} from '../../lib/terminal-layout.js';

// Four invented screens: A primary, B right of it, C right of B, D under A.
const FOUR = [
    {index: 0, connectors: ['DP-1'], names: ['Demo A'],
        geometry: {x: 0, y: 0, w: 1920, h: 1080},
        workArea: {x: 0, y: 32, w: 1920, h: 1048}},
    {index: 1, connectors: ['DP-2'], names: ['Demo B'],
        geometry: {x: 1920, y: 0, w: 2560, h: 1440},
        workArea: {x: 1920, y: 0, w: 2560, h: 1440}},
    {index: 2, connectors: ['HDMI-1'], names: ['Demo C'],
        geometry: {x: 4480, y: 0, w: 1920, h: 1080},
        workArea: {x: 4480, y: 0, w: 1920, h: 1080}},
    {index: 3, connectors: ['eDP-1'], names: ['Demo D'],
        geometry: {x: 0, y: 1080, w: 1920, h: 1200},
        workArea: {x: 0, y: 1080, w: 1920, h: 1200}},
];

function win(over = {}) {
    return {id: 7, wmClass: 'Demo-editor', title: 'Notes', workspace: 1,
        allWorkspaces: false, sticky: false, monitorIndex: 2,
        rect: {x: 4580, y: 50, w: 800, h: 600}, maximized: 0,
        fullscreen: false, stacking: 3, app: null, ...over};
}

test('a record carries its screen and its rectangle on that screen', () => {
    const r = windowRecord(win(), FOUR);
    assert.deepEqual(r, {id: '7', wm_class: 'Demo-editor', title: 'Notes',
        x: 4580, y: 50, w: 800, h: 600, workspace: 1, monitor: 2,
        maximized: 0, stacking: 3, fullscreen: false, sticky: false,
        all_workspaces: false,
        screen: {connector: 'HDMI-1', index: 2, name: 'Demo C', w: 1920,
            h: 1080},
        rect: {x: 100, y: 50, w: 800, h: 600}, restore_rect: null,
        focused: false, terminal: null});
    // One record per screen: each relative to its own origin.
    const four = [0, 1, 2, 3].map(i => windowRecord(win({monitorIndex: i,
        rect: {x: FOUR[i].geometry.x + 10, y: FOUR[i].geometry.y + 20,
            w: 300, h: 200}}), FOUR));
    assert.deepEqual(four.map(r => [r.screen.connector, r.rect.x, r.rect.y]),
        [['DP-1', 10, 20], ['DP-2', 10, 20], ['HDMI-1', 10, 20],
            ['eDP-1', 10, 20]]);
    assert.equal(windowRecord(win({app: 'ptyxis'}), FOUR).terminal, 'ptyxis');
    assert.equal(windowRecord(win({app: 'xterm'}), FOUR).terminal, null);
});

test('the shells of a terminal process are spread over its windows', () => {
    const records = [windowRecord(win({app: 'ptyxis', title: 'build: ~/src'})),
        windowRecord(win({app: 'ptyxis', title: 'logs'})),
        windowRecord(win())];
    attachCwds(records, [400, 400, 400], [{pid: 400, tabs: [
        {cwd: '/home/u/var'}, {cwd: '/home/u/src'}]}], '/home/u');
    assert.deepEqual(records.map(r => r.cwds),
        [['/home/u/src'], ['/home/u/var'], []]);
});

test('a saved record reads as modern or legacy', () => {
    const modern = savedEntry(windowRecord(win({sticky: true,
        allWorkspaces: true, maximized: 3, fullscreen: true}), FOUR));
    assert.equal(modern.legacy, false);
    assert.deepEqual(modern.monitor, {connector: 'HDMI-1', index: 2,
        name: 'Demo C', w: 1920, h: 1080});
    assert.deepEqual(modern.rect, {x: 100, y: 50, w: 800, h: 600});
    assert.equal(modern.workspace, null);
    assert.equal(modern.sticky, true);
    assert.equal(modern.maximized, 3);
    assert.equal(modern.fullscreen, true);
    const legacy = savedEntry({id: '1', wm_class: 'Demo-editor',
        title: 'Notes', x: 4580, y: 50, w: 800, h: 600, workspace: 2,
        monitor: 2, maximized: 0, stacking: 1});
    assert.equal(legacy.legacy, true);
    assert.equal(legacy.monitor, null);
    assert.deepEqual(legacy.rect, {x: 4580, y: 50, w: 800, h: 600});
    assert.equal(legacy.workspace, 2);
    assert.equal(legacy.sticky, null);
    assert.equal(savedEntry({x: 0, y: 0, w: 0, h: 10}), null);
    assert.equal(savedEntry(null), null);
});

test('rearranged screens: each window finds its screen by connector', () => {
    const saved = [0, 1, 2, 3].map(i => windowRecord(win({id: i,
        title: `w${i}`, monitorIndex: i,
        rect: {x: FOUR[i].geometry.x + 10, y: FOUR[i].geometry.y + 40,
            w: 400, h: 300}}), FOUR));
    // The same screens, re-plugged: indexes and origins all changed.
    const moved = [
        {...FOUR[2], index: 0, geometry: {x: 0, y: 0, w: 1920, h: 1080},
            workArea: {x: 0, y: 0, w: 1920, h: 1080}},
        {...FOUR[3], index: 1, geometry: {x: 1920, y: 0, w: 1920, h: 1200},
            workArea: {x: 1920, y: 0, w: 1920, h: 1200}},
        {...FOUR[0], index: 2, geometry: {x: 3840, y: 0, w: 1920, h: 1080},
            workArea: {x: 3840, y: 0, w: 1920, h: 1080}},
        {...FOUR[1], index: 3, geometry: {x: 5760, y: 0, w: 2560, h: 1440},
            workArea: {x: 5760, y: 0, w: 2560, h: 1440}},
    ];
    const live = [0, 1, 2, 3].map(i => ({id: 100 + i,
        wm_class: 'Demo-editor', title: `w${i}`, app: null,
        rect: {x: 0, y: 0, w: 10, h: 10}}));
    const plan = planLayout({windows: saved, live, displays: moved,
        primary: 0});
    assert.deepEqual(plan.moves.map(m => [m.id, m.target.monitorIndex,
        m.target.rect.x, m.target.rect.y]), [
        [100, 2, 3850, 40], [101, 3, 5770, 40], [102, 0, 10, 40],
        [103, 1, 1930, 40]]);
    assert.equal(plan.displaced, 0);
});

test('a screen of another size scales; a missing screen sends to primary',
    () => {
        const saved = [windowRecord(win({id: 1, title: 'half',
            monitorIndex: 1, rect: {x: 1920, y: 0, w: 1280, h: 1440}}), FOUR),
        windowRecord(win({id: 2, title: 'gone', monitorIndex: 2,
            rect: {x: 4480, y: 0, w: 960, h: 540}}), FOUR)];
        const now = [FOUR[0], {...FOUR[1],
            geometry: {x: 1920, y: 0, w: 1920, h: 1080},
            workArea: {x: 1920, y: 0, w: 1920, h: 1080}}];
        const live = [{id: 1, wm_class: 'Demo-editor', title: 'half'},
            {id: 2, wm_class: 'Demo-editor', title: 'gone'}];
        const plan = planLayout({windows: saved, live, displays: now,
            primary: 0});
        assert.deepEqual(plan.moves[0].target.rect,
            {x: 1920, y: 0, w: 960, h: 1080});
        assert.equal(plan.moves[1].target.monitorIndex, 0);
        assert.equal(plan.moves[1].target.displaced, true);
        assert.equal(plan.displaced, 1);
    });

test('the workspaces option keeps or leaves the workspaces', () => {
    const saved = [windowRecord(win({workspace: 3}), FOUR),
        {wm_class: 'Demo-old', title: 'x', x: 0, y: 0, w: 5, h: 5,
            workspace: 2}];
    const live = [{id: 1, wm_class: 'Demo-editor', title: 'Notes'},
        {id: 2, wm_class: 'Demo-old', title: 'x'}];
    const on = planLayout({windows: saved, live, displays: FOUR});
    assert.deepEqual(on.moves.map(m => [m.target.workspace,
        m.target.sticky]), [[3, false], [2, null]]);
    const off = planLayout({windows: saved, live, displays: FOUR,
        workspaces: false});
    assert.deepEqual(off.moves.map(m => [m.target.workspace,
        m.target.sticky]), [[null, null], [null, null]]);
    assert.equal(entryTarget(savedEntry(saved[1]), FOUR, 0).monitorIndex,
        null);
});

test('a legacy record keeps its absolute rectangle and its matching', () => {
    const old = [{id: '9', wm_class: 'Demo-editor', title: 'Notes',
        x: 4580, y: 50, w: 800, h: 600, workspace: 1, monitor: 2,
        maximized: 3, stacking: 1}];
    const live = [{id: 1, wm_class: 'Demo-editor', title: 'Other'},
        {id: 2, wm_class: 'Demo-editor', title: 'Notes - draft'},
        {id: 3, wm_class: 'Demo-browser', title: 'Notes'}];
    const plan = planLayout({windows: old, live, displays: FOUR});
    assert.deepEqual(plan.moves.map(m => m.id), [2]);
    assert.deepEqual(plan.moves[0].target, {monitorIndex: null,
        rect: {x: 4580, y: 50, w: 800, h: 600}, workspace: 1, sticky: null,
        maximized: 3, fullscreen: false, displaced: false,
        restoreRect: null});
    assert.deepEqual(plan.opens, []);
});

test('the terminals option pairs open terminals and reopens the others',
    () => {
        const saved = [
            windowRecord(win({id: 1, app: 'ptyxis', wmClass: 'org.gnome.Ptyxis',
                title: 'build: ~/src', monitorIndex: 0,
                rect: {x: 0, y: 32, w: 960, h: 1048}}), FOUR),
            windowRecord(win({id: 2, app: 'ptyxis', wmClass: 'org.gnome.Ptyxis',
                title: 'closed one', monitorIndex: 3,
                rect: {x: 0, y: 1080, w: 960, h: 600}}), FOUR),
            windowRecord(win({id: 3}), FOUR),
        ];
        saved[0].cwds = ['/home/u/src'];
        saved[1].cwds = ['/home/u/docs'];
        const live = [
            {id: 11, wm_class: 'org.gnome.Ptyxis', title: 'build: ~/src',
                app: 'ptyxis', rect: {x: 5, y: 5, w: 10, h: 10}},
            {id: 12, wm_class: 'org.gnome.Ptyxis', title: 'unrelated',
                app: 'ptyxis', rect: {x: 5, y: 5, w: 10, h: 10},
                cwds: ['/srv/elsewhere']},
            {id: 13, wm_class: 'Demo-editor', title: 'Notes', app: null},
        ];
        const plan = planLayout({windows: saved, live, displays: FOUR,
            home: '/home/u', terminals: true});
        assert.deepEqual(plan.moves.map(m => m.id), [11, 13]);
        assert.equal(plan.opens.length, 1);
        assert.deepEqual(plan.opens[0].entry.cwds, ['/home/u/docs']);
        assert.equal(plan.opens[0].entry.app, 'ptyxis');
        assert.equal(plan.opens[0].target.monitorIndex, 3);
        // Without the option the closed terminal takes the open one.
        const off = planLayout({windows: saved, live, displays: FOUR});
        assert.deepEqual(off.moves.map(m => m.id), [11, 12, 13]);
        assert.deepEqual(off.opens, []);
    });

test('an open terminal whose title changed is placed by its folders',
    () => {
        const rec = (id, monitorIndex, cwds) => ({...windowRecord(win({id,
            app: 'ptyxis', wmClass: 'org.gnome.Ptyxis', title: `t${id}`,
            monitorIndex, rect: {x: 0, y: 1080, w: 960, h: 600}}), FOUR),
        cwds});
        const saved = [rec(1, 0, ['/srv/a']), rec(2, 3, ['/srv/b'])];
        const term = (id, cwds, x) => ({id, wm_class: 'org.gnome.Ptyxis',
            title: 'vim notes.txt', app: 'ptyxis',
            rect: {x, y: 1080, w: 960, h: 600}, cwds});
        // Folders known: each window goes to the record of its folder,
        // nearest or not; a window of another folder stays.
        let plan = planLayout({windows: saved, displays: FOUR,
            terminals: true, live: [term(21, ['/srv/b'], 0),
                term(22, ['/srv/c'], 0)]});
        assert.deepEqual(plan.moves.map(m => [m.id, m.entry.cwds[0]]),
            [[21, '/srv/b']]);
        assert.deepEqual(plan.opens.map(o => o.entry.cwds), [['/srv/a']]);
        // Folders unknown (probe failed): the nearest record takes it.
        plan = planLayout({windows: saved, displays: FOUR,
            terminals: true, live: [term(23, [], 0)]});
        assert.deepEqual(plan.moves.map(m => [m.id, m.entry.cwds[0]]),
            [[23, '/srv/b']]);
        assert.deepEqual(plan.opens.map(o => o.entry.cwds), [['/srv/a']]);
    });

test('a restore reopens MAX_OPEN_PER_RESTORE terminals at most', () => {
    const saved = Array.from({length: MAX_OPEN_PER_RESTORE + 2}, (_v, i) =>
        ({...windowRecord(win({id: i, app: 'kgx', title: `t${i}`}), FOUR),
            cwds: [`/srv/t${i}`]}));
    const plan = planLayout({windows: saved, live: [], displays: FOUR,
        terminals: true});
    assert.equal(plan.opens.length, MAX_OPEN_PER_RESTORE);
    assert.equal(plan.skipped, 2);
});

test('displayAt finds the screen that holds a rectangle', () => {
    assert.equal(displayAt({x: 4600, y: 10, w: 100, h: 100}, FOUR).index, 2);
    assert.equal(displayAt({x: 10, y: 1500, w: 100, h: 100}, FOUR).index, 3);
    assert.equal(displayAt({x: -900, y: 0, w: 100, h: 100}, FOUR), null);
});

test('the options and the payload read with their defaults', () => {
    assert.deepEqual(parseOptions(''), {workspaces: true, terminals: false});
    assert.deepEqual(parseOptions('[1]'),
        {workspaces: true, terminals: false});
    assert.deepEqual(parseOptions('{"workspaces": false, "terminals": true}'),
        {workspaces: false, terminals: true});
    assert.deepEqual(parseOptions('{"terminals": "yes"}'),
        {workspaces: true, terminals: false});
    assert.equal(parseRestorePayload('[]'), null);
    assert.equal(parseRestorePayload('{"windows": {}}'), null);
    assert.deepEqual(parseRestorePayload(
        '{"windows": [], "workspaces": false}'),
    {windows: [], workspaces: false, terminals: false});
});

test('a window maximized both ways carries the frame it takes back', () => {
    const restoreRect = {x: 4600, y: 100, w: 640, h: 480};
    const r = windowRecord(win({maximized: 3, focused: true, restoreRect,
        rect: {x: 4480, y: 0, w: 1920, h: 1080}}), FOUR);
    assert.deepEqual(r.restore_rect, {x: 120, y: 100, w: 640, h: 480});
    assert.equal(r.focused, true);
    // Maximized one way, or not at all, the frame is the window's own.
    for (const maximized of [0, 2])
        assert.equal(windowRecord(win({maximized, restoreRect}), FOUR)
            .restore_rect, null, String(maximized));
    assert.equal(windowRecord(win({maximized: 3, restoreRect: {x: 0, y: 0,
        w: 0, h: 5}}), FOUR).restore_rect, null);
    // Read back on a screen of half the size: scaled as the frame is.
    const e = savedEntry(r);
    assert.deepEqual(e.restoreRect, {x: 120, y: 100, w: 640, h: 480});
    assert.equal(e.focused, true);
    const half = [{...FOUR[2], index: 0,
        geometry: {x: 0, y: 0, w: 960, h: 540},
        workArea: {x: 0, y: 0, w: 960, h: 540}}];
    const t = entryTarget(e, half, 0);
    assert.deepEqual(t.restoreRect, {x: 60, y: 50, w: 320, h: 240});
    assert.deepEqual(placementBox(t), t.restoreRect);
});

test('the box of a placement follows the maximized state', () => {
    const rect = {x: 1, y: 2, w: 3, h: 4};
    const restoreRect = {x: 5, y: 6, w: 7, h: 8};
    assert.deepEqual(placementBox({rect, maximized: 0, restoreRect: null}),
        rect);
    // Maximized one way: the other way keeps the saved frame.
    assert.deepEqual(placementBox({rect, maximized: 2, restoreRect}), rect);
    assert.deepEqual(placementBox({rect, maximized: 3, restoreRect}),
        restoreRect);
    // No known frame: the window keeps its own.
    assert.equal(placementBox({rect, maximized: 3, restoreRect: null}),
        null);
    // A legacy record never has one, nor a modern one maximized one way.
    assert.equal(savedEntry({x: 0, y: 0, w: 5, h: 5, maximized: 3,
        restore_rect: {x: 0, y: 0, w: 5, h: 5}}).restoreRect, null);
    const oneWay = windowRecord(win({maximized: 1}), FOUR);
    oneWay.restore_rect = {x: 0, y: 0, w: 5, h: 5};
    assert.equal(savedEntry(oneWay).restoreRect, null);
});

test('windows are raised bottom first, the focused one last', () => {
    const p = (id, stacking, focused = false) => ({win: id,
        entry: {stacking, focused}});
    assert.deepEqual(raiseOrder([p('a', 2), p('b', 0, true), p('c', 1),
        p('d', 1)]).map(x => x.win), ['c', 'd', 'a', 'b']);
    assert.deepEqual(raiseOrder([]), []);
});
