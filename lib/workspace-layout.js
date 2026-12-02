/**
 * Layout of the workspaces: left to right, top to bottom, or a grid.
 * Pure helpers, no gi:// import, so node unit tests load them as they
 * are; lib/workspace-layout-shell.js applies them in the Shell.
 *
 * Mutter keeps the layout (MetaWorkspaceManager, set by
 * override_workspace_layout(starting_corner, vertical_layout, n_rows,
 * n_columns)): -1 rows or -1 columns means "as many as the workspace
 * count needs"; at least one of them is positive and neither is 0, as
 * Mutter's preconditions require. Mutter answers the
 * switch-to-workspace-up/down/left/right bindings from it
 * (meta_workspace_get_neighbor). GNOME Shell reads it back through
 * `layout_rows` and `layout_columns`:
 *   - `layout_rows === -1` is its "vertical" case: the switch animation,
 *     the overview and the swipe gestures run top to bottom; the
 *     overview's workspace thumbnails and the switcher popup never read
 *     the layout and stay a row;
 *   - `layout_columns === -1` blocks the up/down bindings, so a single
 *     row answers left/right only, and a single column (rows -1) answers
 *     up/down only;
 *   - anything else is drawn as one row, so a grid (rows and columns
 *     both set) is held by Mutter but drawn by the Shell as a strip.
 * The Shell reads neither the starting corner nor `vertical_layout`.
 * Mutter alone uses them: its grid (calc_workspace_layout) is filled
 * row by row, or column by column when `vertical_layout` is set, and
 * both get_neighbor and the direction of a switch
 * (meta_workspace_activate_with_focus, which compares the cells of the
 * two workspaces) are read from that grid.
 */

/** This extension's keys. */
export const LAYOUT_KEY = 'workspace-layout';
export const GRID_COLUMNS_KEY = 'workspace-grid-columns';
export const GRID_ROWS_KEY = 'workspace-grid-rows';
export const GRID_FIXED_KEY = 'workspace-grid-fixed';
// Booleans: in the grid, each workspace's name starts with its row, its
// column, or both (`workspace-grid-show-line` names the row).
export const GRID_SHOW_LINE_KEY = 'workspace-grid-show-line';
export const GRID_SHOW_COLUMN_KEY = 'workspace-grid-show-column';
// Boolean: the layout keeps running while the screen is locked.
export const KEEP_WHEN_LOCKED_KEY = 'keep-active-when-locked';

/** The values of LAYOUT_KEY, in the order the preferences list them. */
export const LAYOUT_MODES = ['horizontal', 'vertical', 'grid'];

export const GRID_COLUMNS_MIN = 2;
export const GRID_COLUMNS_MAX = 8;
export const GRID_COLUMNS_DEFAULT = 2;

export const GRID_ROWS_MIN = 2;
export const GRID_ROWS_MAX = 8;
export const GRID_ROWS_DEFAULT = 2;

/**
 * The values of GRID_FIXED_KEY, in the order the preferences list them:
 * which side of the grid the user sets, the other one following the
 * number of workspaces.
 */
export const GRID_FIXED_MODES = ['rows', 'columns'];
export const GRID_FIXED_DEFAULT = 'rows';

/** Mutter's hard limit on the number of workspaces. */
export const MAX_WORKSPACES = 36;

/**
 * The layout Mutter starts with, which GNOME Shell keeps: one row, as
 * many columns as there are workspaces, the first one top left. Mutter
 * has no call that withdraws an override, so the extension writes this
 * one back to leave GNOME's own layout.
 */
export const DEFAULT_LAYOUT = Object.freeze({
    corner: 'TOPLEFT', vertical: false, rows: 1, columns: -1,
});

/** `value` if it is a known mode, 'horizontal' otherwise. */
export function normalizeMode(value) {
    return LAYOUT_MODES.includes(value) ? value : 'horizontal';
}

/** `value` if it is a GRID_FIXED_KEY value, GRID_FIXED_DEFAULT otherwise. */
export function normalizeFixed(value) {
    return GRID_FIXED_MODES.includes(value) ? value : GRID_FIXED_DEFAULT;
}

