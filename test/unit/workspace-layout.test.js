// The workspace layout: the pure helpers of lib/workspace-layout.js and
// lib/prototype-patch.js, then lib/workspace-layout-shell.js on the fakes
// of gjs-fake.js.
import {test, beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {fake, makeSettings, schemaDefaults, workspaceManager}
    from './gjs-fake.js';
import {DEFAULT_LAYOUT, GRID_COLUMNS_DEFAULT, GRID_COLUMNS_MAX,
    GNOME_MIN_WORKSPACES, GRID_COLUMNS_MIN, GRID_FIXED_DEFAULT,
    GRID_FIXED_MODES, GRID_ROWS_DEFAULT, GRID_ROWS_MAX, GRID_ROWS_MIN,
    LAYOUT_MODES, MAX_WORKSPACES, MENU_COLUMN_MAX, MENU_GRID_COLUMNS_MAX,
    MENU_ROW_MAX,
    cellOf, clampColumns, clampRows, containerAt, directionOffset, fixedGrid,
    fixedGridRows, gridRows, gridShape, gridSpec, gridWorkspacePlan,
    layoutPrefsState, layoutVertical, menuCells, neighborIndex,
    normalizeFixed, normalizeMode, overrideArgs, pairOffset, progressAt,
    resolveLayout, sameArgs,
    useFixedGrid, workspaceCell}
    from '../../lib/workspace-layout.js';
import {PrototypePatches} from '../../lib/prototype-patch.js';
import {SCHEMA_KEYS} from '../../lib/settings.js';

// After gjs-fake.js: the applier imports gi:// modules statically.
const {GridDynamicWorkspaces, GridSwitchAnimation,
    WorkspaceLayoutController} =
    await import('../../lib/workspace-layout-shell.js');
const WorkspaceAnimation =
    await import('resource:///org/gnome/shell/ui/workspaceAnimation.js');
const Main = await import('resource:///org/gnome/shell/ui/main.js');

const D = globalThis.__gjsFake.gi.Meta.MotionDirection;
const TOPLEFT = globalThis.__gjsFake.gi.Meta.DisplayCorner.TOPLEFT;

let controller = null;

beforeEach(() => fake.reset());
afterEach(() => {
    controller?.disable();
    controller = null;
    delete globalThis.global;
    delete Main.panel.height;
    delete Main.wm._workspaceTracker;
});

// ------------------------------------------------------------ helpers

test('the modes and their default', () => {
    assert.deepEqual(LAYOUT_MODES, ['horizontal', 'vertical', 'grid']);
    assert.equal(normalizeMode('grid'), 'grid');
    assert.equal(normalizeMode('diagonal'), 'horizontal');
    assert.equal(normalizeMode(undefined), 'horizontal');
});

test('the columns are bounded to 2..8, 2 by default', () => {
    assert.equal(clampColumns(3), 3);
    assert.equal(clampColumns(1), GRID_COLUMNS_MIN);
    assert.equal(clampColumns(99), GRID_COLUMNS_MAX);
    assert.equal(clampColumns(2.6), 3);
    assert.equal(clampColumns('x'), GRID_COLUMNS_DEFAULT);
    assert.equal(clampColumns(null), GRID_COLUMNS_DEFAULT);
});

test('the rows of a grid follow the workspace count', () => {
    assert.equal(gridRows(4, 2), 2);
    assert.equal(gridRows(5, 2), 3);
    assert.equal(gridRows(1, 3), 1);
    assert.equal(gridRows(9, 3), 3);
    assert.equal(gridRows(0, 2), 1);
});

test('the fixed side: rows by default, unknown values normalised', () => {
    assert.deepEqual(GRID_FIXED_MODES, ['rows', 'columns']);
    assert.equal(GRID_FIXED_DEFAULT, 'rows');
    assert.equal(normalizeFixed('columns'), 'columns');
    assert.equal(normalizeFixed('rows'), 'rows');
    for (const v of ['diagonal', '', undefined, null, 3])
        assert.equal(normalizeFixed(v), 'rows', String(v));
    assert.deepEqual([GRID_ROWS_MIN, GRID_ROWS_MAX, GRID_ROWS_DEFAULT],
        [2, 8, 2]);
    assert.equal(clampRows(3), 3);
    assert.equal(clampRows(1), GRID_ROWS_MIN);
    assert.equal(clampRows(99), GRID_ROWS_MAX);
    assert.equal(clampRows('x'), GRID_ROWS_DEFAULT);
});

test('gridSpec reads the keys, its own result, or a bare column count',
    () => {
        assert.deepEqual(gridSpec({fixed: 'rows', rows: 3, columns: 5}),
            {fixed: 'rows', span: 3});
        assert.deepEqual(gridSpec({fixed: 'columns', rows: 3, columns: 5}),
            {fixed: 'columns', span: 5});
        assert.deepEqual(gridSpec({fixed: 'bogus', rows: 1}),
            {fixed: 'rows', span: GRID_ROWS_MIN});
        assert.deepEqual(gridSpec(gridSpec({fixed: 'columns', columns: 4})),
            {fixed: 'columns', span: 4});
        assert.deepEqual(gridSpec(3), {fixed: 'columns', span: 3});
        assert.deepEqual(gridSpec(undefined),
            {fixed: 'columns', span: GRID_COLUMNS_DEFAULT});
    });

test('fixed rows fill column by column, the columns following the count',
    () => {
        const rows2 = {fixed: 'rows', rows: 2};
        // 2 rows, 6 workspaces: 1 3 5 / 2 4 6.
        assert.deepEqual(overrideArgs('grid', rows2, 6),
            {corner: 'TOPLEFT', vertical: true, rows: 2, columns: 3});
        assert.deepEqual(overrideArgs('grid', rows2, 7),
            {corner: 'TOPLEFT', vertical: true, rows: 2, columns: 4});
        assert.deepEqual(overrideArgs('grid', rows2, 1),
            {corner: 'TOPLEFT', vertical: true, rows: 2, columns: 1});
        assert.deepEqual(gridShape({fixed: 'rows', rows: 99}, 20),
            {vertical: true, rows: 8, columns: 3});
        // Never rows -1 (GNOME Shell's vertical case), never 0.
        for (let rows = 0; rows <= 9; rows++) {
            for (let n = 0; n <= MAX_WORKSPACES; n++) {
                const a = overrideArgs('grid', {fixed: 'rows', rows}, n);
                assert.ok(a.rows >= 2 && a.columns >= 1, `${rows} ${n}`);
                assert.ok(a.rows * a.columns >= n, `${rows} ${n}`);
            }
        }
        // The vertical flag the extension writes, read back from the keys.
        assert.equal(layoutVertical('grid', 'rows'), true);
        assert.equal(layoutVertical('grid', 'columns'), false);
        assert.equal(layoutVertical('grid', 'bogus'), true);
        assert.equal(layoutVertical('vertical', 'columns'), true);
        assert.equal(layoutVertical('horizontal', 'rows'), false);
    });

test('override arguments per mode', () => {
    // GNOME's own layout: one row, columns as needed.
    assert.deepEqual(overrideArgs('horizontal', 3, 4),
        {corner: 'TOPLEFT', vertical: false, rows: 1, columns: -1});
    assert.deepEqual(overrideArgs('horizontal', 3, 4), {...DEFAULT_LAYOUT});
    // rows -1 is what GNOME Shell takes for its vertical layout.
    assert.deepEqual(overrideArgs('vertical', 3, 4),
        {corner: 'TOPLEFT', vertical: true, rows: -1, columns: 1});
    // A grid never has rows -1, which the Shell would draw vertically.
    assert.deepEqual(overrideArgs('grid', 3, 7),
        {corner: 'TOPLEFT', vertical: false, rows: 3, columns: 3});
    assert.deepEqual(overrideArgs('grid', 1, 4),
        {corner: 'TOPLEFT', vertical: false, rows: 2, columns: 2});
    assert.deepEqual(overrideArgs('nonsense', 3, 4), {...DEFAULT_LAYOUT});
});

test('sameArgs compares every argument', () => {
    const a = overrideArgs('grid', 2, 4);
    assert.ok(sameArgs(a, {...a}));
    assert.ok(!sameArgs(a, {...a, rows: 3}));
    assert.ok(!sameArgs(a, null));
});

test('resolveLayout fills in -1 as Mutter does', () => {
    assert.deepEqual(resolveLayout({rows: 1, columns: -1}, 4),
        {rows: 1, columns: 4, vertical: false});
    assert.deepEqual(resolveLayout({rows: -1, columns: 1, vertical: true}, 4),
        {rows: 4, columns: 1, vertical: true});
    assert.deepEqual(resolveLayout({rows: -1, columns: 3}, 7),
        {rows: 3, columns: 3, vertical: false});
    assert.deepEqual(resolveLayout({rows: -1, columns: -1}, 5),
        {rows: 1, columns: 5, vertical: false});
});

test('cellOf fills rows first, or columns first when vertical', () => {
    const grid = {rows: 2, columns: 3, vertical: false};
    assert.deepEqual(cellOf(4, grid), {row: 1, col: 1});
    assert.deepEqual(cellOf(4, {...grid, vertical: true}), {row: 0, col: 2});
    assert.equal(cellOf(6, grid), null);
    assert.equal(cellOf(-1, grid), null);
});

test('neighbours in a 2 x 2 grid', () => {
    const layout = {rows: 2, columns: 2};
    assert.equal(neighborIndex(0, 'right', layout, 4), 1);
    assert.equal(neighborIndex(0, 'down', layout, 4), 2);
    assert.equal(neighborIndex(3, 'up', layout, 4), 1);
    assert.equal(neighborIndex(3, 'left', layout, 4), 2);
});

test('a neighbour stops at the edge and does not wrap', () => {
    const layout = {rows: 2, columns: 2};
    assert.equal(neighborIndex(0, 'left', layout, 4), 0);
    assert.equal(neighborIndex(0, 'up', layout, 4), 0);
    assert.equal(neighborIndex(3, 'right', layout, 4), 3);
    assert.equal(neighborIndex(3, 'down', layout, 4), 3);
});

test('a step onto an empty cell stays put', () => {
    // 3 workspaces in 2 columns: the cell under workspace 1 is empty.
    const layout = overrideArgs('grid', 2, 3);
    assert.equal(neighborIndex(1, 'down', layout, 3), 1);
    assert.equal(neighborIndex(0, 'down', layout, 3), 2);
    assert.equal(neighborIndex(2, 'right', layout, 3), 2);
});

test('neighbours in a row, a column, and right to left', () => {
    assert.equal(neighborIndex(1, 'right', DEFAULT_LAYOUT, 4), 2);
    assert.equal(neighborIndex(1, 'down', DEFAULT_LAYOUT, 4), 1);
    const column = overrideArgs('vertical', 0, 4);
    assert.equal(neighborIndex(1, 'down', column, 4), 2);
    assert.equal(neighborIndex(1, 'right', column, 4), 1);
    assert.equal(neighborIndex(1, 'right', DEFAULT_LAYOUT, 4, {rtl: true}), 0);
    assert.equal(neighborIndex(1, 'sideways', DEFAULT_LAYOUT, 4), 1);
});

/**
 * Mutter's grid for a TOPLEFT layout (calc_workspace_layout,
 * src/core/meta-workspace-manager.c), ported as it is: grid[r * cols +
 * c] is the workspace in that cell, -1 when it is past the count.
 */
function mutterGrid({rows, columns, vertical}, n) {
    let r0 = rows;
    let c0 = columns;
    if (r0 <= 0 && c0 <= 0) c0 = n;
    if (r0 <= 0) r0 = Math.floor(n / c0) + (n % c0 > 0 ? 1 : 0);
    if (c0 <= 0) c0 = Math.floor(n / r0) + (n % r0 > 0 ? 1 : 0);
    r0 = Math.max(1, r0);
    c0 = Math.max(1, c0);
    const grid = new Array(r0 * c0);
    let i = 0;
    if (vertical) {
        for (let c = 0; c < c0; c++)
            for (let r = 0; r < r0; r++) grid[r * c0 + c] = i++;
    } else {
        for (let r = 0; r < r0; r++)
            for (let c = 0; c < c0; c++) grid[r * c0 + c] = i++;
    }
    return {rows: r0, cols: c0, grid: grid.map(w => (w >= n ? -1 : w))};
}

/** meta_workspace_get_neighbor (src/core/workspace.c), left to right. */
function mutterNeighbor(layout, n, current, direction) {
    const {rows, cols, grid} = mutterGrid(layout, n);
    const at = grid.indexOf(current);
    let row = Math.floor(at / cols);
    let col = at % cols;
    if (direction === 'left') col -= 1;
    if (direction === 'right') col += 1;
    if (direction === 'up') row -= 1;
    if (direction === 'down') row += 1;
    col = Math.min(cols - 1, Math.max(0, col));
    row = Math.min(rows - 1, Math.max(0, row));
    const i = grid[row * cols + col];
    return i < 0 ? current : i;
}

test('fixed rows: cells and neighbours read column by column', () => {
    const layout = overrideArgs('grid', {fixed: 'rows', rows: 2}, 6);
    const resolved = resolveLayout(layout, 6);
    assert.deepEqual(resolved, {rows: 2, columns: 3, vertical: true});
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => {
        const c = cellOf(i, resolved);
        return [c.row, c.col];
    }), [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2], [1, 2]]);
    assert.equal(neighborIndex(0, 'down', layout, 6), 1);
    assert.equal(neighborIndex(0, 'right', layout, 6), 2);
    assert.equal(neighborIndex(3, 'up', layout, 6), 2);
    assert.equal(neighborIndex(3, 'left', layout, 6), 1);
    assert.equal(neighborIndex(5, 'right', layout, 6), 5);
    assert.equal(neighborIndex(5, 'down', layout, 6), 5);
    // A ragged last column: the empty cell below 5 workspaces stays put.
    const ragged = overrideArgs('grid', {fixed: 'rows', rows: 2}, 5);
    assert.equal(neighborIndex(3, 'right', ragged, 5), 3);
    assert.equal(neighborIndex(4, 'down', ragged, 5), 4);
});

