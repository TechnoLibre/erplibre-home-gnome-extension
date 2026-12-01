/**
 * Pure helpers of the terminals indicator for the workspaces' names: no
 * gi:// import, so node unit tests load them as they are.
 *
 * The names are `workspace-names` of org.gnome.desktop.wm.preferences, a
 * string array indexed by workspace index (0 = the first workspace), the
 * key GNOME itself reads: Mutter, the overview and the Workspace
 * Indicator extension show the same names. '' or a missing entry means
 * unnamed.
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
 * The name shown for workspace `index`: the stored one, else
 * "Workspace N", N counted from 1 as GNOME counts them.
 */
export function nameFor(names, index) {
    const own = _entry(names, index);
    if (own) return own;
    const n = Number.isInteger(index) && index >= 0 ? index + 1 : 1;
    return _('Workspace {n}').replace('{n}', String(n));
}
