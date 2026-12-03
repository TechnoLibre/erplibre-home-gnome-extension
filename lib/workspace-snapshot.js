/**
 * What the workspaces look like from outside the Shell: the answer of
 * the D-Bus method GetWorkspaces (CONTRACT.md), and the label the
 * workspaces indicator shows in the top bar. Pure helpers, no gi://
 * import, so node unit tests load them as they are; extension.js reads
 * the keys and the workspace manager and hands their values in.
 */

import {_} from './i18n.js';
import {MAX_TILE_LABEL, MAX_WORKSPACE_LABEL, colorFor, nameFor, storedName,
    truncateTo} from './workspaces.js';
import {GRID_FIXED_KEY, GRID_SHOW_COLUMN_KEY, GRID_SHOW_LINE_KEY,
    LAYOUT_KEY, gridCell, layoutVertical, normalizeFixed, normalizeMode,
    resolveLayout, workspaceCell} from './workspace-layout.js';
import {fill} from './terminal-model.js';

/**
 * The short text naming `cell` (a workspaceCell result) by the numbers
 * `row` and `column` ask for: « R2C3 » for both, « R2 » for the row,
 * « C3 » for the column, translated (French « L2C3 », « L2 »); '' for
 * neither or a null cell.
 */
export function cellText(cell, {row = false, column = false} = {}) {
    if (!cell) return '';
    if (row && column)
        return fill(_('R{row}C{column}'), cell);
    if (row) return fill(_('R{row}'), cell);
    if (column) return fill(_('C{column}'), cell);
    return '';
}

/**
 * `name` preceded by `place` (a cellText result), as in « R2 · Mail »;
 * `name` alone when `place` is empty. With `max`, the whole text is at
 * most `max` characters: the prefix is never cut, the name is cut to the
 * room it leaves (truncateTo, '…' last). The exception is a prefix
 * whose « place · » alone takes `max` characters or more: it still shows
 * whole, followed by '…' at least, and the text is then longer than
 * `max`. Without `max`, nothing is cut.
 */
export function withCellPrefix(name, place, max = Infinity) {
    const head = place ? `${place} · ` : '';
    const text = typeof name === 'string' ? name : '';
    if (!Number.isFinite(max)) return `${head}${text}`;
    return `${head}${truncateTo(text, max - [...head].length)}`;
}

/**
 * The text of the menu tile of workspace `index`, `place` (a cellText
 * result) before it, at most MAX_TILE_LABEL characters (withCellPrefix).
 * A workspace with a stored name shows that name, cut to the room the
 * prefix leaves. One without shows, after a prefix, its number from 1
 * alone (« R1 · 3 »): its default name cut to that room ends alike on
 * every tile of the row (« L1 · Espace d… »), the number cut away.
 * Without a prefix it shows its default name (nameFor).
 */
export function tileText(names, index, place) {
    const n = Number.isInteger(index) && index >= 0 ? index + 1 : 1;
    const name = storedName(names, index)
        || (place ? String(n) : nameFor(names, index));
    return withCellPrefix(name, place, MAX_TILE_LABEL);
}

/**
 * A function of a workspace index giving the prefix cellText writes
 * before its name: its row when `showRow` is set, its column when
 * `showColumn` is, both in one, from workspaceCell; '' for every index
 * outside the grid mode or with both off. `layout` is Mutter's {rows,
 * columns}, `count` the number of workspaces.
 */
export function prefixOf({mode, fixed, layout, count, showRow = false,
    showColumn = false} = {}) {
    if (normalizeMode(mode) !== 'grid' || (!showRow && !showColumn))
        return () => '';
    return index => cellText(workspaceCell({mode, fixed, layout, index,
        count}), {row: !!showRow, column: !!showColumn});
}

/**
 * prefixOf for the current state of the Shell: the mode, the fixed side
 * and both switches read from `settings` (this extension's), Mutter's
 * layout_rows, layout_columns and workspace count from `wsMgr` (the
 * workspace manager). The function gives '' for every index without
 * `settings`, with both switches off, or when a read throws.
 */