test('neighbourIndex agrees with Mutter for every grid it writes', () => {
    for (const fixed of GRID_FIXED_MODES) {
        for (let span = 2; span <= 8; span++) {
            for (let n = 1; n <= MAX_WORKSPACES; n++) {
                const layout = overrideArgs('grid', {fixed, rows: span,
                    columns: span}, n);
                for (let i = 0; i < n; i++) {
                    for (const d of ['up', 'down', 'left', 'right']) {
                        assert.equal(neighborIndex(i, d, layout, n),
                            mutterNeighbor(layout, n, i, d),
                            `${fixed} ${span} ${n} ${i} ${d}`);
                    }
                }
            }
        }
    }
});

test('directionOffset: right and down are positive', () => {
    assert.deepEqual(directionOffset('up'), {dx: 0, dy: -1});
    assert.deepEqual(directionOffset('down_left'), {dx: -1, dy: 1});
    assert.deepEqual(directionOffset('right'), {dx: 1, dy: 0});
    assert.equal(directionOffset('nowhere'), null);
});

test('pairOffset puts the workspace left behind first or second', () => {
    const size = {width: 1000, height: 600, spacing: 100, panelShift: 30};
    // Down, the workspace left first: the next one below it.
    assert.deepEqual(pairOffset(directionOffset('down'), true, size),
        {x: 0, y: 670});
    // Up, the target first: the workspace left lies below it.
    assert.deepEqual(pairOffset(directionOffset('up'), false, size),
        {x: 0, y: 670});
    // A sideways step is a full width, the bar plays no part.
    assert.deepEqual(pairOffset(directionOffset('right'), true, size),
        {x: 1100, y: 0});
    assert.deepEqual(pairOffset(directionOffset('down_right'), true, size),
        {x: 1100, y: 670});
});

test('containerAt and progressAt are inverses along the pair', () => {
    const v = {x: 1100, y: 670};
    assert.deepEqual(containerAt(0, v), {x: 0, y: 0});
    assert.deepEqual(containerAt(1, v), {x: -1100, y: -670});
    for (const p of [0, 0.25, 0.5, 1])
        assert.ok(Math.abs(progressAt(containerAt(p, v), v) - p) < 1e-3, p);
    assert.equal(progressAt({x: 5, y: 5}, {x: 0, y: 0}), 0);
});

