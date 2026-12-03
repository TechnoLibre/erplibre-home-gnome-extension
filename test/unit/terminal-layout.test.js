// lib/terminal-layout.js: stored form, geometry, folders, matching and
// the restore plan.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {absoluteRect, captureLayout, clampRect, cwdTitleScore,
    defaultLayoutName, deleteFromStore, distributeCwds, findLayout,
    LAYOUT_VERSION, matchWindows, MAX_LAYOUTS, MAX_LAYOUT_WINDOWS,
    MAX_NAME_LENGTH, MAX_OPEN_PER_RESTORE, normalizeLayoutName,
    openCommands, parseLayouts, planRestore, relativeRect, removeLayout,
    resolveMonitor, restoreSteps, restoreSummary, scaleRect,
    serializeLayouts, targetFor, upsertLayout, validEntry, workspacePlan}
    from '../../lib/terminal-layout.js';

const HOME = '/home/u';

// Two side by side screens; the second one has a top bar of 32 px.
const DISPLAYS = [
    {index: 0, connectors: ['eDP-1'], names: ['Built-in display'],
        geometry: {x: 0, y: 0, w: 1920, h: 1080},
        workArea: {x: 0, y: 32, w: 1920, h: 1048}},
    {index: 1, connectors: ['DP-3'], names: ['Example 27'],
        geometry: {x: 1920, y: 0, w: 2560, h: 1440},
        workArea: {x: 1920, y: 0, w: 2560, h: 1440}},
];

function entry(over = {}) {
    return {app: 'ptyxis', title: 'proj', workspace: 0, sticky: false,
        monitor: {connector: 'DP-3', index: 1, name: 'Example 27', w: null,
            h: null},
        rect: {x: 100, y: 50, w: 800, h: 600}, maximized: 0,
        fullscreen: false, cwds: ['/home/u/proj'], ...over};
}

function layout(name = 'work', windows = [entry()]) {
    return {name, savedAt: '2026-01-01T00:00:00.000Z', screens: 2, windows};
}

// ------------------------------------------------------------ names

test('a layout name is trimmed, cleaned and bounded', () => {
    assert.equal(normalizeLayoutName('  two\tscreens \n'), 'two screens');
    assert.equal(normalizeLayoutName('a\u0000b'), 'a b');
    assert.equal(normalizeLayoutName('   '), '');
    assert.equal(normalizeLayoutName(42), '');
    assert.equal([...normalizeLayoutName('x'.repeat(200))].length,
        MAX_NAME_LENGTH);
});

test('the proposed name counts the screens and avoids a taken one', () => {
    assert.equal(defaultLayoutName(1, []), '1 screen');
    assert.equal(defaultLayoutName(3, []), '3 screens');
    assert.equal(defaultLayoutName(0, []), '1 screen');
    assert.equal(defaultLayoutName(2, ['2 screens', '2 screens (2)']),
        '2 screens (3)');
});

// ------------------------------------------------------- stored form

test('serialise then parse gives the layouts back', () => {
    const text = serializeLayouts([layout('a'), layout('b')]);
    assert.equal(JSON.parse(text).version, LAYOUT_VERSION);
    const back = parseLayouts(text);
    assert.equal(back.newer, false);
    assert.equal(back.broken, false);
    assert.deepEqual(back.layouts, [layout('a'), layout('b')]);
});

test('an empty store is no layout, and not broken', () => {
    assert.deepEqual(parseLayouts(''), {layouts: [], newer: false,
        broken: false});
});

test('malformed JSON or another shape reads as broken, never throws', () => {
    for (const text of ['{', 'null', '[]', '"x"', '{"version": 1}',
        '{"layouts": []}', '{"version": "1", "layouts": []}'])
        assert.deepEqual(parseLayouts(text), {layouts: [], newer: false,
            broken: true}, text);
});

test('a store written by a newer version is flagged and not read', () => {
    const text = JSON.stringify({version: LAYOUT_VERSION + 1,
        layouts: [layout()]});
    assert.deepEqual(parseLayouts(text), {layouts: [], newer: true,
        broken: false});
    assert.equal(deleteFromStore(text, 'work'), null);
});