/** `value` rounded into [min, max]; `fallback` when it is not a number. */
function clampSide(value, min, max, fallback) {
    const n = Number(value);
    if (value === null || value === '' || !Number.isFinite(n))
        return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * `value` as a whole number of columns within [GRID_COLUMNS_MIN,
 * GRID_COLUMNS_MAX]; GRID_COLUMNS_DEFAULT when it is not a finite number.
 */
export function clampColumns(value) {
    return clampSide(value, GRID_COLUMNS_MIN, GRID_COLUMNS_MAX,
        GRID_COLUMNS_DEFAULT);
}

/**
 * `value` as a whole number of rows within [GRID_ROWS_MIN,
 * GRID_ROWS_MAX]; GRID_ROWS_DEFAULT when it is not a finite number.
 */
export function clampRows(value) {
    return clampSide(value, GRID_ROWS_MIN, GRID_ROWS_MAX, GRID_ROWS_DEFAULT);
}

/**
 * The grid the keys describe, as {fixed, span}: `fixed` is the side the
 * user sets ('rows' or 'columns', normalizeFixed) and `span` its size,
 * clamped. `grid` is {fixed, rows, columns}, the values of
 * GRID_FIXED_KEY, GRID_ROWS_KEY and GRID_COLUMNS_KEY, or a result of
 * gridSpec itself ({fixed, span}); a bare number stands for that many
 * fixed columns.
 *
 * `span` is also the length of a line of the grid in workspace order:
 * fixed columns fill the grid row by row, fixed rows column by column,
 * so workspaces k * span to (k + 1) * span - 1 always make one row (fixed
 * columns) or one column (fixed rows).
 */
export function gridSpec(grid) {
    if (grid === null || typeof grid !== 'object')
        return {fixed: 'columns', span: clampColumns(grid)};
    const fixed = normalizeFixed(grid.fixed);
    const size = grid.span ?? (fixed === 'rows' ? grid.rows : grid.columns);
    return {fixed, span: fixed === 'rows' ? clampRows(size)
        : clampColumns(size)};
}

/**
 * The lines of `span` workspaces `count` workspaces need, at least 1.
 */
function linesFor(count, span) {
    const n = Number.isInteger(count) && count > 0 ? count : 1;
    return Math.max(1, Math.ceil(n / span));
}

/**
 * The shape of grid `grid` (gridSpec) for `count` workspaces, as
 * {vertical, rows, columns} in Mutter's terms: the fixed side is its
 * span, the other side the lines the count needs. Fixed rows set
 * `vertical`, which makes Mutter fill the grid column by column.
 */
export function gridShape(grid, count) {
    const {fixed, span} = gridSpec(grid);
    const lines = linesFor(count, span);
    return fixed === 'rows'
        ? {vertical: true, rows: span, columns: lines}
        : {vertical: false, rows: lines, columns: span};
}

/**
 * The rows a grid of `columns` columns needs for `count` workspaces, at
 * least 1.
 */
export function gridRows(count, columns) {
    return linesFor(count, clampColumns(columns));
}

/**
 * The arguments of override_workspace_layout for `mode`, as
 * {corner, vertical, rows, columns}, `corner` naming a Meta.DisplayCorner.
 *   - horizontal: DEFAULT_LAYOUT;
 *   - vertical: one column, rows -1, so GNOME Shell takes its vertical
 *     case;
 *   - grid: gridShape of `grid` (gridSpec) for `count` workspaces:
 *     fixed columns and the rows the count needs, filled row by row, or
 *     fixed rows and the columns the count needs, filled column by
 *     column. Both sides are numbers, never -1: -1 rows would make the
 *     Shell take the layout for a vertical one. The side that is not
 *     fixed follows the workspace count, so the caller writes the layout
 *     again when the count changes.
 */
export function overrideArgs(mode, grid, count) {
    switch (normalizeMode(mode)) {
    case 'vertical':
        return {corner: 'TOPLEFT', vertical: true, rows: -1, columns: 1};
    case 'grid': {
        const {vertical, rows, columns} = gridShape(grid, count);
        return {corner: 'TOPLEFT', vertical, rows, columns};
    }
    default:
        return {...DEFAULT_LAYOUT};
    }
}

/**
 * The `vertical_layout` the extension writes for `mode` and `fixed` (a
 * GRID_FIXED_KEY value): Mutter keeps it but exposes no property for it,
 * so a reader of the layout takes it from the keys.
 */
export function layoutVertical(mode, fixed) {
    return overrideArgs(mode, {fixed}, 1).vertical;
}

/** Whether two override_workspace_layout argument sets are equal. */
export function sameArgs(a, b) {
    return !!a && !!b && a.corner === b.corner && a.vertical === b.vertical
        && a.rows === b.rows && a.columns === b.columns;
}

/**
 * `layout` ({rows, columns, vertical}, as Mutter stores them) with -1
 * and 0 resolved for `count` workspaces, as
 * meta_workspace_manager_calc_workspace_layout does: no rows and no
 * columns gives a single row; a missing side is the count divided by
 * the other, rounded up; each side is at least 1.
 */
export function resolveLayout({rows = 1, columns = -1, vertical = false} = {},
    count = 1) {
    const n = Number.isInteger(count) && count > 0 ? count : 1;
    let r = Number.isInteger(rows) ? rows : -1;
    let c = Number.isInteger(columns) ? columns : -1;
    if (r <= 0 && c <= 0) c = n;
    if (r <= 0) r = Math.ceil(n / c);
    if (c <= 0) c = Math.ceil(n / r);
    return {rows: Math.max(1, r), columns: Math.max(1, c),
        vertical: !!vertical};
}

/**
 * The cell {row, col} of workspace `index` in a resolved layout, the
 * first workspace top left: rows are filled first, or columns first when
 * `vertical` is set. null when the index lies outside the grid.
 */
export function cellOf(index, {rows, columns, vertical}) {
    if (!Number.isInteger(index) || index < 0 || index >= rows * columns)
        return null;
    return vertical
        ? {row: index % rows, col: Math.floor(index / rows)}
        : {row: Math.floor(index / columns), col: index % columns};
}

/**
 * The 1-based cell {row, column} of workspace `index` in the layout that
 * `mode` and `fixed` (a GRID_FIXED_KEY value) give Mutter, in any mode:
 * row 1 along a horizontal row, column 1 down a vertical column. null for
 * an index that is not a whole number >= 0.
 *
 * `layout` is Mutter's ({rows, columns}, as the workspace manager gives
 * them), resolved for `count` workspaces and filled the way layoutVertical
 * says, so the cell is the one Mutter places the workspace in, the one
 * Ctrl+Alt+arrows walks. It is also the cell of its tile in the menu
 * (menuCells) except in a grid wider than MENU_GRID_COLUMNS_MAX columns,
 * which the menu cuts into bands stacked top to bottom: there a tile of a
 * later band sits on a lower menu row than its Mutter row. A workspace
 * past the grid's cells (a count the layout has not followed yet) extends
 * it along its last line, as in menuCells.
 */
export function workspaceCell({mode, fixed, layout, index, count} = {}) {
    if (!Number.isInteger(index) || index < 0) return null;
    const n = Number.isInteger(count) && count > index ? count : index + 1;
    const resolved = resolveLayout({...(layout ?? {}),
        vertical: layoutVertical(normalizeMode(mode), normalizeFixed(fixed))},
    n);
    const cell = gridCell(index, resolved);
    return {row: cell.row + 1, column: cell.col + 1};
}

/**
 * The cell {row, col} of workspace `index` (a whole number >= 0) in a
 * resolved layout, as cellOf gives it; a workspace past the grid's cells
 * (a count the layout has not followed yet) extends the grid along its
 * last line: further rows of a grid filled row by row, further columns
 * of one filled column by column.
 */
export function gridCell(index, resolved) {
    return cellOf(index, resolved) ?? (resolved.vertical
        ? {row: index % resolved.rows, col: Math.floor(index / resolved.rows)}
        : {row: Math.floor(index / resolved.columns),
            col: index % resolved.columns});
}

/** The workspace index in cell (row, col), -1 for an empty cell. */
function indexAt(row, col, {rows, columns, vertical}, count) {
    const i = vertical ? col * rows + row : row * columns + col;
    return i < count ? i : -1;
}

const _STEPS = {
    up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1],
};