/** workspaceCell's cells of `count` workspaces, as [row, column]. */
function cells(mode, fixed, layout, count) {
    return Array.from({length: count}, (_v, index) => {
        const c = workspaceCell({mode, fixed, layout, index, count});
        return [c.row, c.column];
    });
}

test('workspaceCell: fixed rows, filled column by column, from 1', () => {
    // 2 rows, 6 workspaces: 3 columns, as gridShape writes them.
    assert.deepEqual(cells('grid', 'rows', {rows: 2, columns: 3}, 6),
        [[1, 1], [2, 1], [1, 2], [2, 2], [1, 3], [2, 3]]);
});

test('workspaceCell: a grid banded in the menu keeps Mutter\'s cell', () => {
    // 2 fixed rows, 20 workspaces: Mutter holds 10 columns, the menu cuts
    // them into bands of MENU_GRID_COLUMNS_MAX. Workspace 17 is on Mutter's
    // first row, on the third row of the menu.
    const layout = {rows: 2, columns: 10};
    assert.deepEqual(workspaceCell({mode: 'grid', fixed: 'rows', layout,
        index: 16, count: 20}), {row: 1, column: 9});
    const tile = menuCells({...layout, vertical: true}, 20)[16];
    assert.equal(MENU_GRID_COLUMNS_MAX, 8);
    assert.deepEqual([tile.row, tile.col], [2, 0]);
    assert.equal(cellOf(16, {...layout, vertical: true}).row + 1, 1);
});

test('workspaceCell: fixed columns, filled row by row', () => {
    assert.deepEqual(cells('grid', 'columns', {rows: 3, columns: 2}, 6),
        [[1, 1], [1, 2], [2, 1], [2, 2], [3, 1], [3, 2]]);
});

test('workspaceCell: a ragged grid keeps the cell of each workspace', () => {
    // 3 fixed rows, 7 workspaces: the last column holds one workspace.
    assert.deepEqual(cells('grid', 'rows', {rows: 3, columns: 3}, 7)[6],
        [1, 3]);
    // 3 fixed columns, 7 workspaces: the last row holds one workspace.
    assert.deepEqual(cells('grid', 'columns', {rows: 3, columns: 3}, 7)[6],
        [3, 1]);
    // A count the layout has not followed yet extends its last line.
    assert.deepEqual(workspaceCell({mode: 'grid', fixed: 'rows',
        layout: {rows: 2, columns: 2}, index: 5, count: 6}),
    {row: 2, column: 3});
    assert.deepEqual(workspaceCell({mode: 'grid', fixed: 'columns',
        layout: {rows: 2, columns: 2}, index: 4, count: 4}),
    {row: 3, column: 1});
});

test('workspaceCell: an unknown side is the default, rows', () => {
    assert.deepEqual(workspaceCell({mode: 'grid', fixed: 'diagonal',
        layout: {rows: 2, columns: 2}, index: 1, count: 4}),
    {row: 2, column: 1});
});

test('workspaceCell: a row along a row, a column down a column', () => {
    assert.deepEqual(cells('horizontal', 'rows', {rows: 1, columns: -1}, 3),
        [[1, 1], [1, 2], [1, 3]]);
    assert.deepEqual(cells('vertical', 'rows', {rows: -1, columns: 1}, 3),
        [[1, 1], [2, 1], [3, 1]]);
});

test('workspaceCell: null for a bad index', () => {
    for (const index of [-1, 1.5, null, undefined])
        assert.equal(workspaceCell({mode: 'grid', fixed: 'rows',
            layout: {rows: 2, columns: 2}, index, count: 4}), null);
    assert.equal(workspaceCell(), null);
});

test('menuCells: a grid as Mutter holds it', () => {
    assert.deepEqual(menuCells({rows: 2, columns: 3}, 5).map(c =>
        [c.index, c.row, c.col]),
    [[0, 0, 0], [1, 0, 1], [2, 0, 2], [3, 1, 0], [4, 1, 1]]);
});

test('menuCells: a grid filling one row keeps its columns', () => {
    const cells = menuCells(overrideArgs('grid', GRID_COLUMNS_MAX, 7), 7);
    assert.ok(cells.every(c => c.row === 0));
    assert.deepEqual(cells.at(-1), {index: 6, row: 0, col: 6});
    assert.ok(GRID_COLUMNS_MAX > MENU_ROW_MAX);
});

test('menuCells: fixed rows are drawn column by column', () => {
    const layout = overrideArgs('grid', {fixed: 'rows', rows: 2}, 6);
    assert.deepEqual(menuCells(layout, 6).map(c => [c.index, c.row, c.col]),
        [[0, 0, 0], [1, 1, 0], [2, 0, 1], [3, 1, 1], [4, 0, 2], [5, 1, 2]]);
    // Fewer workspaces than rows: a single column of explicit rows.
    assert.deepEqual(menuCells(overrideArgs('grid', {fixed: 'rows',
        rows: 3}, 2), 2).map(c => [c.row, c.col]), [[0, 0], [1, 0]]);
    // A count the layout has not followed yet extends the last column.
    assert.deepEqual(menuCells({rows: 2, columns: 2, vertical: true}, 5)
        .at(-1), {index: 4, row: 0, col: 2});
    assert.deepEqual(menuCells({rows: 2, columns: 2, vertical: false}, 5)
        .at(-1), {index: 4, row: 2, col: 0});
});

test('menuCells: a grid wider than fixed columns can be is cut in bands',
    () => {
        // 2 rows of 18 columns: bands of 8, 8 and 2 columns, 2 rows each.
        const layout = overrideArgs('grid', {fixed: 'rows', rows: 2},
            MAX_WORKSPACES);
        assert.equal(layout.columns, MAX_WORKSPACES / 2);
        const cells = menuCells(layout, MAX_WORKSPACES);
        assert.ok(cells.every(c => c.col < MENU_GRID_COLUMNS_MAX));
        assert.deepEqual(cells.slice(14, 18).map(c => [c.row, c.col]),
            [[0, 7], [1, 7], [2, 0], [3, 0]]);
        assert.deepEqual(cells.at(-1), {index: 35, row: 5, col: 1});
        const seen = new Set(cells.map(c => `${c.row},${c.col}`));
        assert.equal(seen.size, MAX_WORKSPACES);
        // Up to 8 columns, the grid stays on one band.
        const eight = menuCells({rows: 2, columns: 8, vertical: true}, 16);
        assert.equal(Math.max(...eight.map(c => c.row)), 1);
    });

test('menuCells: a long row or column wraps in reading order', () => {
    const row = menuCells(DEFAULT_LAYOUT, MENU_ROW_MAX + 2);
    assert.deepEqual(row.at(-1), {index: MENU_ROW_MAX + 1, row: 1, col: 1});
    assert.ok(row.every(c => c.col < MENU_ROW_MAX));
    const column = menuCells({rows: -1, columns: 1}, MENU_COLUMN_MAX + 1);
    assert.deepEqual(column.at(-1),
        {index: MENU_COLUMN_MAX, row: 0, col: 1});
    assert.deepEqual(menuCells(DEFAULT_LAYOUT, 0), []);
});

test('fixedGridRows: enough for the count, at least 2, at most 36', () => {
    assert.equal(fixedGridRows(4, 2), 2);
    assert.equal(fixedGridRows(4, 3), 2);
    assert.equal(fixedGridRows(7, 3), 3);
    assert.equal(fixedGridRows(1, 2), 2);
    assert.equal(fixedGridRows(36, 8), 4);
});

test('fixedGrid: fixed rows offer columns enough for the count', () => {
    assert.deepEqual(fixedGrid({fixed: 'rows', rows: 2}, 4),
        {rows: 2, columns: 2});
    assert.deepEqual(fixedGrid({fixed: 'rows', rows: 3}, 7),
        {rows: 3, columns: 3});
    assert.deepEqual(fixedGrid({fixed: 'rows', rows: 2}, 1),
        {rows: 2, columns: 2});
    assert.deepEqual(fixedGrid({fixed: 'rows', rows: 8}, 36),
        {rows: 8, columns: 4});
    assert.deepEqual(fixedGrid({fixed: 'columns', columns: 3}, 7),
        {rows: 3, columns: 3});
});