test('invalid entries are dropped, a layout left empty with them', () => {
    const bad = [
        null, 'x', {...entry(), app: 'xterm'},
        {...entry(), rect: {x: 0, y: 0, w: 0, h: 10}},
        {...entry(), rect: {x: 0.5, y: 0, w: 10, h: 10}},
        {...entry(), rect: {x: 1e9, y: 0, w: 10, h: 10}},
        {...entry(), workspace: -1},
        {...entry(), workspace: 'two'},
    ];
    for (const e of bad) assert.equal(validEntry(e), null, JSON.stringify(e));
    const text = JSON.stringify({version: 1, layouts: [
        layout('keeps', [entry(), ...bad]),
        layout('empty', bad),
        {name: '', windows: [entry()]},
        {name: 'no windows'},
    ]});
    const {layouts} = parseLayouts(text);
    assert.deepEqual(layouts.map(l => [l.name, l.windows.length]),
        [['keeps', 1]]);
});

test('an entry keeps sane fields and repairs the optional ones', () => {
    const e = validEntry({...entry(), maximized: 9, fullscreen: 'yes',
        title: 't'.repeat(1000), monitor: {connector: '', index: -2,
            name: 5},
        cwds: ['/ok', 'relative', 7, '/also\0bad']});
    assert.equal(e.maximized, 0);
    assert.equal(e.fullscreen, false);
    assert.equal(e.title.length, 256);
    assert.deepEqual(e.monitor, {connector: null, index: null, name: null,
        w: null, h: null});
    assert.deepEqual(e.cwds, ['/ok']);
    assert.equal(e.sticky, false);
    assert.equal(validEntry({...entry(), workspace: null}).workspace, null);
    assert.equal(validEntry({...entry(), sticky: true}).sticky, true);
    // A monitor size needs both sides.
    assert.deepEqual(validEntry({...entry(), monitor: {connector: 'DP-3',
        w: 1920, h: 0}}).monitor, {connector: 'DP-3', index: null,
        name: null, w: null, h: null});
});

test('parsing keeps the first layout of a name and MAX_LAYOUTS at most',
    () => {
        const many = Array.from({length: MAX_LAYOUTS + 5},
            (_v, i) => layout(`l${i}`));
        many.splice(1, 0, {...layout('l0'), screens: 9});
        const {layouts} = parseLayouts(serializeLayouts(many));
        assert.equal(layouts.length, MAX_LAYOUTS);
        assert.equal(layouts[0].screens, 2);
    });

test('upsert replaces in place, appends, and refuses past the bound', () => {
    const a = layout('a');
    const b = layout('b');
    const res = upsertLayout([a, b], {...layout('a'), screens: 1});
    assert.equal(res.replaced, true);
    assert.deepEqual(res.layouts.map(l => [l.name, l.screens]),
        [['a', 1], ['b', 2]]);
    const added = upsertLayout([a], b);
    assert.equal(added.replaced, false);
    assert.deepEqual(added.layouts.map(l => l.name), ['a', 'b']);
    const full = Array.from({length: MAX_LAYOUTS}, (_v, i) => layout(`${i}`));
    assert.equal(upsertLayout(full, layout('new')), null);
    assert.ok(upsertLayout(full, layout('3')).replaced);
});

test('find, remove and deleteFromStore', () => {
    const list = [layout('a'), layout('b')];
    assert.equal(findLayout(list, 'b').name, 'b');
    assert.equal(findLayout(list, 'c'), null);
    assert.deepEqual(removeLayout(list, 'a').map(l => l.name), ['b']);
    const res = deleteFromStore(serializeLayouts(list), 'a');
    assert.equal(res.removed, true);
    assert.deepEqual(parseLayouts(res.text).layouts.map(l => l.name), ['b']);
    assert.equal(deleteFromStore(serializeLayouts(list), 'zz').removed,
        false);
    assert.equal(deleteFromStore('{', 'a').removed, false);
});

// ---------------------------------------------------------- geometry

test('relative and absolute rectangles are inverse', () => {
    const abs = {x: 2020, y: 50, w: 800, h: 600};
    const rel = relativeRect(abs, DISPLAYS[1].geometry);
    assert.deepEqual(rel, {x: 100, y: 50, w: 800, h: 600});
    assert.deepEqual(absoluteRect(rel, DISPLAYS[1].geometry), abs);
    assert.deepEqual(relativeRect(abs, null), abs);
});