/**
 * The workspace Mutter's get_neighbor gives from `index` in `direction`
 * ('up', 'down', 'left' or 'right') for `layout` and `count` workspaces:
 * the step stops at the edge of the grid, and a step onto an empty cell
 * stays on `index`. With `rtl`, left and right are swapped, as Mutter
 * swaps them for a right-to-left locale.
 */
export function neighborIndex(index, direction, layout, count, {rtl = false}
    = {}) {
    const resolved = resolveLayout(layout, count);
    const cell = cellOf(index, resolved);
    const step = _STEPS[direction];
    if (!cell || !step || index >= count) return index;
    const dc = rtl ? -step[1] : step[1];
    const row = Math.min(resolved.rows - 1, Math.max(0, cell.row + step[0]));
    const col = Math.min(resolved.columns - 1, Math.max(0, cell.col + dc));
    const i = indexAt(row, col, resolved, count);
    return i < 0 ? index : i;
}

const _OFFSETS = {
    up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
    up_left: [-1, -1], up_right: [1, -1],
    down_left: [-1, 1], down_right: [1, 1],
};

/** The names directionOffset knows, those of Meta.MotionDirection. */
export const DIRECTIONS = Object.keys(_OFFSETS);

/**
 * Where a switch in `direction` (a lowercase Meta.MotionDirection name)
 * brings the next workspace, as {dx, dy} in -1..1: right and down are
 * positive. Mutter already mirrors the direction for a right-to-left
 * locale, so the offset is taken as it is. null for an unknown name.
 */