test('the layout keys: defaults, range, kept per machine', () => {
    const keys = schemaDefaults();
    assert.deepEqual(keys.get('workspace-layout'),
        {type: 's', value: 'horizontal'});
    assert.deepEqual(keys.get('workspace-grid-columns'),
        {type: 'i', value: GRID_COLUMNS_DEFAULT});
    assert.deepEqual(keys.get('workspace-grid-fixed'),
        {type: 's', value: GRID_FIXED_DEFAULT});
    assert.deepEqual(keys.get('workspace-grid-rows'),
        {type: 'i', value: GRID_ROWS_DEFAULT});
    assert.deepEqual(keys.get('workspace-grid-show-line'),
        {type: 'b', value: false});
    assert.deepEqual(keys.get('workspace-grid-show-column'),
        {type: 'b', value: false});
    // The grid goes with this machine's number of workspaces.
    for (const k of ['workspace-layout', 'workspace-grid-fixed',
        'workspace-grid-rows', 'workspace-grid-columns',
        'workspace-grid-show-line', 'workspace-grid-show-column'])
        assert.ok(!SCHEMA_KEYS.includes(k), k);
});

// ---------------------------------------------------- PrototypePatches

test('PrototypePatches overrides methods and accessors, then restores', () => {
    class Thing {
        get size() { return 1; }
        set size(_v) {}
        grow() { return 'grow'; }
    }
    const before = Object.getOwnPropertyDescriptors(Thing.prototype);
    const patches = new PrototypePatches();
    patches.override(Thing.prototype, 'size', orig => ({
        get() { return orig.get.call(this) + 1; },
        set(_v) {},
    }));
    patches.override(Thing.prototype, 'grow', orig => ({
        value() { return `${orig.value.call(this)}!`; },
    }));
    const t = new Thing();
    assert.equal(t.size, 2);
    assert.equal(t.grow(), 'grow!');
    assert.ok(patches.active);
    patches.restoreAll();
    assert.ok(!patches.active);
    assert.deepEqual(Object.getOwnPropertyDescriptors(Thing.prototype),
        before);
    assert.equal(t.size, 1);
});

test('PrototypePatches refuses a member the prototype does not own', () => {
    class Base { inherited() {} }
    class Derived extends Base {}
    const patches = new PrototypePatches();
    assert.throws(() => patches.override(Derived.prototype, 'inherited',
        o => o));
    assert.throws(() => patches.override(undefined, 'x', o => o));
    assert.ok(!patches.active);
    assert.ok(!Object.hasOwn(Derived.prototype, 'inherited'));
});

// ------------------------------------------------- grid dynamic plan

/** `used` indices used, the others empty, over `count` workspaces. */
function emptiness(count, used = []) {
    return Array.from({length: count}, (_, i) => !used.includes(i));
}

test('gridWorkspacePlan: one used workspace keeps a row and a spare row',
    () => {
        assert.equal(GNOME_MIN_WORKSPACES, 2);
        // GNOME's state after login: two workspaces, the first active.
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(2), count: 2,
            active: 0, span: 2}), {append: 2, removeIndices: []});
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(2, [0]),
            count: 2, active: 0, span: 3}), {append: 4, removeIndices: []});
        // Already in place: nothing to do.
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(4, [0]),
            count: 4, active: 0, span: 2}), {append: 0, removeIndices: []});
    });

test('gridWorkspacePlan: an empty workspace in the used rows stays', () => {
    // 2 columns, used 0 and 5: rows 0..2 used, row 3 spare.
    const plan = gridWorkspacePlan({empty: emptiness(6, [0, 5]), count: 6,
        active: 0, span: 2});
    assert.deepEqual(plan, {append: 2, removeIndices: []});
    // Gaps in the middle of 9: kept; only the one past the spare row goes.
    assert.deepEqual(gridWorkspacePlan({empty: emptiness(9, [1, 4]),
        count: 9, active: 1, span: 2}), {append: 0, removeIndices: [8]});
});

test('gridWorkspacePlan: rows past the spare row go, from the end', () => {
    assert.deepEqual(gridWorkspacePlan({empty: emptiness(10, [0]),
        count: 10, active: 0, span: 2}),
    {append: 0, removeIndices: [9, 8, 7, 6, 5, 4]});
});

test('gridWorkspacePlan: the active workspace is kept, not counted', () => {
    // Standing in the empty spare row adds no row below it.
    for (const active of [2, 3]) {
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(4, [0]),
            count: 4, active, span: 2}), {append: 0, removeIndices: []});
    }
    // Repeated from the last row, the count stays: no growth step by step.
    let n = 4;
    for (let k = 0; k < 10; k++) {
        const plan = gridWorkspacePlan({empty: emptiness(n, [0]), count: n,
            active: n - 1, span: 2});
        n += plan.append - plan.removeIndices.length;
    }
    assert.equal(n, 4);
    // An empty active workspace past the spare row is not removed.
    assert.deepEqual(gridWorkspacePlan({empty: emptiness(8, [0]), count: 8,
        active: 5, span: 2}), {append: 0, removeIndices: [7, 6]});
    // Left again, empty: the extra rows go.
    assert.deepEqual(gridWorkspacePlan({empty: emptiness(6, [0]), count: 6,
        active: 0, span: 2}), {append: 0, removeIndices: [5, 4]});
});

test('gridWorkspacePlan: kept-alive and startup entries are used', () => {
    // GNOME marks them false like a window does; one past the count
    // (a startup sequence on workspace `count`) counts too.
    const empty = emptiness(4, [0]);
    empty[4] = false;
    assert.deepEqual(gridWorkspacePlan({empty, count: 4, active: 0,
        span: 2}), {append: 4, removeIndices: []});
    // Used by a keep-alive in the spare row: one more row.
    const kept = emptiness(4, [0]);
    kept[3] = false;
    assert.deepEqual(gridWorkspacePlan({empty: kept, count: 4, active: 0,
        span: 2}), {append: 2, removeIndices: []});
});

test('gridWorkspacePlan: only `false` entries are used', () => {
    // A window on all workspaces leaves the entry as GNOME left it.
    const empty = [false, true, undefined, true, true, true];
    assert.deepEqual(gridWorkspacePlan({empty, count: 6, active: 0,
        span: 2}), {append: 0, removeIndices: [5, 4]});
});

test('gridWorkspacePlan: the minimum and the maximum bound the count',
    () => {
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(2), count: 2,
            active: 0, span: 2, min: 6}), {append: 4, removeIndices: []});
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(9, [0]),
            count: 9, active: 0, span: 2, min: 9}),
        {append: 0, removeIndices: []});
        // 8 columns, used in row 4: 6 rows would be 48, capped at 36.
        const plan = gridWorkspacePlan({empty: emptiness(34, [33]),
            count: 34, active: 0, span: 8});
        assert.deepEqual(plan, {append: MAX_WORKSPACES - 34,
            removeIndices: []});
        // A used workspace past the cap is never cut.
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(5, [4]),
            count: 5, active: 0, span: 2, max: 3}),
        {append: 0, removeIndices: []});
    });

test('gridWorkspacePlan: a columns change grows or shrinks the count',
    () => {
        const empty = emptiness(6, [0, 3]);
        // 2 span: rows 0..1 used, spare row 2 -> 6, unchanged.
        assert.deepEqual(gridWorkspacePlan({empty, count: 6, active: 0,
            span: 2}), {append: 0, removeIndices: []});
        // 4 span: row 0 used, spare row 1 -> 8.
        assert.deepEqual(gridWorkspacePlan({empty, count: 6, active: 0,
            span: 4}), {append: 2, removeIndices: []});
        // 3 span: rows 0..1 used, spare row 2 -> 9.
        assert.deepEqual(gridWorkspacePlan({empty, count: 6, active: 0,
            span: 3}), {append: 3, removeIndices: []});
        // Out-of-range columns are clamped as the key is.
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(2, [0]),
            count: 2, active: 0, span: 1}), {append: 2, removeIndices: []});
    });

test('gridWorkspacePlan: the plan reached is stable', () => {
    for (const cols of [2, 3, 5]) {
        for (const used of [[0], [0, 4], [1, 7, 2]]) {
            let n = Math.max(...used) + 1;
            const run = () => gridWorkspacePlan({empty: emptiness(n, used),
                count: n, active: used[0], span: cols});
            const first = run();
            n = n + first.append - first.removeIndices.length;
            assert.deepEqual(run(), {append: 0, removeIndices: []},
                `${cols} ${used}`);
            assert.equal(n % cols, 0);
        }
    }
});

