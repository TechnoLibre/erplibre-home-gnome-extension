// The answer of GetWorkspaces and the top-bar label: the pure helpers of
// lib/workspace-snapshot.js, and gridCell of lib/workspace-layout.js.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MAX_WORKSPACE_LABEL, NO_COLOR, autoColor}
    from '../../lib/workspaces.js';
import {gridCell, resolveLayout} from '../../lib/workspace-layout.js';
import {cellText, currentPrefixOf, placeText, prefixOf, tileText,
    withCellPrefix, workspaceLabel, workspacesSnapshot}
    from '../../lib/workspace-snapshot.js';
import {setGettext} from '../../lib/i18n.js';

test('cellText: the row, the column, both or neither', () => {
    const cell = {row: 2, column: 3};
    assert.equal(cellText(cell, {row: true}), 'R2');
    assert.equal(cellText(cell, {column: true}), 'C3');
    assert.equal(cellText(cell, {row: true, column: true}), 'R2C3');
    assert.equal(cellText(cell, {}), '');
    assert.equal(cellText(null, {row: true}), '');
});

test('withCellPrefix: the place before the name, none when empty', () => {
    assert.equal(withCellPrefix('Mail', 'R2C3'), 'R2C3 · Mail');
    assert.equal(withCellPrefix('Mail', ''), 'Mail');
    // No limit given: nothing is cut.
    assert.equal(withCellPrefix('x'.repeat(40), 'R2'),
        `R2 · ${'x'.repeat(40)}`);
});

test('withCellPrefix: the prefix counts within the limit, never cut', () => {
    // « R2 · » takes 5 of the 14: the name keeps 8 and '…'.
    assert.equal(withCellPrefix('Customer support queue', 'R2', 14),
        'R2 · Customer…');
    assert.equal([...withCellPrefix('Customer support queue', 'L2C3', 14)]
        .length, 14);
    // A name that fits with its prefix is left whole.
    assert.equal(withCellPrefix('Workspace 1', 'R2', 16),
        'R2 · Workspace 1');
    assert.equal(withCellPrefix('Workspace 10', 'R2', 16),
        'R2 · Workspace …');
    // Without a prefix the name has the whole limit.
    assert.equal(withCellPrefix('Customer support queue', '', 14),
        'Customer supp…');
    // A prefix as long as the limit still shows whole, the name as '…'.
    assert.equal(withCellPrefix('Mail', 'R2C3', 7), 'R2C3 · …');
});

test('tileText: a default name after a prefix shows as its number', () => {
    const names = ['', 'Mail'];
    assert.equal(tileText(names, 0, 'R1'), 'R1 · 1');
    assert.equal(tileText(names, 2, 'R1C3'), 'R1C3 · 3');
    assert.equal(tileText(null, 9, 'R2'), 'R2 · 10');
    // A blank stored name is no name.
    assert.equal(tileText(['   '], 0, 'C1'), 'C1 · 1');
    // A custom name is shown, cut to the room the prefix leaves.
    assert.equal(tileText(names, 1, 'R1'), 'R1 · Mail');
    assert.equal(tileText(['Customer support queue'], 0, 'R2'),
        'R2 · Customer…');
    // A custom name that is a number shows as it is.
    assert.equal(tileText(['7'], 0, 'R1'), 'R1 · 7');
});

test('tileText: without a prefix, the number or the name cut to 14', () => {
    assert.equal(tileText([], 2, ''), '3');
    assert.equal(tileText(['  '], 9, ''), '10');
    assert.equal(tileText(['Mail'], 0, ''), 'Mail');
    assert.equal(tileText(['Customer support queue'], 0, ''),
        'Customer supp…');
});

test('tileText: the French default name gives way to the number', () => {
    setGettext(s => ({'Workspace {n}': 'Espace de travail {n}',
        'R{row}': 'L{row}'}[s] ?? s));
    try {
        assert.equal(tileText([], 2, cellText({row: 1}, {row: true})),
            'L1 · 3');
        assert.equal(tileText(['Courriel'], 0, 'L1'), 'L1 · Courriel');
        assert.equal(tileText([], 2, ''), '3');
    } finally {
        setGettext(null);
    }
});

