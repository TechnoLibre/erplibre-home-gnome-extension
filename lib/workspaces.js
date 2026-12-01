/**
 * Pure helpers of the workspaces indicator (indicators/workspaces.js), of
 * its preferences group and of the terminals indicator: no gi:// import,
 * so node unit tests load them as they are.
 *
 * Two string arrays hold the workspaces' identity, both indexed by
 * workspace index (0 = the first workspace):
 *   - `workspace-names` of org.gnome.desktop.wm.preferences, the key GNOME
 *     itself reads: Mutter, the overview and the Workspace Indicator
 *     extension show the same names. '' or a missing entry means unnamed.
 *   - `workspace-colors` of this extension's schema, one entry per
 *     workspace: `#rrggbb`, NO_COLOR for the theme's colour, and '' (or
 *     a missing or invalid entry) for the automatic colour, the palette
 *     taken in workspace order (autoColor). It is not part of SCHEMA_KEYS
 *     (lib/settings.js): the colours belong to the machine, as the names
 *     do.
 */

import {_} from './i18n.js';

/** The GSettings schema and key GNOME keeps the workspace names in. */
export const WM_PREFS_SCHEMA = 'org.gnome.desktop.wm.preferences';
export const NAMES_KEY = 'workspace-names';

/**
 * A Gio.Settings of `schemaId` made through `gio` (the Gio module, passed
 * in so this file keeps no gi:// import), null when the schema is not
 * installed. The schema is looked up in the default source first:
 * `new Gio.Settings({schema_id})` on a missing schema aborts the process
 * from inside GIO, which no try/catch intercepts.
 */
export function systemSettings(gio, schemaId) {
    const schema = gio?.SettingsSchemaSource?.get_default?.()
        ?.lookup(schemaId, true) ?? null;
    return schema ? new gio.Settings({settings_schema: schema}) : null;
}

/** This extension's key for the workspace colours. */
export const COLORS_KEY = 'workspace-colors';

/**
 * The `workspace-colors` entry that asks for no colour: the workspace
 * keeps the theme's text colour instead of an automatic one.
 */
export const NO_COLOR = 'none';

/** Longest label shown in the top bar, ellipsis included. */
export const MAX_WORKSPACE_LABEL = 32;

/** Mutter's hard limit on the number of workspaces. */
export const MAX_WORKSPACES = 36;

/**
 * Colours offered by the indicator's menu. They are the light shades of
 * the GNOME palette, readable on the dark top bar. `name` goes through
 * _() at the call site, so it stays a plain English literal here.
 */
export const WORKSPACE_PALETTE = [
    {name: 'Blue', color: '#62a0ea'},
    {name: 'Green', color: '#57e389'},
    {name: 'Yellow', color: '#f8e45c'},
    {name: 'Orange', color: '#ffa348'},
    {name: 'Red', color: '#f66151'},
    {name: 'Purple', color: '#c061cb'},
    {name: 'Brown', color: '#cdab8f'},
    {name: 'White', color: '#ffffff'},
];

const _isIndex = i => Number.isInteger(i) && i >= 0 && i < MAX_WORKSPACES;

/**
 * Entry `index` of `list` trimmed, '' when `list` is not an array, the
 * index is out of it or the entry is not a string.
 */
function _entry(list, index) {
    if (!Array.isArray(list) || !Number.isInteger(index) || index < 0)
        return '';
    const v = list[index];
    return typeof v === 'string' ? v.trim() : '';
}

/**
 * A copy of `list` with entry `index` set to `value`: entries up to
 * `index` are padded with '' as Mutter pads them
 * (meta_prefs_change_workspace_name), and the trailing '' entries are
 * dropped, since a missing entry and '' both mean "unset". Entries that
 * are not strings become ''. An index outside 0..MAX_WORKSPACES - 1
 * leaves the list as it is (trailing '' dropped).
 */