test('clampRect pushes a window in and shrinks one too large', () => {
    const area = {x: 0, y: 32, w: 1920, h: 1048};
    assert.deepEqual(clampRect({x: 1800, y: 0, w: 400, h: 300}, area),
        {x: 1520, y: 32, w: 400, h: 300});
    assert.deepEqual(clampRect({x: -50, y: 2000, w: 3000, h: 2000}, area),
        {x: 0, y: 32, w: 1920, h: 1048});
    assert.deepEqual(clampRect({x: 5, y: 5, w: 5, h: 5}, null),
        {x: 5, y: 5, w: 5, h: 5});
});

test('the monitor is found by connector, wherever it now sits', () => {
    const moved = [{...DISPLAYS[1], index: 0,
        geometry: {x: 0, y: 0, w: 2560, h: 1440}, workArea: null},
    {...DISPLAYS[0], index: 1,
        geometry: {x: 2560, y: 0, w: 1920, h: 1080}, workArea: null}];
    const r = resolveMonitor(entry().monitor, moved, 1);
    assert.equal(r.display.index, 0);
    assert.equal(r.how, 'connector');
    assert.equal(r.displaced, false);
    const t = targetFor(entry(), moved, 1);
    assert.deepEqual(t.rect, {x: 100, y: 50, w: 800, h: 600});
});

test('an absent connector falls back to a unique name, else primary', () => {
    const renamed = [DISPLAYS[0], {...DISPLAYS[1], connectors: ['HDMI-1']}];
    assert.equal(resolveMonitor(entry().monitor, renamed, 0).how, 'name');
    const gone = [DISPLAYS[0]];
    const r = resolveMonitor(entry().monitor, gone, 0);
    assert.equal(r.how, 'primary');
    assert.equal(r.displaced, true);
    assert.equal(r.display.index, 0);
    // A saved connector absent: the index hint alone does not decide.
    const sameIndex = [DISPLAYS[0], {...DISPLAYS[1], connectors: ['DP-9'],
        names: ['Other']}];
    assert.equal(resolveMonitor(entry().monitor, sameIndex, 0).how,
        'primary');
    // Two monitors of one name: no guess.
    const twins = [{...DISPLAYS[0], names: ['Example 27']},
        {...DISPLAYS[1], connectors: ['DP-9']}];
    assert.equal(resolveMonitor(entry().monitor, twins, 0).how, 'primary');
});

test('without a saved connector the index hint applies', () => {
    const m = {connector: null, index: 1, name: null};
    assert.equal(resolveMonitor(m, DISPLAYS, 0).how, 'index');
    assert.equal(resolveMonitor(m, DISPLAYS, 0).display.index, 1);
    assert.equal(resolveMonitor({connector: null, index: 5, name: null},
        DISPLAYS, 1).display.index, 1);
    assert.equal(resolveMonitor(m, [], 0).display, null);
});

test('a window whose screen is gone lands clamped on the primary', () => {
    const big = entry({rect: {x: 2000, y: 900, w: 2400, h: 1200}});
    const t = targetFor(big, [DISPLAYS[0]], 0);
    assert.equal(t.monitorIndex, 0);
    assert.equal(t.displaced, true);
    assert.deepEqual(t.rect, {x: 0, y: 32, w: 1920, h: 1048});
});

test('a window saved on a screen of another size is scaled to it', () => {
    // Two halves of a 2560x1440 screen, restored on 1920x1080: halves.
    const halves = [0, 1280].map(x => entry({rect: {x, y: 0, w: 1280,
        h: 1440}, monitor: {connector: 'eDP-1', index: 0, name: null,
        w: 2560, h: 1440}}));
    const screen = [{...DISPLAYS[0], workArea: null}];
    assert.deepEqual(halves.map(e => targetFor(e, screen, 0).rect), [
        {x: 0, y: 0, w: 960, h: 1080}, {x: 960, y: 0, w: 960, h: 1080}]);
    assert.deepEqual(scaleRect({x: 1, y: 2, w: 3, h: 4}, {w: 10, h: 10},
        {w: 10, h: 10}), {x: 1, y: 2, w: 3, h: 4});
    assert.deepEqual(scaleRect({x: 1, y: 2, w: 3, h: 4}, {w: null, h: null},
        {w: 20, h: 20}), {x: 1, y: 2, w: 3, h: 4});
});