test('prefixOf: each switch on its own, whatever side is fixed', () => {
    // 2 fixed rows, 6 workspaces: workspace 4 (index 3) in row 2,
    // column 2; 3 fixed columns, 6 workspaces: in row 2, column 1.
    const rows = {mode: 'grid', fixed: 'rows', layout: {rows: 2,
        columns: 3}, count: 6};
    const columns = {mode: 'grid', fixed: 'columns', layout: {rows: 2,
        columns: 3}, count: 6};
    for (const [grid, row, column] of [[rows, 2, 2], [columns, 2, 1]]) {
        assert.equal(prefixOf({...grid, showRow: true})(3), `R${row}`);
        assert.equal(prefixOf({...grid, showColumn: true})(3), `C${column}`);
        assert.equal(prefixOf({...grid, showRow: true, showColumn: true})(3),
            `R${row}C${column}`);
        assert.equal(prefixOf(grid)(3), '');
    }
    // A workspace past the 2 x 3 grid of fixed rows extends its columns.
    assert.equal(prefixOf({...rows, count: 7, showRow: true,
        showColumn: true})(6), 'R1C4');
    // Outside the grid, no prefix.
    for (const mode of ['horizontal', 'vertical'])
        assert.equal(prefixOf({...rows, mode, showRow: true,
            showColumn: true})(3), '');
});

test('placeText: row and column in a grid, one of them otherwise', () => {
    const cell = {row: 2, column: 3};
    assert.equal(placeText('grid', cell), 'R2C3');
    assert.equal(placeText('horizontal', cell), 'C3');
    assert.equal(placeText('vertical', cell), 'R2');
    assert.equal(placeText('diagonal', cell), 'C3');
});

test('gridCell: the cell of the grid, extended along its last line', () => {
    const rows = resolveLayout({rows: 2, columns: 2, vertical: false}, 4);
    assert.deepEqual(gridCell(3, rows), {row: 1, col: 1});
    // Past the 2 x 2 grid, filled row by row: a third row.
    assert.deepEqual(gridCell(4, rows), {row: 2, col: 0});
    const cols = resolveLayout({rows: 2, columns: 2, vertical: true}, 4);
    assert.deepEqual(gridCell(1, cols), {row: 1, col: 0});
    // Filled column by column: a third column.
    assert.deepEqual(gridCell(4, cols), {row: 0, col: 2});
});

test('workspaceLabel: the cut name, the cell prefix only in a grid', () => {
    const long = 'x'.repeat(MAX_WORKSPACE_LABEL + 5);
    const grid = {mode: 'grid', fixed: 'rows', layout: {rows: 2, columns: 2},
        count: 4, showRow: true};
    // The prefix counts within MAX_WORKSPACE_LABEL.
    const cut = workspaceLabel({...grid, names: ['', long], index: 1});
    assert.equal(cut, `R2 · ${'x'.repeat(MAX_WORKSPACE_LABEL - 6)}…`);
    assert.equal([...cut].length, MAX_WORKSPACE_LABEL);
    assert.equal(workspaceLabel({...grid, names: [], index: 0}),
        'R1 · Workspace 1');
    assert.equal(workspaceLabel({...grid, showColumn: true, names: ['', long],
        index: 1}), `R2C1 · ${'x'.repeat(MAX_WORKSPACE_LABEL - 8)}…`);
    assert.equal(workspaceLabel({...grid, showRow: false, names: [],
        index: 0}), 'Workspace 1');
    assert.equal(workspaceLabel({...grid, mode: 'horizontal', names: [],
        index: 0}), 'Workspace 1');
});

test('the snapshot of a row: names, colours, cells along one row', () => {
    const snap = workspacesSnapshot({names: ['Mail', '', 'Docs'],
        colors: ['#57E389', NO_COLOR], active: 2, count: 3,
        mode: 'horizontal', fixed: 'rows', showRow: true, showColumn: true,
        layout: {rows: 1, columns: -1}, dynamic: true});
    assert.deepEqual(snap, {
        active: 2,
        count: 3,
        workspaces: [
            {index: 0, name: 'Mail', color: '#57e389', label: 'Mail',
                row: 0, col: 0, place: 'C1'},
            {index: 1, name: 'Workspace 2', color: '', label: 'Workspace 2',
                row: 0, col: 1, place: 'C2'},
            {index: 2, name: 'Docs', color: autoColor(2), label: 'Docs',
                row: 0, col: 2, place: 'C3'},
        ],
        layout: {mode: 'horizontal', fixed: '', rows: 1, columns: 3,
            vertical: false},
        dynamic: true,
    });
});