function _withEntry(list, index, value) {
    const out = (Array.isArray(list) ? list : [])
        .map(v => (typeof v === 'string' ? v : ''));
    if (_isIndex(index)) {
        while (out.length <= index) out.push('');
        out[index] = value;
    }
    while (out.length && out.at(-1).trim() === '') out.pop();
    return out;
}

/** The name stored for workspace `index`, trimmed; '' when unnamed. */
export function storedName(names, index) {
    return _entry(names, index);
}

/**
 * The name shown for workspace `index`: the stored one, else
 * "Workspace N", N counted from 1 as GNOME counts them.
 */
export function nameFor(names, index) {
    const own = _entry(names, index);
    if (own) return own;
    const n = Number.isInteger(index) && index >= 0 ? index + 1 : 1;
    return _('Workspace {n}').replace('{n}', String(n));
}

/**
 * `names` with workspace `index` renamed to `name` trimmed; '' (or a
 * blank name) returns it to the default name. See _withEntry for the
 * padding and the trimming.
 */
export function withName(names, index, name) {
    return _withEntry(names, index,
        typeof name === 'string' ? name.trim() : '');
}

/**
 * Keeps one name entry of the preferences in step with the stored names
 * without dropping text typed and not applied yet. `sync(stored, text)`
 * gives the text the entry must take, or null to leave it as it is: once
 * the entry shows a stored name, a text that differs from it is a pending
 * edit and stays, whatever the key becomes. `applied()` ends the edit, so
 * the next sync shows the stored name again.
 */
export function nameEntrySync() {
    let shown = null;
    return {
        sync(stored, text) {
            if (shown !== null && text !== shown) return null;
            shown = stored;
            return text === stored ? null : stored;
        },
        applied() {
            shown = null;
        },
    };
}

/**
 * `value` as a lowercase `#rrggbb`, or '' when it is not a colour: a
 * `#rgb` short form is expanded, surrounding white space is ignored, and
 * anything else (a colour name, `rgb()`, an alpha channel, NO_COLOR)
 * gives ''. Every style helper below takes '' as the theme's colour, so
 * nothing but `#rrggbb` reaches the CSS parser.
 */
export function normalizeColor(value) {
    if (typeof value !== 'string') return '';
    const v = value.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(v)) return v;
    if (/^#[0-9a-f]{3}$/.test(v))
        return `#${[...v.slice(1)].map(c => c + c).join('')}`;
    return '';
}

/**
 * The automatic colour of workspace `index`: the palette taken in order
 * and started over past its end, so workspace 1 gets the first colour.
 * An index that is not a natural number gets the first colour.
 */
export function autoColor(index) {
    const i = Number.isInteger(index) && index >= 0 ? index : 0;
    return WORKSPACE_PALETTE[i % WORKSPACE_PALETTE.length].color;
}

/**
 * The choice stored for workspace `index`: a lowercase `#rrggbb`,
 * NO_COLOR, or '' for automatic, which a missing or invalid entry is
 * too. NO_COLOR is recognised whatever its case and surrounding space.
 */
export function storedColor(colors, index) {
    const v = _entry(colors, index);
    return v.toLowerCase() === NO_COLOR ? NO_COLOR : normalizeColor(v);
}

/**
 * The colour workspace `index` is drawn in: its own `#rrggbb`, its
 * automatic one (autoColor) when it has none, '' (the theme's) when
 * NO_COLOR is stored.
 */
export function colorFor(colors, index) {
    const own = storedColor(colors, index);
    if (own === NO_COLOR) return '';
    return own || autoColor(index);
}

/**
 * Whether `color` (normalised) is a colour of WORKSPACE_PALETTE; false
 * for '' and NO_COLOR.
 */
export function isPaletteColor(color) {
    const c = normalizeColor(color);
    return c !== '' && WORKSPACE_PALETTE.some(p => p.color === c);
}