export function directionOffset(direction) {
    const o = _OFFSETS[direction];
    return o ? {dx: o[0], dy: o[1]} : null;
}

/**
 * The position {x, y} of the second workspace of a switch animation
 * relative to the first, the first one at (0, 0).
 *
 * `offset` is directionOffset() of the switch; `fromFirst` tells whether
 * the first of the pair is the workspace left. Each step is a monitor
 * size plus `spacing`; a vertical step is shortened by `panelShift`, the
 * height of the top bar on the primary monitor, as GNOME Shell does for
 * its vertical layout so that no gap shows under the bar while it
 * slides.
 */
export function pairOffset(offset, fromFirst, {width, height, spacing = 0,
    panelShift = 0}) {
    const sign = fromFirst ? 1 : -1;
    const x = offset.dx * (width + spacing);
    const y = offset.dy * (height + spacing - panelShift);
    return {x: sign * x || 0, y: sign * y || 0};
}

/**
 * The container position at progress `p` of a pair whose second
 * workspace sits at `v` ({x, y}): progress 0 shows the first one, 1 the
 * second, in between a straight line from one to the other.
 */
export function containerAt(p, v) {
    return {x: -Math.round(p * v.x) || 0, y: -Math.round(p * v.y) || 0};
}

/**
 * The progress a container at `pos` stands for, the inverse of
 * containerAt (projected on the line, so a rounded position gives back
 * its progress); 0 when `v` is null.
 */
export function progressAt(pos, v) {
    const len2 = v.x * v.x + v.y * v.y;
    if (!len2) return 0;
    // 0 - x rather than -x: progress 0 is 0, never -0.
    return 0 - (pos.x * v.x + pos.y * v.y) / len2;
}

/** Tiles per line of the menu when the layout is a single row. */
export const MENU_ROW_MAX = 6;
/** Tiles per column of the menu when the layout is a single column. */
export const MENU_COLUMN_MAX = 10;
/** Columns of a grid the menu draws side by side: the most fixed ones. */
export const MENU_GRID_COLUMNS_MAX = GRID_COLUMNS_MAX;