test('gridWorkspacePlan: fixed rows keep whole columns and a spare one',
    () => {
        // 2 rows: lines of 2 workspaces are columns, filled top to bottom.
        const rows2 = gridSpec({fixed: 'rows', rows: 2});
        // One used workspace: its column and an empty one on the right.
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(2, [0]),
            count: 2, active: 0, span: rows2.span}),
        {append: 2, removeIndices: []});
        // 1 3 5 / 2 4 6 in use (6 used): 7 and 8 make the spare column.
        const plan = gridWorkspacePlan({empty: emptiness(6, [5]), count: 6,
            active: 0, span: rows2.span});
        assert.deepEqual(plan, {append: 2, removeIndices: []});
        const shape = gridShape(rows2, 8);
        const spare = [6, 7].map(i => cellOf(i, resolveLayout(shape, 8)));
        assert.deepEqual(spare, [{row: 0, col: 3}, {row: 1, col: 3}]);
        // The empty workspaces inside the used columns stay.
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(8, [0, 5]),
            count: 8, active: 0, span: rows2.span}),
        {append: 0, removeIndices: []});
        // Columns past the spare one go, from the end.
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(10, [1]),
            count: 10, active: 1, span: rows2.span}),
        {append: 0, removeIndices: [9, 8, 7, 6, 5, 4]});
        // Standing in the spare column adds none after it.
        for (const active of [6, 7]) {
            assert.deepEqual(gridWorkspacePlan({empty: emptiness(8, [5]),
                count: 8, active, span: rows2.span}),
            {append: 0, removeIndices: []});
        }
        // 3 rows: a column of 3 and a spare column of 3.
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(2, [0]),
            count: 2, active: 0, span: gridSpec({fixed: 'rows', rows: 3})
                .span}), {append: 4, removeIndices: []});
    });

test('gridWorkspacePlan: fixed rows keep the active column whole', () => {
    // 3 rows, used in column 0, standing on workspace 6 (top of column
    // 2): its column is kept whole, so no ragged last column is left.
    const empty = emptiness(12, [0]);
    assert.deepEqual(gridWorkspacePlan({empty, count: 12, active: 6,
        span: 3, fixed: 'rows'}), {append: 0, removeIndices: [11, 10, 9]});
    // From a smaller count, the active column is completed at the end.
    assert.deepEqual(gridWorkspacePlan({empty: emptiness(7, [0]), count: 7,
        active: 6, span: 3, fixed: 'rows'}), {append: 2, removeIndices: []});
    // Standing in the spare column still adds none after it.
    for (const active of [3, 4, 5]) {
        assert.deepEqual(gridWorkspacePlan({empty: emptiness(6, [0]),
            count: 6, active, span: 3, fixed: 'rows'}),
        {append: 0, removeIndices: []});
    }
    // Every plan with fixed rows leaves whole columns below the cap.
    for (const span of [2, 3, 5]) {
        for (let n = 2; n <= 20; n++) {
            for (let active = 0; active < n; active++) {
                const plan = gridWorkspacePlan({empty: emptiness(n, [0]),
                    count: n, active, span, fixed: 'rows'});
                const kept = n + plan.append - plan.removeIndices.length;
                assert.equal(kept % span, 0, `${span} ${n} ${active}`);
            }
        }
    }
    // The cap stays a cap: 8 rows, standing on workspace 35.
    assert.deepEqual(gridWorkspacePlan({empty: emptiness(MAX_WORKSPACES,
        [0]), count: MAX_WORKSPACES, active: MAX_WORKSPACES - 1, span: 8,
    fixed: 'rows'}), {append: 0, removeIndices: []});
    // Fixed columns keep active + 1, a ragged last row being harmless.
    assert.deepEqual(gridWorkspacePlan({empty: emptiness(12, [0]),
        count: 12, active: 6, span: 3}),
    {append: 0, removeIndices: [11, 10, 9, 8, 7]});
});

// ----------------------------------------------------------- applier

const MG = WorkspaceAnimation.MonitorGroup.prototype;
const AC = WorkspaceAnimation.WorkspaceAnimationController.prototype;
const MEMBERS = [[AC, 'animateSwitch'], [MG, '_init'], [MG, 'progress'],
    [MG, '_getWorkspaceGroupProgress']];
const ORIGINALS = MEMBERS.map(([proto, name]) =>
    Object.getOwnPropertyDescriptor(proto, name));

/** Whether every member the grid animation overrides is the Shell's. */
function shellMembers() {
    return MEMBERS.every(([proto, name], i) => {
        const d = Object.getOwnPropertyDescriptor(proto, name);
        const o = ORIGINALS[i];
        return d.value === o.value && d.get === o.get && d.set === o.set;
    });
}

function start({layout = 'horizontal', fixed = 'columns', columns = 2,
    rows = 2, count = 4} = {}) {
    fake.settings = makeSettings({'workspace-layout': layout,
        'workspace-grid-fixed': fixed, 'workspace-grid-columns': columns,
        'workspace-grid-rows': rows});
    const wm = workspaceManager({count});
    globalThis.global = {workspace_manager: wm};
    controller = new WorkspaceLayoutController({settings: fake.settings});
    controller.enable();
    return wm;
}

test('horizontal leaves Mutter untouched, on enable and on disable', () => {
    const wm = start();
    assert.deepEqual(wm.overrides, []);
    controller.disable();
    controller = null;
    assert.deepEqual(wm.overrides, []);
    assert.ok(shellMembers());
});

test('vertical is written at enable, GNOME\'s layout back at disable', () => {
    const wm = start({layout: 'vertical'});
    assert.deepEqual(wm.overrides, [[TOPLEFT, true, -1, 1]]);
    assert.ok(shellMembers());
    controller.disable();
    controller = null;
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, false, 1, -1]);
    assert.equal(wm.layout_rows, 1);
    assert.equal(wm.layout_columns, -1);
});

test('the grid follows the columns key and the workspace count', () => {
    const wm = start({layout: 'grid', columns: 2, count: 4});
    assert.deepEqual(wm.overrides, [[TOPLEFT, false, 2, 2]]);
    wm.set_count(5);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, false, 3, 2]);
    fake.settings.set_int('workspace-grid-columns', 3);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, false, 2, 3]);
    // Same layout: not written again.
    const n = wm.overrides.length;
    wm.set_count(6);
    assert.equal(wm.overrides.length, n);
});

test('a mode change rewrites the layout; horizontal writes GNOME\'s', () => {
    const wm = start({layout: 'grid'});
    fake.settings.set_string('workspace-layout', 'vertical');
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, true, -1, 1]);
    fake.settings.set_string('workspace-layout', 'horizontal');
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, false, 1, -1]);
    assert.equal(controller.applied, null);
    // Nothing left to undo at disable.
    const n = wm.overrides.length;
    controller.disable();
    controller = null;
    assert.equal(wm.overrides.length, n);
});

test('fixed rows are written column by column and follow the keys', () => {
    const wm = start({layout: 'grid', fixed: 'rows', rows: 2, count: 6});
    assert.deepEqual(wm.overrides, [[TOPLEFT, true, 2, 3]]);
    wm.set_count(7);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, true, 2, 4]);
    fake.settings.set_int('workspace-grid-rows', 3);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, true, 3, 3]);
    // The columns key is not the fixed side: nothing changes.
    const n = wm.overrides.length;
    fake.settings.set_int('workspace-grid-columns', 5);
    assert.equal(wm.overrides.length, n);
    fake.settings.set_string('workspace-grid-fixed', 'columns');
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, false, 2, 5]);
    fake.settings.set_string('workspace-grid-fixed', 'rows');
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, true, 3, 3]);
});

test('the default grid fixes 2 rows', () => {
    fake.settings = makeSettings({'workspace-layout': 'grid'});
    const wm = workspaceManager({count: 6});
    globalThis.global = {workspace_manager: wm};
    controller = new WorkspaceLayoutController({settings: fake.settings});
    controller.enable();
    assert.deepEqual(wm.overrides, [[TOPLEFT, true, 2, 3]]);
});

