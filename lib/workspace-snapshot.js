/**
 * What the workspaces look like from outside the Shell: the answer of
 * the D-Bus method GetWorkspaces (CONTRACT.md). Pure helpers, no gi://
 * import, so node unit tests load them as they are; extension.js reads
 * the keys and the workspace manager and hands their values in.
 */

import {colorFor, nameFor, truncateLabel} from './workspaces.js';
import {gridCell, layoutVertical, normalizeFixed, normalizeMode,
    resolveLayout} from './workspace-layout.js';

/**
 * The answer of GetWorkspaces, built from the values the extension
 * reads:
 *   - `names`: `workspace-names` of org.gnome.desktop.wm.preferences;
 *   - `colors`: this extension's `workspace-colors`;
 *   - `active`, `count`: the workspace manager's active index and
 *     number of workspaces, a count below 1 read as 1;
 *   - `mode`, `fixed`: the keys `workspace-layout` and
 *     `workspace-grid-fixed`;
 *   - `layout`: Mutter's {rows, columns}, -1 for "as many as needed";
 *   - `dynamic`: `dynamic-workspaces` of org.gnome.mutter.
 *
 * It is {active, count, workspaces, layout, dynamic}. Each workspace is
 * {index, name, color, label, row, col}: `name` as nameFor shows it,
 * `color` the `#rrggbb` it is drawn in or '' for the theme's (colorFor),
 * `label` the top-bar label (the name cut to MAX_WORKSPACE_LABEL,
 * truncateLabel), `row` and `col` its
 * 0-based cell in Mutter's grid, the one Ctrl+Alt+arrows walks (a
 * workspace past the grid extends it, gridCell). `layout` is {mode,
 * fixed, rows, columns, vertical}: the normalised mode, the fixed side
 * in the grid mode and '' otherwise, the rows and columns resolved for
 * `count`, and whether Mutter fills the grid column by column.
 */
export function workspacesSnapshot({names = [], colors = [], active = 0,
    count = 1, mode, fixed, layout = {}, dynamic = false} = {}) {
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
            label: truncateLabel(nameFor(names, index)),
            row,
            col,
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
