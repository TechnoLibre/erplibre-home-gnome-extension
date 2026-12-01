/**
 * What the workspaces look like from outside the Shell: the answer of
 * the D-Bus method GetWorkspaces (CONTRACT.md), and the label the
 * workspaces indicator shows in the top bar. Pure helpers, no gi://
 * import, so node unit tests load them as they are; extension.js reads
 * the keys and the workspace manager and hands their values in.
 */

import {_} from './i18n.js';
import {colorFor, nameFor, truncateLabel} from './workspaces.js';
import {fixedLine, gridCell, layoutVertical, normalizeFixed, normalizeMode,
    resolveLayout} from './workspace-layout.js';
import {fill} from './terminal-model.js';

/**
 * `name` preceded by the line `at` (a fixedLine result) names: « R2 · »
 * for row 2 of fixed rows, « C2 · » for column 2 of fixed columns;
 * `name` as it is when `at` is null.
 */
export function withLinePrefix(name, at) {
    if (!at) return name;
    return fill(at.fixed === 'rows' ? _('R{n} · {name}')
        : _('C{n} · {name}'), {n: at.line, name});
}

/**
 * The top-bar label of workspace `index`: its name (nameFor) cut to
 * MAX_WORKSPACE_LABEL, preceded by its line along the fixed side
 * (withLinePrefix) when `showLine` is set and `mode` is the grid. The
 * prefix goes before the cut name, so it always shows. `layout` is
 * Mutter's {rows, columns}, `count` the number of workspaces.
 */
export function workspaceLabel({names, index, mode, fixed, layout, count,
    showLine}) {
    const name = truncateLabel(nameFor(names, index));
    if (!showLine) return name;
    return withLinePrefix(name, fixedLine({mode, fixed, layout, index,
        count}));
}

/**
 * The answer of GetWorkspaces, built from the values the extension
 * reads:
 *   - `names`: `workspace-names` of org.gnome.desktop.wm.preferences;
 *   - `colors`: this extension's `workspace-colors`;
 *   - `active`, `count`: the workspace manager's active index and
 *     number of workspaces, a count below 1 read as 1;
 *   - `mode`, `fixed`, `showLine`: the keys `workspace-layout`,
 *     `workspace-grid-fixed` and `workspace-grid-show-line`;
 *   - `layout`: Mutter's {rows, columns}, -1 for "as many as needed";
 *   - `dynamic`: `dynamic-workspaces` of org.gnome.mutter.
 *
 * It is {active, count, workspaces, layout, dynamic}. Each workspace is
 * {index, name, color, label, row, col}: `name` as nameFor shows it,
 * `color` the `#rrggbb` it is drawn in or '' for the theme's (colorFor),
 * `label` the top-bar label (workspaceLabel), `row` and `col` its
 * 0-based cell in Mutter's grid, the one Ctrl+Alt+arrows walks (a
 * workspace past the grid extends it, gridCell). `layout` is {mode,
 * fixed, rows, columns, vertical}: the normalised mode, the fixed side
 * in the grid mode and '' otherwise, the rows and columns resolved for
 * `count`, and whether Mutter fills the grid column by column.
 */
export function workspacesSnapshot({names = [], colors = [], active = 0,
    count = 1, mode, fixed, showLine = false, layout = {},
    dynamic = false} = {}) {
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
                layout, count: n, showLine: !!showLine}),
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