test('the count is not followed once disabled', () => {
    const wm = start({layout: 'grid'});
    controller.disable();
    controller = null;
    const n = wm.overrides.length;
    wm.set_count(7);
    fake.settings.set_string('workspace-layout', 'vertical');
    assert.equal(wm.overrides.length, n);
    assert.equal(wm.handlers.length, 0);
    assert.equal(fake.settings.handlers.length, 0);
});

test('the grid animation is installed in grid mode only', () => {
    start({layout: 'vertical'});
    assert.ok(!controller.gridAnimation.installed);
    fake.settings.set_string('workspace-layout', 'grid');
    assert.ok(controller.gridAnimation.installed);
    assert.ok(!shellMembers());
    fake.settings.set_string('workspace-layout', 'vertical');
    assert.ok(!controller.gridAnimation.installed);
    assert.ok(shellMembers());
    fake.settings.set_string('workspace-layout', 'grid');
    controller.disable();
    controller = null;
    assert.ok(shellMembers());
});

/** The switch from `from` to `to` in `direction`, in grid mode. */
function gridSwitch(from, to, direction) {
    // The Shell animates from the active workspace.
    globalThis.global.workspace_manager.active = from;
    new WorkspaceAnimation.WorkspaceAnimationController()
        .animateSwitch(from, to, direction, () => {});
    return fake.switches.at(-1);
}

test('a grid switch down slides up, the bar height taken off', () => {
    Main.layoutManager.primaryIndex = 0;
    Main.panel.height = 30;
    start({layout: 'grid'});
    const {group, start: s, end} = gridSwitch(0, 2, D.DOWN);
    const [a, b] = group._workspaceGroups;
    assert.deepEqual([a.x, a.y, b.x, b.y], [0, 0, 0, 600 + 100 - 30]);
    assert.equal(s, 0);
    assert.equal(end, 1);
    group.progress = 1;
    assert.deepEqual([group._container.x, group._container.y], [0, -670]);
    group.progress = 0.5;
    assert.equal(group.progress, 0.5);
    assert.ok(group.notified > 0);
});

test('a grid switch up puts the target above', () => {
    start({layout: 'grid'});
    // The Shell orders an upward pair [to, from].
    const {group, start: s, end} = gridSwitch(2, 0, D.UP);
    const [target, left] = group._workspaceGroups;
    assert.equal(target.workspace.index(), 0);
    assert.equal(left.y, 700);
    assert.equal(s, 1);
    assert.equal(end, 0);
    assert.deepEqual([group._container.x, group._container.y], [0, -700]);
});

test('a diagonal grid switch slides on both axes', () => {
    start({layout: 'grid'});
    const {group} = gridSwitch(1, 2, D.DOWN_LEFT);
    const [, b] = group._workspaceGroups;
    assert.deepEqual([b.x, b.y], [-1100, 700]);
});

test('fixed rows: the next workspace slides in from below', () => {
    // Mutter reads its column-by-column grid: 0 -> 1 is a step down,
    // 0 -> 2 a step right, and the pair is laid out that way.
    start({layout: 'grid', fixed: 'rows', rows: 2, count: 6});
    assert.ok(controller.gridAnimation.installed);
    assert.equal(neighborIndex(0, 'down', controller.applied, 6), 1);
    let [, b] = gridSwitch(0, 1, D.DOWN).group._workspaceGroups;
    assert.deepEqual([b.x, b.y], [0, 700]);
    assert.equal(neighborIndex(0, 'right', controller.applied, 6), 2);
    [, b] = gridSwitch(0, 2, D.RIGHT).group._workspaceGroups;
    assert.deepEqual([b.x, b.y], [1100, 0]);
});

test('a fullscreen lower workspace keeps its full height', () => {
    Main.layoutManager.primaryIndex = 0;
    Main.panel.height = 30;
    const wm = start({layout: 'grid'});
    wm.workspaces[2].windows.push(
        {get_monitor: () => 0, is_fullscreen: () => true});
    const {group} = gridSwitch(0, 2, D.DOWN);
    assert.equal(group._workspaceGroups[1].y, 700);
});

test('outside grid mode the Shell slides every switch sideways', () => {
    start({layout: 'vertical'});
    const {group} = gridSwitch(0, 2, D.DOWN);
    const [, b] = group._workspaceGroups;
    assert.deepEqual([b.x, b.y], [1100, 0]);
});

test('a group built outside a switch keeps the Shell\'s layout', () => {
    const wm = start({layout: 'grid'});
    // A swipe gesture builds a group over every workspace, no switch.
    const group = new WorkspaceAnimation.MonitorGroup(fake.monitor,
        [0, 1, 2, 3]);
    assert.deepEqual(group._workspaceGroups.map(g => g.x),
        [0, 1100, 2200, 3300]);
    group.progress = 2;
    assert.equal(group._container.x, -2200);
    assert.equal(group.getWorkspaceProgress(wm.workspaces[3]), 3);
});

test('the grid animation leaves the Shell alone when a member is missing',
    () => {
        const saved = Object.getOwnPropertyDescriptor(MG,
            '_getWorkspaceGroupProgress');
        delete MG._getWorkspaceGroupProgress;
        try {
            const logs = [];
            const anim = new GridSwitchAnimation({log: m => logs.push(m)});
            assert.equal(anim.install(), false);
            assert.ok(!anim.installed);
            assert.equal(logs.length, 1);
            assert.equal(Object.getOwnPropertyDescriptor(AC, 'animateSwitch')
                .value, ORIGINALS[0].value);
            assert.equal(Object.getOwnPropertyDescriptor(MG, '_init').value,
                ORIGINALS[1].value);
            // Not retried, so not logged again, until remove().
            assert.equal(anim.install(), false);
            assert.equal(logs.length, 1);
            anim.remove();
            assert.equal(anim.install(), false);
            assert.equal(logs.length, 2);
        } finally {
            Object.defineProperty(MG, '_getWorkspaceGroupProgress', saved);
        }
    });

test('a failed write is retried at the next change', () => {
    const wm = start({layout: 'horizontal'});
    const write = wm.override_workspace_layout;
    wm.override_workspace_layout = () => { throw new Error('refused'); };
    fake.settings.set_string('workspace-layout', 'vertical');
    assert.equal(controller.applied, null);
    wm.override_workspace_layout = write;
    wm.set_count(5);
    assert.deepEqual(wm.overrides, [[TOPLEFT, true, -1, 1]]);
});

// ------------------------------------------- grid dynamic workspaces

const GI = globalThis.__gjsFake.gi;
GI.Meta.WindowType = {NORMAL: 0, DIALOG: 3, MODAL_DIALOG: 4,
    SPLASHSCREEN: 7};

/**
 * GNOME Shell's WorkspaceTracker cut down to what GridDynamicWorkspaces
 * reads: `_workspaces` is the manager's list, the original
 * _checkWorkspaces counts its runs in `gnomeRuns`, and
 * _queueCheckWorkspaces counts its calls in `queued` and takes a later
 * id when none is pending.
 */
class FakeTracker {
    constructor(wm) {
        this._wm = wm;
        this._checkWorkspacesId = 0;
        this._pauseWorkspaceCheck = false;
        this.gnomeRuns = 0;
        this.queued = 0;
    }

    get _workspaces() {
        return this._wm.workspaces;
    }

    _checkWorkspaces() {
        this.gnomeRuns++;
        this._checkWorkspacesId = 0;
        return false;
    }

    _queueCheckWorkspaces() {
        this.queued++;
        if (!this._checkWorkspacesId) this._checkWorkspacesId = 99;
    }
}
const GNOME_CHECK = FakeTracker.prototype._checkWorkspaces;

/**
 * A Shell with `count` workspaces, the windows of `windows` ({ws,
 * all}: workspace index, on all workspaces) and the tracker; Meta's
 * dynamic-workspaces answer follows org.gnome.mutter.
 */
function shellWith({count = 2, windows = [], sequences = []} = {}) {
    const wm = workspaceManager({count});
    const laters = [];
    const actors = windows.map(({ws, all = false}) => ({
        get_meta_window: () => ({
            is_on_all_workspaces: () => all,
            get_workspace: () => wm.workspaces[ws],
        }),
    }));
    globalThis.global = {
        workspace_manager: wm,
        get_window_actors: () => actors,
        get_current_time: () => 0,
        compositor: {get_laters: () => ({remove: id => laters.push(id)})},
    };
    GI.Meta.prefs_get_dynamic_workspaces = () =>
        fake.schemas['org.gnome.mutter'].get_boolean('dynamic-workspaces');
    GI.Shell.WindowTracker = {get_default: () => ({
        get_startup_sequences: () => sequences.map(i =>
            ({get_workspace: () => i})),
    })};
    const tracker = new FakeTracker(wm);
    Main.wm._workspaceTracker = tracker;
    return {wm, tracker, laters};
}