/**
 * `colors` with workspace `index` set to `color`: a colour normalised,
 * NO_COLOR as it is, and '' or anything invalid returns the workspace to
 * its automatic colour. Padded and trimmed as withName, so the trailing
 * automatic entries are dropped and a trailing NO_COLOR stays.
 */
export function withColor(colors, index, color) {
    const none = typeof color === 'string'
        && color.trim().toLowerCase() === NO_COLOR;
    return _withEntry(colors, index, none ? NO_COLOR : normalizeColor(color));
}

/** `text` cut to `max` characters, the last being '…'. */
function _truncate(text, max) {
    const chars = [...(typeof text === 'string' ? text : '')];
    if (chars.length <= max) return chars.join('');
    return `${chars.slice(0, max - 1).join('')}…`;
}

/** `text` cut to MAX_WORKSPACE_LABEL characters, the last being '…'. */
export function truncateLabel(text) {
    return _truncate(text, MAX_WORKSPACE_LABEL);
}

/**
 * The St style of the top-bar label: bold, and coloured when `color`
 * normalises to a colour. The colour is normalised here too, so that
 * nothing other than `#rrggbb` reaches the CSS parser. It carries no
 * padding: the gap to the neighbouring buttons is the button's, from
 * panel-icon-spacing.
 */
export function labelStyle(color) {
    const c = normalizeColor(color);
    const base = 'font-weight: bold;';
    return c ? `${base} color: ${c};` : base;
}

/** Longest name shown on a tile of the menu, ellipsis included. */
export const MAX_TILE_LABEL = 14;

/** `text` cut to MAX_TILE_LABEL characters, the last being '…'. */
export function truncateTileLabel(text) {
    return _truncate(text, MAX_TILE_LABEL);
}

/**
 * The St style of a workspace tile of the menu: framed in `color`
 * normalised (a light grey for the theme's), and for the active
 * workspace filled with that colour, translucent, in bold. Only a
 * normalised colour reaches the CSS parser.
 */
export function tileStyle(color, active) {
    const c = normalizeColor(color);
    const parts = ['min-width: 64px;', 'padding: 6px 10px;', 'margin: 2px;',
        'border-radius: 6px;',
        `border: 2px solid ${c || 'rgba(255, 255, 255, 0.3)'};`];
    if (active) {
        const fill = c
            ? `rgba(${[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))
                .join(', ')}, 0.35)`
            : 'rgba(255, 255, 255, 0.2)';
        parts.push(`background-color: ${fill};`, 'font-weight: bold;');
    }
    return parts.join(' ');
}

/** The St style of a ● swatch: `color` normalised, '' for the theme's. */
export function swatchStyle(color) {
    const c = normalizeColor(color);
    return c ? `color: ${c};` : '';
}

/**
 * How many workspaces the preferences list: prefs run outside the Shell
 * and cannot see its workspace manager, so this is the largest of
 * `numWorkspaces` (num-workspaces of org.gnome.desktop.wm.preferences),
 * the length of the stored names and colours, and `minimum`, bounded by
 * MAX_WORKSPACES. With dynamic workspaces `num-workspaces` does not follow
 * the open count, so a workspace past all of these gets no row; the
 * indicator's dialog names it.
 */
export function prefsWorkspaceCount(numWorkspaces, names, colors,
    minimum = 4) {
    const len = l => (Array.isArray(l) ? l.length : 0);
    const n = Number.isInteger(numWorkspaces) ? numWorkspaces : 0;
    return Math.min(MAX_WORKSPACES,
        Math.max(minimum, n, len(names), len(colors)));
}

/**
 * A Gdk.RGBA-like object (`red`, `green`, `blue` from 0 to 1) as
 * `#rrggbb`, the alpha channel dropped. A component out of range is
 * clamped; one that is not a finite number counts as 0.
 */
export function rgbaToHex({red, green, blue} = {}) {
    const byte = x => {
        const n = Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
        return Math.round(n * 255).toString(16).padStart(2, '0');
    };
    return `#${byte(red)}${byte(green)}${byte(blue)}`;
}
