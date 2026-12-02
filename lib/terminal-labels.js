/**
 * The names and colours the user gives terminal windows: their stored
 * form, how a stored entry finds its window again, and the list the
 * Stream Deck reads. Pure: no gi:// import, so node unit tests load it as
 * it is; extension.js reads and writes the key and hands Mutter's windows
 * in as describeWindow records (lib/terminal-app.js).
 *
 * The `terminal-labels` key holds `{"version": 1, "entries": [entry…]}`,
 * an entry being {seq, app, pid, title, name, color}: `seq` the window's
 * stable sequence, `app` its terminal (TERMINAL_APPS), `pid` the terminal
 * process, `title` the window's title when the entry last matched it,
 * `name` the user's name ('' for none) and `color` a lowercase `#rrggbb`
 * ('' for none). An entry with neither name nor colour is not kept.
 *
 * Matching an entry to a live window: the same seq, app and pid first.
 * A stable sequence is only stable within one Shell process, so when no
 * window has it, the one window of the same app and pid whose title is
 * the stored title exactly takes the entry, and the entry's seq is
 * rewritten. A matched entry follows its window's title, so the stored
 * title is the one the window had when a resolve last saw it. The pid alone is not enough: ptyxis and gnome-terminal-server
 * serve every window from one process. The shell's folder is not used
 * either: a terminal does not tell which tab sits in which window.
 * An entry whose pid has no live terminal window is pruned, as its
 * process has ended.
 */

import {terminalDisplayName} from './terminal-app.js';
import {normalizeColor} from './workspaces.js';

export const TERMINAL_LABELS_KEY = 'terminal-labels';

/** Version of the stored form; a newer one is never written over. */
export const LABELS_VERSION = 1;

/** Entries kept at most; the oldest written go first past it. */
export const MAX_LABEL_ENTRIES = 64;

/** Longest name kept, in characters. */
export const MAX_LABEL_NAME = 64;

const isInt = v => Number.isInteger(v);
const isStr = v => typeof v === 'string';

/** The stored name `v` trimmed, cut to MAX_LABEL_NAME, '' otherwise. */
export function cleanName(v) {
    if (!isStr(v)) return '';
    return [...v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()]
        .slice(0, MAX_LABEL_NAME).join('');
}

function validEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const {seq, app, pid} = raw;
    if (!isInt(seq) || !isStr(app) || app === '' || !isInt(pid))
        return null;
    const entry = {seq, app, pid, title: isStr(raw.title) ? raw.title : '',
        name: cleanName(raw.name), color: normalizeColor(raw.color)};
    return entry.name || entry.color ? entry : null;
}

/**
 * The stored text `text` as {entries, newer, broken}: `newer` for a
 * version above LABELS_VERSION, which this code reads as empty and never
 * writes over; `broken` for text that is not a store, read as empty. An
 * invalid entry is dropped; past MAX_LABEL_ENTRIES the first ones go.
 */
export function parseLabels(text) {
    const empty = {entries: [], newer: false, broken: false};
    if (!isStr(text) || text.trim() === '') return empty;
    let data;
    try {
        data = JSON.parse(text);
    } catch (_e) {
        return {...empty, broken: true};
    }
    if (!data || typeof data !== 'object' || Array.isArray(data))
        return {...empty, broken: true};
    if (isInt(data.version) && data.version > LABELS_VERSION)
        return {...empty, newer: true};
    if (data.version !== LABELS_VERSION || !Array.isArray(data.entries))
        return {...empty, broken: true};
    const entries = data.entries.map(validEntry).filter(Boolean);
    return {entries: entries.slice(-MAX_LABEL_ENTRIES), newer: false,
        broken: false};
}

/** `entries` as the stored text of `terminal-labels`. */
export function serializeLabels(entries) {
    return JSON.stringify({version: LABELS_VERSION,
        entries: (entries ?? []).slice(-MAX_LABEL_ENTRIES)});
}

const sameWindow = (e, r) => e.seq === r.id && e.app === r.app
    && e.pid === r.pid;