function startGrid({layout = 'grid', fixed = 'columns', columns = 2,
    rows = 2, count = 2, windows = [], dynamic = true} = {}) {
    fake.schemas['org.gnome.mutter'].set_boolean('dynamic-workspaces',
        dynamic);
    const shell = shellWith({count, windows});
    fake.settings = makeSettings({'workspace-layout': layout,
        'workspace-grid-fixed': fixed, 'workspace-grid-columns': columns,
        'workspace-grid-rows': rows});
    controller = new WorkspaceLayoutController({settings: fake.settings});
    controller.enable();
    return shell;
}

test('grid + dynamic installs the grid check; GNOME\'s is put back', () => {
    const {tracker} = startGrid();
    assert.ok(controller.gridWorkspaces.installed);
    assert.notEqual(FakeTracker.prototype._checkWorkspaces, GNOME_CHECK);
    // A check is queued at once.
    assert.ok(tracker.queued >= 1);
    controller.disable();
    controller = null;
    assert.equal(FakeTracker.prototype._checkWorkspaces, GNOME_CHECK);
    assert.equal(Object.getOwnPropertyDescriptor(FakeTracker.prototype,
        '_checkWorkspaces').writable, true);
});

test('the grid check keeps a spare row and the cells in place', () => {
    const {wm, tracker} = startGrid({count: 2, windows: [{ws: 0}]});
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 4);
    assert.equal(tracker.gnomeRuns, 0);
    // The layout follows the count: 2 rows of 2.
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, false, 2, 2]);
    // Stable once reached.
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 4);
});

test('a window in the spare row grows the grid a row', () => {
    const {wm, tracker} = startGrid({count: 4,
        windows: [{ws: 0}, {ws: 3}]});
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 6);
    assert.deepEqual(wm.removed, []);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, false, 3, 2]);
});

test('moving into the empty spare row does not grow the grid', () => {
    const {wm, tracker} = startGrid({count: 4, windows: [{ws: 0}]});
    for (const active of [2, 3, 2]) {
        wm.active = active;
        tracker._checkWorkspaces();
        assert.equal(wm.n_workspaces, 4);
    }
    assert.deepEqual(wm.removed, []);
});

test('an empty workspace in the middle is not removed', () => {
    const {wm, tracker} = startGrid({count: 6,
        windows: [{ws: 0}, {ws: 3}]});
    tracker._checkWorkspaces();
    assert.deepEqual(wm.removed, []);
    assert.equal(wm.n_workspaces, 6);
});

test('rows past the spare row are removed from the end', () => {
    const {wm, tracker} = startGrid({count: 8, windows: [{ws: 0}]});
    tracker._checkWorkspaces();
    assert.deepEqual(wm.removed, [7, 6, 5, 4]);
    assert.equal(wm.n_workspaces, 4);
});

test('windows on all workspaces leave a workspace empty', () => {
    const {wm, tracker} = startGrid({count: 6,
        windows: [{ws: 0}, {ws: 5, all: true}]});
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 4);
});

test('keep-alive, dialog grace and startup sequences count as used', () => {
    const {wm, tracker} = startGrid({count: 4, windows: [{ws: 0}]});
    wm.workspaces[3]._keepAliveId = 5;
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 6);
    delete wm.workspaces[3]._keepAliveId;
    wm.workspaces[2]._lastRemovedWindow = {get_window_type: () =>
        GI.Meta.WindowType.DIALOG};
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 6);
    wm.workspaces[2]._lastRemovedWindow = {get_window_type: () =>
        GI.Meta.WindowType.NORMAL};
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 4);
    GI.Shell.WindowTracker = {get_default: () => ({
        get_startup_sequences: () => [{get_workspace: () => 2}]})};
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 6);
});

test('the grid check honours GNOME\'s pause and its dynamic switch', () => {
    const {wm, tracker} = startGrid({count: 2, windows: [{ws: 0}]});
    tracker._pauseWorkspaceCheck = true;
    assert.equal(tracker._checkWorkspaces(), true);
    assert.equal(wm.n_workspaces, 2);
    tracker._pauseWorkspaceCheck = false;
    GI.Meta.prefs_get_dynamic_workspaces = () => false;
    tracker._checkWorkspacesId = 7;
    assert.equal(tracker._checkWorkspaces(), false);
    assert.equal(tracker._checkWorkspacesId, 0);
    assert.equal(wm.n_workspaces, 2);
});

test('the grid check follows the columns key at once', () => {
    const {wm, tracker, laters} = startGrid({count: 2, windows: [{ws: 0}]});
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 4);
    const queued = tracker.queued;
    // A check pending from before is cancelled and queued again.
    tracker._checkWorkspacesId = 42;
    fake.settings.set_int('workspace-grid-columns', 3);
    assert.ok(tracker.queued > queued);
    assert.ok(laters.includes(42));
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 6);
});

test('fixed rows: the grid check keeps a spare column on the right', () => {
    const {wm, tracker} = startGrid({fixed: 'rows', rows: 2, count: 2,
        windows: [{ws: 0}]});
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 4);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, true, 2, 2]);
    // A window in the spare column (workspace 4) adds a column.
    globalThis.global.get_window_actors = () => [0, 3].map(ws => ({
        get_meta_window: () => ({is_on_all_workspaces: () => false,
            get_workspace: () => wm.workspaces[ws]}),
    }));
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 6);
    assert.deepEqual(wm.removed, []);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, true, 2, 3]);
    // Standing in the new spare column adds none.
    wm.active = 5;
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 6);
});

test('fixed rows: the grid check keeps the active column whole', () => {
    const {wm, tracker} = startGrid({fixed: 'rows', rows: 3, count: 12,
        windows: [{ws: 0}]});
    wm.active = 6;
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 9);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, true, 3, 3]);
});

test('the grid check follows the rows key and the fixed side at once', () => {
    const {wm, tracker} = startGrid({fixed: 'rows', rows: 2, count: 2,
        windows: [{ws: 0}]});
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 4);
    let queued = tracker.queued;
    fake.settings.set_int('workspace-grid-rows', 3);
    assert.ok(tracker.queued > queued);
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 6);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, true, 3, 2]);
    // The other side's key changes nothing while it is not the fixed one.
    queued = tracker.queued;
    fake.settings.set_int('workspace-grid-columns', 4);
    assert.equal(tracker.queued, queued);
    // A new fixed side is a new grid: checked again.
    fake.settings.set_string('workspace-grid-fixed', 'columns');
    assert.ok(tracker.queued > queued);
    tracker._checkWorkspaces();
    assert.equal(wm.n_workspaces, 8);
    assert.deepEqual(wm.overrides.at(-1), [TOPLEFT, false, 2, 4]);
});

test('the grid check is only there for a grid on dynamic workspaces', () => {
    startGrid({layout: 'vertical'});
    const dyn = controller.gridWorkspaces;
    assert.ok(!dyn.installed);
    fake.settings.set_string('workspace-layout', 'grid');
    assert.ok(dyn.installed);
    const mutter = fake.schemas['org.gnome.mutter'];
    mutter.set_boolean('dynamic-workspaces', false);
    assert.ok(!dyn.installed);
    assert.equal(FakeTracker.prototype._checkWorkspaces, GNOME_CHECK);
    mutter.set_boolean('dynamic-workspaces', true);
    assert.ok(dyn.installed);
    fake.settings.set_string('workspace-layout', 'horizontal');
    assert.ok(!dyn.installed);
    assert.equal(FakeTracker.prototype._checkWorkspaces, GNOME_CHECK);
    // The key is read, never written.
    assert.equal(mutter.get_boolean('dynamic-workspaces'), true);
});