test('workspacePlan never leaves an empty workspace under a window', () => {
    assert.deepEqual(workspacePlan(1, 4, false), {index: 1, add: 0});
    assert.deepEqual(workspacePlan(6, 4, false), {index: 3, add: 0});
    // Dynamic: the empty last workspace first, else one more.
    assert.deepEqual(workspacePlan(6, 4, true, true), {index: 3, add: 0});
    assert.deepEqual(workspacePlan(6, 4, true, false), {index: 4, add: 1});
    assert.deepEqual(workspacePlan(99, 16, true, false), {index: 15, add: 0});
    assert.deepEqual(workspacePlan(null, 4, true), {index: null, add: 0});
    assert.deepEqual(workspacePlan(0, 0, false), {index: 0, add: 0});
});

// ----------------------------------------------------------- folders

test('cwdTitleScore: whole path, ~ form, last component, none', () => {
    assert.ok(cwdTitleScore('u@host: /srv/app', '/srv/app', HOME) >= 3);
    const tilde = cwdTitleScore('u@host: ~/proj', '/home/u/proj', HOME);
    assert.ok(tilde >= 2 && tilde < 3);
    const base = cwdTitleScore('vim notes · proj', '/home/u/proj', HOME);
    assert.ok(base >= 1 && base < 2);
    assert.equal(cwdTitleScore('~/proj2', '/home/u/proj', HOME), 0);
    assert.equal(cwdTitleScore('/home/u/proj/sub', '/home/u/proj', HOME),
        0);
    assert.ok(cwdTitleScore('u@host: ~', HOME, HOME) >= 2);
    assert.equal(cwdTitleScore('', '/a', HOME), 0);
    // The longer path wins a tie of kind.
    assert.ok(cwdTitleScore('/a/bb /a', '/a/bb', HOME)
        > cwdTitleScore('/a/bb /a', '/a', HOME));
});

test('distributeCwds gives each window its title folder, then spreads',
    () => {
        const titles = ['u@h: ~/b', 'top', 'u@h: ~/a'];
        const cwds = ['/home/u/a', '/home/u/b', '/home/u/c', '/home/u/d',
            '/home/u/e'];
        const out = distributeCwds(titles, cwds, HOME);
        assert.deepEqual(out, [
            {cwds: ['/home/u/b', '/home/u/d'], titleMatched: true},
            {cwds: ['/home/u/c', '/home/u/e'], titleMatched: false},
            {cwds: ['/home/u/a'], titleMatched: true},
        ]);
        // Every folder lands once.
        assert.deepEqual(out.flatMap(o => o.cwds).sort(), cwds);
    });

test('distributeCwds: one title, one folder; no window, nothing', () => {
    const out = distributeCwds(['~/a ~/b'], ['/home/u/a', '/home/u/b'],
        HOME);
    assert.equal(out[0].cwds.length, 2);
    assert.deepEqual(distributeCwds([], ['/x'], HOME), []);
    assert.deepEqual(distributeCwds(['t'], [], HOME),
        [{cwds: [], titleMatched: false}]);
});

// ----------------------------------------------------------- capture

test('captureLayout records screens by connector and relative rects', () => {
    const windows = [
        {record: {id: 1, app: 'ptyxis', pid: 10, title: 'u@h: ~/b',
            workspace: 1, sticky: false, monitorIndex: 1},
        rect: {x: 2020, y: 50, w: 800, h: 600}, maximized: 3,
        fullscreen: false},
        {record: {id: 2, app: 'ptyxis', pid: 10, title: 'other',
            workspace: null, sticky: true, monitorIndex: 0},
        rect: {x: 10, y: 40, w: 640, h: 480}, maximized: 0,
        fullscreen: true},
        {record: {id: 3, app: null, pid: 11, title: 'x', workspace: 0,
            monitorIndex: 0}, rect: {x: 0, y: 0, w: 10, h: 10}},
        {record: {id: 4, app: 'kgx', pid: 12, title: 'k', workspace: 0,
            monitorIndex: 7}, rect: {x: 5, y: 6, w: 70, h: 80}},
        {record: {id: 5, app: 'kgx', pid: 12, title: 'no rect',
            workspace: 0, monitorIndex: 0}, rect: null},
    ];
    const apps = [{pid: 10, tabs: [{cwd: '/home/u/a'}, {cwd: '/home/u/b'},
        {cwd: null}]}];
    const l = captureLayout({name: ' mine ', savedAt: 'T', windows, apps,
        displays: DISPLAYS, home: HOME});
    assert.equal(l.name, 'mine');
    assert.equal(l.screens, 2);
    assert.deepEqual(l.windows, [
        {app: 'ptyxis', title: 'u@h: ~/b', workspace: 1, sticky: false,
            monitor: {connector: 'DP-3', index: 1, name: 'Example 27',
                w: 2560, h: 1440},
            rect: {x: 100, y: 50, w: 800, h: 600}, maximized: 3,
            fullscreen: false, cwds: ['/home/u/b']},
        {app: 'ptyxis', title: 'other', workspace: null, sticky: true,
            monitor: {connector: 'eDP-1', index: 0,
                name: 'Built-in display', w: 1920, h: 1080},
            rect: {x: 10, y: 40, w: 640, h: 480}, maximized: 0,
            fullscreen: true, cwds: ['/home/u/a']},
        {app: 'kgx', title: 'k', workspace: 0, sticky: false,
            monitor: {connector: null, index: 7, name: null, w: null,
                h: null},
            rect: {x: 5, y: 6, w: 70, h: 80}, maximized: 0,
            fullscreen: false, cwds: []},
    ]);
    // What was captured survives the store.
    assert.deepEqual(parseLayouts(serializeLayouts([l])).layouts, [l]);
});