/**
 * Where the workspaces indicator's menu draws the tile of each of
 * `count` workspaces for `layout` ({rows, columns, vertical}: the rows
 * and columns as the workspace manager gives them, `vertical` as
 * layoutVertical gives it): [{index, row, col}], index 0 first.
 *
 * A layout with explicit rows and columns (a grid, even one whose
 * workspaces fill a single row or column) is drawn as Mutter holds it:
 * rows first, or columns first when `vertical` is set; a workspace past
 * the grid's cells (a count the layout has not followed yet) extends it
 * along its last line. A grid wider than MENU_GRID_COLUMNS_MAX columns
 * (fixed rows, whose columns follow the count) is cut into bands of that
 * many columns, stacked top to bottom with the grid's rows each, so that
 * the menu stays as wide as a grid of fixed columns can be.
 * A strip that grows with the count wraps so that it still fits on
 * screen: a single row whose columns are open-ended (columns <= 0,
 * GNOME's default) every MENU_ROW_MAX tiles, a single column whose rows
 * are open-ended every MENU_COLUMN_MAX; the reading order stays the
 * order of the workspaces.
 */
export function menuCells(layout, count) {
    const n = Number.isInteger(count) && count > 0 ? count : 0;
    const raw = layout ?? {};
    const resolved = resolveLayout(raw, Math.max(1, n));
    const openColumns = !(Number.isInteger(raw.columns) && raw.columns > 0);
    const openRows = !(Number.isInteger(raw.rows) && raw.rows > 0);
    const out = [];
    for (let i = 0; i < n; i++) {
        let cell;
        if (resolved.rows === 1 && openColumns)
            cell = {row: Math.floor(i / MENU_ROW_MAX), col: i % MENU_ROW_MAX};
        else if (resolved.columns === 1 && openRows)
            cell = {row: i % MENU_COLUMN_MAX,
                col: Math.floor(i / MENU_COLUMN_MAX)};
        else
            cell = cellOf(i, resolved) ?? (resolved.vertical
                ? {row: i % resolved.rows, col: Math.floor(i / resolved.rows)}
                : {row: Math.floor(i / resolved.columns),
                    col: i % resolved.columns});
        out.push({index: i, ...cell});
    }
    if (!out.some(c => c.col >= MENU_GRID_COLUMNS_MAX)) return out;
    const bandRows = Math.max(...out.map(c => c.row)) + 1;
    return out.map(({index, row, col}) => ({index,
        row: Math.floor(col / MENU_GRID_COLUMNS_MAX) * bandRows + row,
        col: col % MENU_GRID_COLUMNS_MAX}));
}

/**
 * The fixed grid the preferences offer for `grid` (gridSpec), as {rows,
 * columns}: the fixed side is its span, the other side enough lines for
 * `numWorkspaces`, at least 2, and no more than MAX_WORKSPACES allows.
 */
export function fixedGrid(grid, numWorkspaces) {
    const {fixed, span} = gridSpec(grid);
    const lines = Math.min(Math.max(2, linesFor(numWorkspaces, span)),
        Math.floor(MAX_WORKSPACES / span));
    return fixed === 'rows' ? {rows: span, columns: lines}
        : {rows: lines, columns: span};
}

/** The rows of fixedGrid for `columns` fixed columns. */
export function fixedGridRows(numWorkspaces, columns) {
    return fixedGrid(columns, numWorkspaces).rows;
}

/**
 * What the preferences show for the layout, from the keys (`mode`,
 * `fixed`, `rows`, `columns`) and GNOME's settings:
 *   - `fixed` (normalizeFixed) and `span`, the size of the fixed side;
 *   - `rows` and `columns`: the fixed grid the button offers (fixedGrid);
 *   - `gridRows` and `gridColumns`: the grid the current fixed count
 *     fills (gridShape);
 *   - `showGrid` (grid only: the fixed side and its size), `showFixed`
 *     (grid with dynamic workspaces: the note and its button) and
 *     `showDynamic` (grid with a fixed count: the way back). `dynamic`
 *     is null when GNOME's settings are not installed, which hides both
 *     rows.
 */
export function layoutPrefsState({mode, fixed, rows, columns, dynamic,
    numWorkspaces}) {
    const grid = normalizeMode(mode) === 'grid';
    const spec = gridSpec({fixed, rows, columns});
    const offered = fixedGrid(spec, numWorkspaces);
    const now = gridShape(spec, numWorkspaces);
    const known = typeof dynamic === 'boolean';
    return {
        fixed: spec.fixed,
        span: spec.span,
        rows: offered.rows,
        columns: offered.columns,
        gridRows: now.rows,
        gridColumns: now.columns,
        showGrid: grid,
        showFixed: grid && known && dynamic,
        showDynamic: grid && known && !dynamic,
    };
}