/**
 * Matches `entries` to `records`, the live terminal windows
 * (describeWindow records: {id, app, pid, title, …}). Returns {labels,
 * entries, changed}: `labels` a Map from window id to its {name, color},
 * `entries` the store after re-matching (seq rewritten), title
 * following (a matched window's live title) and pruning (pid without a
 * live window), `changed` true when it differs from the one given. A title match needs exactly one candidate window and one
 * candidate entry: two windows of one process with the same title stay
 * unnamed rather than guessed.
 */
export function resolveLabels(entries, records) {
    const live = (records ?? []).filter(r => isInt(r.id) && r.app);
    const pids = new Set(live.map(r => r.pid));
    const labels = new Map();
    const taken = new Set();
    let changed = false;
    const kept = [];
    for (const e of entries ?? []) {
        if (!pids.has(e.pid)) {
            changed = true;
            continue;
        }
        kept.push({...e});
    }
    for (const e of kept) {
        const r = live.find(x => sameWindow(e, x));
        if (r && !taken.has(r.id)) {
            taken.add(r.id);
            labels.set(r.id, {name: e.name, color: e.color});
            e.matched = true;
            if (isStr(r.title) && r.title !== e.title) {
                e.title = r.title;
                changed = true;
            }
        }
    }
    for (const e of kept) {
        if (e.matched || e.title === '') continue;
        const windows = live.filter(r => !taken.has(r.id)
            && r.app === e.app && r.pid === e.pid && r.title === e.title);
        const rivals = kept.filter(o => !o.matched && o.app === e.app
            && o.pid === e.pid && o.title === e.title);
        if (windows.length !== 1 || rivals.length !== 1) continue;
        const r = windows[0];
        taken.add(r.id);
        labels.set(r.id, {name: e.name, color: e.color});
        e.seq = r.id;
        e.matched = true;
        changed = true;
    }
    const out = kept.map(({matched: _m, ...e}) => e);
    return {labels, entries: out, changed};
}

/**
 * `entries` with window `record` given `change` ({name} and/or {color},
 * cleaned as stored): its entry updated in place, or a new one at the
 * end, carrying the window's current seq, app, pid and title. An entry
 * left with neither name nor colour is removed. `entries` is not
 * modified.
 */
export function withLabel(entries, record, change) {
    const list = (entries ?? []).map(e => ({...e}));
    const i = list.findIndex(e => sameWindow(e, record));
    const base = i >= 0 ? list[i] : {name: '', color: ''};
    const next = {seq: record.id, app: record.app, pid: record.pid,
        title: isStr(record.title) ? record.title : '',
        name: 'name' in change ? cleanName(change.name) : base.name,
        color: 'color' in change ? normalizeColor(change.color)
            : base.color};
    if (i >= 0) list.splice(i, 1);
    if (next.name || next.color) list.push(next);
    return list.slice(-MAX_LABEL_ENTRIES);
}

/**
 * The text a window is shown by: its user name, else its title, else
 * the display name of its terminal.
 */
export function terminalLabel(record, label) {
    return label?.name || record.title || terminalDisplayName(record.app);
}

/**
 * The ListTerminals answer for `records` (describeWindow records plus
 * `focused`) and `labels` (resolveLabels): {palette, terminals}, the
 * terminals sorted by workspace, windows without one last, then by id;
 * never by focus, so a key keeps its terminal while the focus moves.
 */
export function terminalsList(records, labels, palette) {
    const terminals = (records ?? []).filter(r => isInt(r.id) && r.app)
        .map(r => {
            const l = labels?.get(r.id) ?? null;
            return {id: String(r.id), app: r.app,
                app_name: terminalDisplayName(r.app),
                title: r.title ?? '', name: l?.name ?? '',
                label: terminalLabel(r, l), color: l?.color ?? '',
                workspace: isInt(r.workspace) ? r.workspace : null,
                monitor: isInt(r.monitorIndex) ? r.monitorIndex : null,
                focused: r.focused === true};
        });
    const wsKey = t => (t.workspace === null ? Infinity : t.workspace);
    terminals.sort((a, b) => wsKey(a) - wsKey(b)
        || Number(a.id) - Number(b.id));
    return {palette: (palette ?? []).map(({name, color}) => ({name, color})),
        terminals};
}