test('captureLayout keeps MAX_LAYOUT_WINDOWS windows', () => {
    const windows = Array.from({length: MAX_LAYOUT_WINDOWS + 3}, (_v, i) =>
        ({record: {id: i, app: 'ptyxis', pid: 1, title: '', workspace: 0,
            monitorIndex: 0}, rect: {x: 0, y: 0, w: 10, h: 10}}));
    assert.equal(captureLayout({name: 'n', windows, displays: DISPLAYS})
        .windows.length, MAX_LAYOUT_WINDOWS);
});

// ----------------------------------------------------------- restore

test('matchWindows prefers a title match, then the nearest window', () => {
    const entries = [
        {...entry({title: 'alpha', cwds: []}),
            target: {rect: {x: 0, y: 0, w: 100, h: 100}}},
        {...entry({title: 'beta', cwds: ['/home/u/b']}),
            target: {rect: {x: 1000, y: 0, w: 100, h: 100}}},
        {...entry({title: 'gamma', cwds: []}),
            target: {rect: {x: 500, y: 500, w: 100, h: 100}}},
    ];
    const live = [
        {id: 7, app: 'ptyxis', title: 'zzz',
            rect: {x: 510, y: 500, w: 100, h: 100}},
        {id: 8, app: 'ptyxis', title: 'u@h: ~/b',
            rect: {x: 0, y: 0, w: 100, h: 100}},
        {id: 9, app: 'ptyxis', title: 'alpha',
            rect: {x: 3000, y: 3000, w: 50, h: 50}},
        {id: 10, app: 'kgx', title: 'gamma',
            rect: {x: 500, y: 500, w: 100, h: 100}},
    ];
    const {pairs, unmatched} = matchWindows(entries, live, HOME);
    assert.deepEqual(pairs, [{entry: 0, id: 9}, {entry: 1, id: 8},
        {entry: 2, id: 7}]);
    assert.deepEqual(unmatched, []);
});

test('matchWindows leaves entries without a window of their app', () => {
    const entries = [{...entry({app: 'kgx'}),
        target: {rect: {x: 0, y: 0, w: 1, h: 1}}}];
    const r = matchWindows(entries, [{id: 1, app: 'ptyxis', title: '',
        rect: {x: 0, y: 0, w: 1, h: 1}}], HOME);
    assert.deepEqual(r, {pairs: [], unmatched: [0]});
});

test('matchWindows does not move an unrelated window over saved folders',
    () => {
        const entries = [
            {...entry({title: 'app', cwds: ['/srv/app-a']}),
                target: {rect: {x: 0, y: 0, w: 100, h: 100}}},
            {...entry({title: 'bare', cwds: []}),
                target: {rect: {x: 0, y: 0, w: 100, h: 100}}},
        ];
        const live = [{id: 3, app: 'ptyxis', title: 'u@h: ~/notes',
            rect: {x: 0, y: 0, w: 100, h: 100}}];
        assert.deepEqual(matchWindows(entries, live, HOME),
            {pairs: [{entry: 1, id: 3}], unmatched: [0]});
    });