export function currentPrefixOf(settings, wsMgr) {
    const none = () => '';
    try {
        if (!settings) return none;
        const showRow = settings.get_boolean(GRID_SHOW_LINE_KEY);
        const showColumn = settings.get_boolean(GRID_SHOW_COLUMN_KEY);
        if (!showRow && !showColumn) return none;
        return prefixOf({mode: settings.get_string(LAYOUT_KEY),
            fixed: settings.get_string(GRID_FIXED_KEY),
            layout: {rows: wsMgr?.layout_rows ?? 1,
                columns: wsMgr?.layout_columns ?? -1},
            count: wsMgr?.get_n_workspaces?.() ?? wsMgr?.n_workspaces ?? 1,
            showRow, showColumn});
    } catch (_e) {
        return none;
    }
}

/**
 * The text naming the place of workspace `cell` (a workspaceCell result)
 * by the layout `mode`: its row and column in the grid (« R2C3 »), its
 * column along a horizontal row (« C3 »), its row down a vertical column
 * (« R3 »), translated as cellText.
 */
export function placeText(mode, cell) {
    switch (normalizeMode(mode)) {
    case 'grid': return cellText(cell, {row: true, column: true});
    case 'vertical': return cellText(cell, {row: true});
    default: return cellText(cell, {column: true});
    }
}

/**
 * The top-bar label of workspace `index`: its name (nameFor) preceded by
 * its row, its column or both (prefixOf) when `showRow` or `showColumn`
 * is set and `mode` is the grid, the whole at most MAX_WORKSPACE_LABEL
 * characters (withCellPrefix): the prefix always shows, the name is cut
 * to the room it leaves. `layout` is Mutter's {rows, columns}, `count`
 * the number of workspaces.
 */
export function workspaceLabel({names, index, mode, fixed, layout, count,
    showRow, showColumn}) {
    return withCellPrefix(nameFor(names, index),
        prefixOf({mode, fixed, layout, count, showRow, showColumn})(index),
        MAX_WORKSPACE_LABEL);
}

/**
 * The answer of GetWorkspaces, built from the values the extension
 * reads:
 *   - `names`: `workspace-names` of org.gnome.desktop.wm.preferences;
 *   - `colors`: this extension's `workspace-colors`;
 *   - `active`, `count`: the workspace manager's active index and
 *     number of workspaces, a count below 1 read as 1;
 *   - `mode`, `fixed`, `showRow`, `showColumn`: the keys
 *     `workspace-layout`, `workspace-grid-fixed`,
 *     `workspace-grid-show-line` and `workspace-grid-show-column`;
 *   - `layout`: Mutter's {rows, columns}, -1 for "as many as needed";
 *   - `dynamic`: `dynamic-workspaces` of org.gnome.mutter.
 *
 * It is {active, count, workspaces, layout, dynamic}. Each workspace is
 * {index, name, color, label, row, col, place}: `name` as nameFor shows
 * it, `color` the `#rrggbb` it is drawn in or '' for the theme's
 * (colorFor), `label` the top-bar label (workspaceLabel), `row` and
 * `col` its 0-based cell in Mutter's grid, the one Ctrl+Alt+arrows walks
 * (a workspace past the grid extends it, gridCell), `place` that cell
 * named by the mode (placeText), whatever `showRow` and `showColumn`.
 * `layout` is {mode, fixed, rows, columns, vertical}: the normalised
 * mode, the fixed side in the grid mode and '' otherwise, the rows and
 * columns resolved for `count`, and whether Mutter fills the grid column
 * by column.
 */
export function workspacesSnapshot({names = [], colors = [], active = 0,
    count = 1, mode, fixed, showRow = false, showColumn = false,
    layout = {}, dynamic = false} = {}) {
    const n = Number.isInteger(count) && count > 0 ? count : 1;
    const m = normalizeMode(mode);
    const side = normalizeFixed(fixed);
    const vertical = layoutVertical(m, side);
    const resolved = resolveLayout({rows: layout?.rows,
        columns: layout?.columns, vertical}, n);
    const workspaces = [];
    for (let index = 0; index < n; index++) {
        const {row, col} = gridCell(index, resolved);
        workspaces.push({
            index,
            name: nameFor(names, index),
            color: colorFor(colors, index),
            label: workspaceLabel({names, index, mode: m, fixed: side,
                layout, count: n, showRow, showColumn}),
            row,
            col,
            place: placeText(m, {row: row + 1, column: col + 1}),
        });
    }
    return {
        active: Number.isInteger(active) ? active : 0,
        count: n,
        workspaces,
        layout: {mode: m, fixed: m === 'grid' ? side : '',
            rows: resolved.rows, columns: resolved.columns,
            vertical: resolved.vertical},
        dynamic: !!dynamic,
    };
}
