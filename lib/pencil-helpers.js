/**
 * Pure helpers used by the pencil indicator and the preferences. Kept
 * outside the GJS try-block in indicators/pencil.js so node-only unit
 * tests and the preferences process import them without the Shell
 * modules.
 */

import {uuid4} from './settings.js';

/** The entry's label, else the last component of its path. */
export function resolveLabel(entry) {
    if (entry?.label && entry.label.trim() !== '') return entry.label;
    const path = entry?.path || '';
    if (path === '/') return '/';
    const trimmed = path.replace(/\/+$/, '');
    const idx = trimmed.lastIndexOf('/');
    return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

/** A new entry of the `paths` setting: a fresh id, `claude --resume`. */
export function defaultPathEntry({label = '', path = '', default_cmd} = {}) {
    return {
        id: uuid4(),
        label,
        path,
        default_cmd: default_cmd || 'claude --resume',
    };
}

/** Strip a single trailing slash so '/a' and '/a/' compare equal. */
export function normPath(p) {
    return String(p || '').replace(/\/+$/, '');
}

/** True when `cwd` is the same dir as `base` or a descendant of it. */
export function cwdMatchesPath(cwd, base) {
    const c = normPath(cwd);
    const b = normPath(base);
    if (!c || !b) return false;
    return c === b || c.startsWith(`${b}/`);
}

/**
 * For each session, pick the configured path that is the longest
 * prefix of its cwd. Returns Map<session_id, ownerPath>. Sessions
 * without a matching path are absent from the map.
 *
 * `paths` is the list of configured entries (same shape as the
 * `paths` GSetting), `sessions` the list of normalised session
 * entries from claude-state.indexSessions.
 */
export function assignSessionsToPaths(sessions, paths) {
    const owners = new Map();
    const sortedPaths = (paths || []).slice().sort(
        (a, b) => normPath(b.path).length - normPath(a.path).length);
    for (const s of (sessions || [])) {
        if (!s) continue;
        for (const p of sortedPaths) {
            if (cwdMatchesPath(s.cwd, p.path)) {
                owners.set(s.session_id, normPath(p.path));
                break;
            }
        }
    }
    return owners;
}

/**
 * Filter kinds matched by the badge-click filter:
 *   'alive'    — sessions actively connected (status === 'active' /
 *                'working'); excludes anything in awaiting state.
 *   'awaiting' — sessions waiting for the user (Stop hook fired or
 *                Notification hook fired).
 *   'notify'   — only sessions that fired the Notification hook.
 *   null       — no filter, every session matches.
 */
export function sessionMatchesFilter(session, filter) {
    if (!filter) return true;
    const status = session?.status || '';
    if (filter === 'alive')
        return status === 'active' || status === 'working';
    if (filter === 'awaiting')
        return status === 'awaiting_stop'
            || status === 'awaiting_notification';
    if (filter === 'notify')
        return status === 'awaiting_notification';
    return true;
}

/**
 * `list`, the entries of the `paths` setting, followed by one new entry
 * per folder of `folders` that it does not hold yet. Folders compare
 * without their trailing slash, and a folder given twice is added once.
 * A new entry is labelled by its folder name and otherwise built as the
 * panel's Add path builds one (defaultPathEntry). Returns a new array;
 * `list` is not modified.
 */
export function addFolderEntries(list, folders) {
    const out = [...(list || [])];
    const known = new Set(out.map(e => normPath(e?.path) || e?.path));
    for (const folder of folders || []) {
        if (!folder) continue;
        const path = normPath(folder) || '/';
        if (known.has(path)) continue;
        known.add(path);
        out.push(defaultPathEntry({label: resolveLabel({path}), path}));
    }
    return out;
}
