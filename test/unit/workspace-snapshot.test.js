// The answer of GetWorkspaces and the top-bar label: the pure helpers of
// lib/workspace-snapshot.js, and gridCell of lib/workspace-layout.js.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MAX_WORKSPACE_LABEL, NO_COLOR, autoColor, truncateLabel}
    from '../../lib/workspaces.js';
import {gridCell, resolveLayout} from '../../lib/workspace-layout.js';
import {withLinePrefix, workspaceLabel, workspacesSnapshot}
    from '../../lib/workspace-snapshot.js';

test('withLinePrefix: R for fixed rows, C for fixed columns, none for null',
    () => {
        assert.equal(withLinePrefix('Mail', {fixed: 'rows', line: 2}),
            'R2 · Mail');
        assert.equal(withLinePrefix('Mail', {fixed: 'columns', line: 3}),
            'C3 · Mail');
        assert.equal(withLinePrefix('Mail', null), 'Mail');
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

test('workspaceLabel: the cut name, the line prefix only in a grid', () => {
    const long = 'x'.repeat(MAX_WORKSPACE_LABEL + 5);
    const grid = {mode: 'grid', fixed: 'rows', layout: {rows: 2, columns: 2},
        count: 4, showLine: true};
    assert.equal(workspaceLabel({...grid, names: ['', long], index: 1}),
        `R2 · ${truncateLabel(long)}`);
    assert.equal(workspaceLabel({...grid, names: [], index: 0}),
        'R1 · Workspace 1');
    assert.equal(workspaceLabel({...grid, showLine: false, names: [],
        index: 0}), 'Workspace 1');
    assert.equal(workspaceLabel({...grid, mode: 'horizontal', names: [],
        index: 0}), 'Workspace 1');
});

test('the snapshot of a row: names, colours, cells along one row', () => {
    const snap = workspacesSnapshot({names: ['Mail', '', 'Docs'],
        colors: ['#57E389', NO_COLOR], active: 2, count: 3,
        mode: 'horizontal', fixed: 'rows', showLine: true,
        layout: {rows: 1, columns: -1}, dynamic: true});
    assert.deepEqual(snap, {
        active: 2,
        count: 3,
        workspaces: [
            {index: 0, name: 'Mail', color: '#57e389', label: 'Mail',
                row: 0, col: 0},
            {index: 1, name: 'Workspace 2', color: '', label: 'Workspace 2',
                row: 0, col: 1},
            {index: 2, name: 'Docs', color: autoColor(2), label: 'Docs',
                row: 0, col: 2},
        ],
        layout: {mode: 'horizontal', fixed: '', rows: 1, columns: 3,
            vertical: false},
        dynamic: true,
    });
});

test('the snapshot of a grid of fixed rows: cells column by column, prefix',
    () => {
        const snap = workspacesSnapshot({names: [], colors: [], active: 3,
            count: 6, mode: 'grid', fixed: 'rows', showLine: true,
            layout: {rows: 2, columns: 3}, dynamic: false});
        assert.deepEqual(snap.layout, {mode: 'grid', fixed: 'rows', rows: 2,
            columns: 3, vertical: true});
        assert.deepEqual(snap.workspaces.map(w => [w.row, w.col]),
            [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2], [1, 2]]);
        assert.equal(snap.workspaces[3].label, 'R2 · Workspace 4');
        assert.equal(snap.workspaces[4].label, 'R1 · Workspace 5');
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
});

test('the snapshot reads unknown values as GNOME\'s defaults', () => {
    const snap = workspacesSnapshot({count: 0, active: 'x', mode: 'diagonal',
        names: 'not a list', colors: null});
    assert.equal(snap.count, 1);
    assert.equal(snap.active, 0);
    assert.deepEqual(snap.layout, {mode: 'horizontal', fixed: '', rows: 1,
        columns: 1, vertical: false});
    assert.deepEqual(snap.workspaces, [{index: 0, name: 'Workspace 1',
        color: autoColor(0), label: 'Workspace 1', row: 0, col: 0}]);
    // The answer is JSON as it is.
    assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
});