/**
 * Switches GNOME to `rows` x `columns` fixed workspaces: num-workspaces
 * of `wmPrefs` (org.gnome.desktop.wm.preferences) first, so that Mutter
 * finds the count in place when dynamic-workspaces of `mutter`
 * (org.gnome.mutter) turns off. Called by an explicit click only.
 */
export function useFixedGrid(wmPrefs, mutter, rows, columns) {
    wmPrefs.set_int('num-workspaces', Math.min(MAX_WORKSPACES,
        rows * columns));
    mutter.set_boolean('dynamic-workspaces', false);
}

/**
 * GNOME Shell's MIN_NUM_WORKSPACES (ui/windowManager.js, not exported):
 * dynamic workspaces never go below this count.
 */
export const GNOME_MIN_WORKSPACES = 2;

/**
 * What the grid's dynamic workspace policy does to the workspace count,
 * as {append, removeIndices}: `append` workspaces to add at the end,
 * then the indices to remove, highest first.
 *
 * `empty` is GNOME's emptiness array (ui/windowManager.js,
 * WorkspaceTracker._checkWorkspaces, before it marks the active
 * workspace): an entry `false` is a used workspace, any other value an
 * empty one; it may run one entry past `count` for a startup sequence on
 * workspace `count`, as GNOME's does.
 *
 * `span` is the length S of a line of the grid in workspace order
 * (gridSpec): its columns when the columns are fixed, the lines being
 * rows, its rows when the rows are fixed, the lines being columns. With
 * `usedLines` the lines up to the last used workspace (1 when none), the
 * count kept is (usedLines + 1) * S: the used lines stay full and one
 * empty line follows them, a row below or a column on the right, so a
 * step from a used workspace always lands on a workspace, and a step
 * towards the next line reaches the empty one. The count is at least
 * `min`, at most `max`, and never cuts a used workspace.
 *
 * `active` sizes nothing, as in GNOME's check, which marks the active
 * workspace used only after it has decided what to append: it is only
 * kept (the count is at least `active` + 1). Standing in the empty line
 * therefore adds no line after it, and a step further from there stays
 * put; a window opened there makes the line used, which adds one.
 *
 * `fixed` is the fixed side (gridSpec). With fixed rows, a count kept
 * for the active workspace is rounded up to whole columns, within `max`:
 * Mutter stores its grid row by row, and its switch sound
 * (workspace_switch_sound) looks for the target among the first `count`
 * cells only, which a ragged last column leaves out of reach. A ragged
 * last row puts its empty cells after every workspace, so fixed columns
 * keep `active` + 1 as is.
 *
 * An empty workspace inside that count is never removed, so this plan
 * moves no workspace to another index; workspaces past it are removed
 * from the end, which leaves the indices below them as they are.
 */
export function gridWorkspacePlan({empty = [], count, active = -1,
    span, fixed = 'columns', min = GNOME_MIN_WORKSPACES,
    max = MAX_WORKSPACES} = {}) {
    const s = clampSide(span, Math.min(GRID_COLUMNS_MIN, GRID_ROWS_MIN),
        Math.max(GRID_COLUMNS_MAX, GRID_ROWS_MAX), GRID_COLUMNS_DEFAULT);
    const n = Number.isInteger(count) && count >= 0 ? count : empty.length;
    let lastUsed = -1;
    for (let i = 0; i < empty.length; i++)
        if (empty[i] === false) lastUsed = i;
    const usedLines = lastUsed < 0 ? 1 : Math.floor(lastUsed / s) + 1;
    const target = Math.min(max, Math.max(min, (usedLines + 1) * s));
    let kept = Number.isInteger(active) && active >= 0 && active < n
        ? active + 1 : 0;
    if (kept && normalizeFixed(fixed) === 'rows')
        kept = Math.max(kept, Math.min(max, Math.ceil(kept / s) * s));
    const keep = Math.max(target, lastUsed + 1, kept);
    const removeIndices = [];
    for (let i = n - 1; i >= keep; i--) removeIndices.push(i);
    return {append: Math.max(0, keep - n), removeIndices};
}