test('the snapshot of a column: each place is a row', () => {
    const snap = workspacesSnapshot({count: 3, mode: 'vertical',
        layout: {rows: -1, columns: 1}});
    assert.deepEqual(snap.workspaces.map(w => [w.row, w.col, w.place]),
        [[0, 0, 'R1'], [1, 0, 'R2'], [2, 0, 'R3']]);
});

test('the snapshot of a grid of fixed rows: cells column by column, prefix',
    () => {
        const snap = workspacesSnapshot({names: [], colors: [], active: 3,
            count: 6, mode: 'grid', fixed: 'rows', showRow: true,
            layout: {rows: 2, columns: 3}, dynamic: false});
        assert.deepEqual(snap.layout, {mode: 'grid', fixed: 'rows', rows: 2,
            columns: 3, vertical: true});
        assert.deepEqual(snap.workspaces.map(w => [w.row, w.col]),
            [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2], [1, 2]]);
        assert.equal(snap.workspaces[3].label, 'R2 · Workspace 4');
        assert.equal(snap.workspaces[4].label, 'R1 · Workspace 5');
        assert.deepEqual(snap.workspaces.map(w => w.place),
            ['R1C1', 'R2C1', 'R1C2', 'R2C2', 'R1C3', 'R2C3']);
        assert.equal(snap.dynamic, false);
    });

test('the snapshot of a grid of fixed columns, prefix off', () => {
    const snap = workspacesSnapshot({count: 5, mode: 'grid',
        fixed: 'columns', layout: {rows: 3, columns: 2}});
    assert.deepEqual(snap.layout, {mode: 'grid', fixed: 'columns', rows: 3,
        columns: 2, vertical: false});
    assert.deepEqual(snap.workspaces.map(w => [w.row, w.col]),
        [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0]]);
    assert.equal(snap.workspaces[1].label, 'Workspace 2');
    // The place names the cell whatever the prefix switches.
    assert.equal(snap.workspaces[1].place, 'R1C2');
});

test('the snapshot of a grid of fixed columns, column prefix only', () => {
    const snap = workspacesSnapshot({count: 5, mode: 'grid',
        fixed: 'columns', showColumn: true, layout: {rows: 3, columns: 2}});
    assert.deepEqual(snap.workspaces.map(w => w.label), ['C1 · Workspace 1',
        'C2 · Workspace 2', 'C1 · Workspace 3', 'C2 · Workspace 4',
        'C1 · Workspace 5']);
});

test('the snapshot reads unknown values as GNOME\'s defaults', () => {
    const snap = workspacesSnapshot({count: 0, active: 'x', mode: 'diagonal',
        names: 'not a list', colors: null});
    assert.equal(snap.count, 1);
    assert.equal(snap.active, 0);
    assert.deepEqual(snap.layout, {mode: 'horizontal', fixed: '', rows: 1,
        columns: 1, vertical: false});
    assert.deepEqual(snap.workspaces, [{index: 0, name: 'Workspace 1',
        color: autoColor(0), label: 'Workspace 1', row: 0, col: 0,
        place: 'C1'}]);
    // The answer is JSON as it is.
    assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
});

test('currentPrefixOf: the keys and the workspace manager, read as is', () => {
    const settings = values => ({
        get_boolean: k => values[k] ?? false,
        get_string: k => values[k] ?? '',
    });
    const wsMgr = {layout_rows: 2, layout_columns: 3,
        get_n_workspaces: () => 6};
    const grid = {'workspace-layout': 'grid', 'workspace-grid-fixed': 'columns',
        'workspace-grid-show-line': true, 'workspace-grid-show-column': true};
    assert.equal(currentPrefixOf(settings(grid), wsMgr)(4), 'R2C2');
    assert.equal(currentPrefixOf(settings({...grid,
        'workspace-grid-show-column': false}), wsMgr)(4), 'R2');
    assert.equal(currentPrefixOf(settings({...grid,
        'workspace-layout': 'horizontal'}), wsMgr)(4), '');
    assert.equal(currentPrefixOf(settings({}), wsMgr)(4), '');
    assert.equal(currentPrefixOf(null, wsMgr)(4), '');
    // A read that throws gives no prefix rather than an error.
    assert.equal(currentPrefixOf({get_boolean: () => {
        throw new Error('no key');
    }}, wsMgr)(4), '');
});