test('leaving grid mode queues GNOME\'s check; disable does not', () => {
    const {tracker} = startGrid();
    let n = tracker.queued;
    fake.settings.set_string('workspace-layout', 'vertical');
    assert.ok(tracker.queued > n);
    fake.settings.set_string('workspace-layout', 'grid');
    n = tracker.queued;
    controller.disable();
    controller = null;
    assert.equal(tracker.queued, n);
    assert.equal(fake.schemas['org.gnome.mutter'].handlers.length, 0);
});

test('a check queued before remove() runs GNOME\'s', () => {
    const {tracker} = startGrid();
    const patched = FakeTracker.prototype._checkWorkspaces;
    fake.settings.set_string('workspace-layout', 'vertical');
    patched.call(tracker);
    assert.equal(tracker.gnomeRuns, 1);
});

test('re-enabling does not patch twice', () => {
    startGrid();
    controller.disable();
    controller.enable();
    controller.apply();
    controller.gridWorkspaces.install();
    assert.equal(controller.gridWorkspaces._patches._saved.length, 1);
    controller.disable();
    controller = null;
    assert.equal(FakeTracker.prototype._checkWorkspaces, GNOME_CHECK);
});

test('a throwing grid check falls back to GNOME\'s', () => {
    const logs = [];
    const {tracker} = startGrid();
    controller.gridWorkspaces._log = m => logs.push(m);
    globalThis.global.get_window_actors = () => { throw new Error('boom'); };
    tracker._checkWorkspaces();
    assert.equal(tracker.gnomeRuns, 1);
    assert.equal(logs.length, 1);
});

test('without a tracker GNOME\'s policy stays, logged once', () => {
    shellWith();
    delete Main.wm._workspaceTracker;
    const logs = [];
    const dyn = new GridDynamicWorkspaces({log: m => logs.push(m)});
    assert.equal(dyn.install(), false);
    assert.equal(dyn.install(), false);
    assert.equal(logs.length, 1);
    // A tracker of another shape: an own _checkWorkspaces.
    const {tracker} = shellWith();
    tracker._checkWorkspaces = () => true;
    dyn.remove();
    assert.equal(dyn.install(), false);
    assert.equal(logs.length, 2);
    assert.equal(FakeTracker.prototype._checkWorkspaces, GNOME_CHECK);
    // No _workspaces list.
    const other = new (class { _checkWorkspaces() {}
        _queueCheckWorkspaces() {} })();
    Main.wm._workspaceTracker = other;
    dyn.remove();
    assert.equal(dyn.install(), false);
    assert.equal(logs.length, 3);
    assert.ok(!dyn.installed);
});

/**
 * GNOME Shell's WindowManager.insertWorkspace (ui/windowManager.js):
 * appends a workspace, then moves every window at index >= pos one
 * index up. `moved` records [from, to] per moved window.
 */
class FakeWindowManager {
    insertWorkspace(pos) {
        const wm = globalThis.global.workspace_manager;
        wm.append_new_workspace(false, 0);
        for (const w of this.windows ?? []) {
            if (w.ws >= pos) {
                this.moved.push([w.ws, w.ws + 1]);
                w.ws++;
            }
        }
    }
}
const GNOME_INSERT = FakeWindowManager.prototype.insertWorkspace;

/** Main.wm with FakeWindowManager's prototype, `windows` its windows. */
function withWindowManager(windows) {
    Object.setPrototypeOf(Main.wm, FakeWindowManager.prototype);
    Main.wm.windows = windows;
    Main.wm.moved = [];
}

test('a grid on dynamic workspaces inserts no workspace', () => {
    const windows = [{ws: 0}, {ws: 1}, {ws: 3}];
    try {
        withWindowManager(windows);
        const {wm, tracker} = startGrid({count: 6, windows});
        assert.notEqual(FakeWindowManager.prototype.insertWorkspace,
            GNOME_INSERT);
        // The keyboard prepend (move left from workspace 0) and a drop
        // on a gap between thumbnails: no index moves, none is added.
        for (const pos of [0, 2]) Main.wm.insertWorkspace(pos);
        assert.deepEqual(Main.wm.moved, []);
        assert.equal(wm.n_workspaces, 6);
        assert.deepEqual(windows.map(w => w.ws), [0, 1, 3]);
        tracker._checkWorkspaces();
        assert.equal(wm.n_workspaces, 6);
        // Out of grid mode, GNOME's insertion is back.
        fake.settings.set_string('workspace-layout', 'vertical');
        assert.equal(FakeWindowManager.prototype.insertWorkspace,
            GNOME_INSERT);
        Main.wm.insertWorkspace(0);
        assert.deepEqual(windows.map(w => w.ws), [1, 2, 4]);
    } finally {
        Object.setPrototypeOf(Main.wm, Function.prototype);
        delete Main.wm.windows;
        delete Main.wm.moved;
    }
});

test('a call kept from before remove() runs GNOME\'s insertion', () => {
    const windows = [{ws: 0}];
    try {
        withWindowManager(windows);
        startGrid({count: 4, windows});
        const patched = FakeWindowManager.prototype.insertWorkspace;
        controller.disable();
        controller = null;
        assert.equal(FakeWindowManager.prototype.insertWorkspace,
            GNOME_INSERT);
        patched.call(Main.wm, 0);
        assert.deepEqual(windows.map(w => w.ws), [1]);
    } finally {
        Object.setPrototypeOf(Main.wm, Function.prototype);
        delete Main.wm.windows;
        delete Main.wm.moved;
    }
});

test('without insertWorkspace the grid check still installs, logged', () => {
    const logs = [];
    shellWith();
    const dyn = new GridDynamicWorkspaces({log: m => logs.push(m)});
    assert.equal(dyn.install(), true);
    assert.equal(dyn._patches._saved.length, 1);
    assert.equal(logs.length, 1);
    dyn.remove();
});

// -------------------------------------------------------- preferences

test('layoutPrefsState: the grid rows show in grid mode only', () => {
    const base = {fixed: 'columns', rows: 5, columns: 3, dynamic: true,
        numWorkspaces: 4};
    assert.deepEqual(layoutPrefsState({...base, mode: 'grid'}),
        {fixed: 'columns', span: 3, columns: 3, rows: 2, gridRows: 2,
            gridColumns: 3, showGrid: true, showFixed: true,
            showDynamic: false});
    const fixed = layoutPrefsState({...base, mode: 'grid', dynamic: false,
        numWorkspaces: 7});
    assert.deepEqual([fixed.showFixed, fixed.showDynamic, fixed.gridRows],
        [false, true, 3]);
    for (const mode of ['horizontal', 'vertical']) {
        const s = layoutPrefsState({...base, mode});
        assert.deepEqual([s.showGrid, s.showFixed, s.showDynamic],
            [false, false, false], mode);
    }
    // Without GNOME's settings, neither button.
    const none = layoutPrefsState({...base, mode: 'grid', dynamic: null});
    assert.deepEqual([none.showFixed, none.showDynamic], [false, false]);
});

test('layoutPrefsState: fixed rows offer R x C and count columns', () => {
    const base = {mode: 'grid', fixed: 'rows', rows: 2, columns: 5,
        dynamic: true, numWorkspaces: 6};
    assert.deepEqual(layoutPrefsState(base),
        {fixed: 'rows', span: 2, rows: 2, columns: 3, gridRows: 2,
            gridColumns: 3, showGrid: true, showFixed: true,
            showDynamic: false});
    const fixed = layoutPrefsState({...base, rows: 3, dynamic: false,
        numWorkspaces: 7});
    assert.deepEqual([fixed.span, fixed.gridRows, fixed.gridColumns,
        fixed.showDynamic], [3, 3, 3, true]);
    // An unknown fixed side reads as the default, rows.
    assert.equal(layoutPrefsState({...base, fixed: 'x'}).fixed, 'rows');
});

test('useFixedGrid writes the count, then turns dynamic workspaces off',
    () => {
        const wmPrefs = fake.schemas['org.gnome.desktop.wm.preferences'];
        const mutter = fake.schemas['org.gnome.mutter'];
        const order = [];
        wmPrefs.connect('changed::num-workspaces', () => order.push('n'));
        mutter.connect('changed::dynamic-workspaces', () => order.push('d'));
        useFixedGrid(wmPrefs, mutter, 3, 2);
        assert.equal(wmPrefs.get_int('num-workspaces'), 6);
        assert.equal(mutter.get_boolean('dynamic-workspaces'), false);
        assert.deepEqual(order, ['n', 'd']);
    });