test('restoreSteps orders moves and opens by saved workspace', () => {
    const at = (workspace, tag) => ({entry: {title: tag},
        target: {workspace}});
    const steps = restoreSteps({
        moves: [{id: 1, ...at(2, 'm2')}, {id: 2, ...at(0, 'm0')}],
        opens: [at(1, 'o1'), at(null, 'oAll'), at(0, 'o0')]});
    assert.deepEqual(steps.map(s => [s.kind, s.entry.title]), [
        ['move', 'm0'], ['open', 'o0'], ['open', 'o1'], ['move', 'm2'],
        ['open', 'oAll']]);
});

test('planRestore moves, opens within the bound, counts the displaced',
    () => {
        const windows = Array.from({length: MAX_OPEN_PER_RESTORE + 3},
            (_v, i) => entry({title: `w${i}`,
                monitor: {connector: i === 0 ? 'DP-3' : 'HDMI-9',
                    index: 1, name: null}}));
        const live = [{id: 4, app: 'ptyxis', title: 'w0',
            rect: {x: 0, y: 0, w: 10, h: 10}}];
        const plan = planRestore({layout: layout('big', windows), live,
            displays: DISPLAYS, primary: 0, home: HOME});
        assert.equal(plan.moves.length, 1);
        assert.equal(plan.moves[0].id, 4);
        assert.equal(plan.moves[0].target.monitorIndex, 1);
        assert.deepEqual(plan.moves[0].target.rect,
            {x: 2020, y: 50, w: 800, h: 600});
        assert.equal(plan.opens.length, MAX_OPEN_PER_RESTORE);
        assert.equal(plan.opens[0].entry.title, 'w1');
        assert.equal(plan.skipped, 2);
        assert.equal(plan.displaced, MAX_OPEN_PER_RESTORE);
        assert.ok(plan.opens.every(o => o.target.monitorIndex === 0));
    });

test('openCommands: gnome-terminal tabs in one command', () => {
    assert.deepEqual(openCommands({terminal: 'gnome-terminal',
        cwds: ['/a', '/b', '/c']}), {
        window: ['gnome-terminal', '--window', '--working-directory=/a',
            '--tab', '--working-directory=/b', '--tab',
            '--working-directory=/c'],
        tabs: [], extraWindows: [], dropped: 0});
});

test('openCommands: ptyxis adds tabs after its window', () => {
    assert.deepEqual(openCommands({terminal: 'ptyxis', cwds: ['/a', '/b']}),
        {window: ['ptyxis', '--new-window', '--working-directory=/a'],
            tabs: [['ptyxis', '--tab', '--working-directory=/b']],
            extraWindows: [], dropped: 0});
});

test('openCommands: kgx adds tabs after its window', () => {
    assert.deepEqual(openCommands({terminal: 'kgx', cwds: ['/a', '/b']}),
        {window: ['kgx', '--working-directory=/a'],
            tabs: [['kgx', '--tab', '--working-directory=/b']],
            extraWindows: [], dropped: 0});
});

test('openCommands: a terminal without tabs opens a few extra windows, '
    + 'the rest dropped', () => {
    const r = openCommands({terminal: 'xterm',
        cwds: ['/a', '/b', '/c', '/d', '/e']});
    assert.equal(r.window[0], 'xterm');
    assert.equal(r.extraWindows.length, 2);
    assert.ok(r.extraWindows[1].at(-1).includes("cd '/c'"));
    assert.deepEqual(r.tabs, []);
    assert.equal(r.dropped, 2);
});

test('openCommands: a window without folder opens in home', () => {
    assert.deepEqual(openCommands({terminal: 'kgx', cwds: [], home: HOME})
        .window, ['kgx', `--working-directory=${HOME}`]);
});

test('restoreSummary says only what happened', () => {
    assert.equal(restoreSummary('w', {moved: 2, opened: 1}),
        'Layout “w” restored: 2 window(s) moved, 1 opened.');
    const all = restoreSummary('w', {moved: 0, opened: 0, displaced: 1,
        skipped: 2, lost: 3, failed: 4, dropped: 5});
    assert.match(all, /1 window\(s\) placed on the primary screen/);
    assert.match(all, new RegExp(`2 window\\(s\\) not reopened: a restore `
        + `opens ${MAX_OPEN_PER_RESTORE} at most`));
    assert.match(all, /3 new window\(s\) did not appear in time/);
    assert.match(all, /4 window\(s\) could not be opened/);
    assert.match(all, /5 folder\(s\) not reopened/);
});
