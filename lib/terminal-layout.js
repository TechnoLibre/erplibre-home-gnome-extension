/**
 * Saved layouts of terminal windows: their stored form and its
 * validation, the geometry conversions, the attribution of the shells'
 * folders to windows, and the plan of a restore. Pure apart from _(),
 * which is the identity under node: the terminals indicator reads Mutter,
 * hands plain records in, and carries out what comes back.
 *
 * The `terminal-layouts` key holds `{"version": 1, "layouts": [layout…]}`.
 * A layout is {name, savedAt, screens, windows: [entry…]}, `screens` the
 * number of screens when it was saved. An entry describes one window:
 *   - app: one of TERMINAL_APPS (lib/terminal-app.js);
 *   - title: the window title when saved, a hint for matching;
 *   - monitor: {connector, index, name, w, h}; the connector identifies
 *     the screen, the index and the monitor's display name are hints used
 *     when no connector was known; w and h are the size of its geometry,
 *     in logical pixels (null when unknown);
 *   - workspace: its index, null for a window with no workspace of its
 *     own (lib/terminal-app.js describeWindow);
 *   - sticky: true for a window that asked to be on every workspace;
 *   - rect: {x, y, w, h}, the frame rectangle relative to the origin of
 *     its monitor's geometry, so a layout survives a rearrangement of the
 *     screens in the display settings; a restore on a screen of another
 *     size scales it (targetFor);
 *   - maximized: Meta.MaximizeFlags (0 none, 1 horizontal, 2 vertical,
 *     3 both); fullscreen: a boolean;
 *   - cwds: the folders of the shells attributed to the window.
 *
 * The folders are an approximation: no terminal tells which tab sits in
 * which window, only which shells a terminal process runs. distributeCwds
 * gives a window the folder its title names, when one does, and spreads
 * the others; a restore may therefore regroup the tabs differently.
 */

import {_} from './i18n.js';
import {fill} from './terminal-model.js';
import {TERMINAL_APPS, buildNewTerminalArgv, buildTabArgv}
    from './terminal-app.js';

/** Version of the stored form; a newer one is read-only here. */
export const LAYOUT_VERSION = 1;

/** Layouts kept at most; saving one more is refused. */
export const MAX_LAYOUTS = 30;

/** Windows recorded per layout at most, the first ones in window order. */
export const MAX_LAYOUT_WINDOWS = 40;

/** Terminal windows one restore opens at most. */
export const MAX_OPEN_PER_RESTORE = 20;

/** Folders recorded per window at most. */
export const MAX_CWDS_PER_WINDOW = 16;

/**
 * Extra windows opened for the extra folders of one window, for a
 * terminal that has no option opening a tab: each one is a window of its
 * own, stacked on the first.
 */
export const EXTRA_WINDOWS_WITHOUT_TABS = 2;

/** Longest layout name, in characters. */
export const MAX_NAME_LENGTH = 64;

/** Workspace index a restore creates workspaces up to, at most. */
export const MAX_WORKSPACES = 16;

const MAX_TITLE = 256;
const MAX_PATH = 4096;
const MAX_COORD = 100000;

const isInt = v => Number.isInteger(v);
const isStr = v => typeof v === 'string';

/**
 * `text` as a layout name: control characters dropped, runs of white
 * space made one space, trimmed, cut at MAX_NAME_LENGTH characters. ''
 * when nothing is left or `text` is not a string.
 */
export function normalizeLayoutName(text) {
    if (!isStr(text)) return '';
    // eslint-disable-next-line no-control-regex
    const clean = text.replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ').trim();
    return [...clean].slice(0, MAX_NAME_LENGTH).join('').trim();
}

/**
 * The name proposed by "Save layout…": '1 screen' or 'N screens', with
 * ' (2)', ' (3)'… added while `existing` holds it already.
 */
export function defaultLayoutName(screenCount, existing = []) {
    const n = isInt(screenCount) && screenCount > 0 ? screenCount : 1;
    const base = n === 1 ? _('1 screen') : fill(_('{n} screens'), {n});
    const taken = new Set(existing);
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) {
        const name = `${base} (${i})`;
        if (!taken.has(name)) return name;
    }
}

/**
 * `r` as {x, y, w, h} when its four fields are integers, the size above
 * 0 and every value within MAX_COORD; null otherwise.
 */
export function validRect(r) {
    if (!r || typeof r !== 'object') return null;
    const {x, y, w, h} = r;
    if (![x, y, w, h].every(isInt)) return null;
    if (w <= 0 || h <= 0 || w > MAX_COORD || h > MAX_COORD) return null;
    if (Math.abs(x) > MAX_COORD || Math.abs(y) > MAX_COORD) return null;
    return {x, y, w, h};
}

/**
 * A saved monitor identity {connector, index, name, w, h}, each field
 * checked on its own: an invalid one reads null, and the size is kept
 * only when both w and h are valid.
 */
export function validMonitor(m) {
    const o = m && typeof m === 'object' ? m : {};
    const str = v => (isStr(v) && v !== '' && v.length <= 128 ? v : null);
    const size = v => (isInt(v) && v > 0 && v <= MAX_COORD ? v : null);
    const w = size(o.w);
    const h = size(o.h);
    return {
        connector: str(o.connector),
        index: isInt(o.index) && o.index >= 0 && o.index < 64 ? o.index : null,
        name: str(o.name),
        w: w && h ? w : null,
        h: w && h ? h : null,
    };
}

/** The absolute paths of `list`, MAX_CWDS_PER_WINDOW at most. */
export function validCwds(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(p => isStr(p) && p.startsWith('/')
        && p.length <= MAX_PATH && !p.includes('\0'))
        .slice(0, MAX_CWDS_PER_WINDOW);
}

/** One entry checked field by field; null when it cannot be restored. */
export function validEntry(e) {
    if (!e || typeof e !== 'object') return null;
    if (!TERMINAL_APPS.includes(e.app)) return null;
    const rect = validRect(e.rect);
    if (!rect) return null;
    const ws = e.workspace;
    if (ws !== null && !(isInt(ws) && ws >= 0 && ws < 1000)) return null;
    const max = isInt(e.maximized) && e.maximized >= 0 && e.maximized <= 3
        ? e.maximized : 0;
    return {
        app: e.app,
        title: isStr(e.title) ? e.title.slice(0, MAX_TITLE) : '',
        monitor: validMonitor(e.monitor),
        workspace: ws,
        sticky: e.sticky === true,
        rect,
        maximized: max,
        fullscreen: e.fullscreen === true,
        cwds: validCwds(e.cwds),
    };
}

/**
 * One layout checked: its name normalised, its invalid entries dropped.
 * null when the name is empty or no entry is left.
 */
export function validLayout(l) {
    if (!l || typeof l !== 'object') return null;
    const name = normalizeLayoutName(l.name);
    if (!name) return null;
    if (!Array.isArray(l.windows)) return null;
    const windows = l.windows.map(validEntry).filter(Boolean)
        .slice(0, MAX_LAYOUT_WINDOWS);
    if (!windows.length) return null;
    return {
        name,
        savedAt: isStr(l.savedAt) ? l.savedAt.slice(0, 64) : '',
        screens: isInt(l.screens) && l.screens > 0 ? l.screens : null,
        windows,
    };
}

/**
 * The stored text of `terminal-layouts` as {layouts, newer, broken}.
 * `layouts` holds the valid layouts, the first of each name, at most
 * MAX_LAYOUTS. `newer` is true when a later version of the extension
 * wrote the text: nothing is read from it, and the caller does not write
 * over it. `broken` is true when the text is not the stored form at all
 * (not JSON, no `layouts` array): it reads as no layout, and the next
 * save replaces it. '' is an empty, unbroken store.
 */
export function parseLayouts(text) {
    const empty = {layouts: [], newer: false, broken: false};
    if (!isStr(text) || text.trim() === '') return empty;
    let data;
    try {
        data = JSON.parse(text);
    } catch (_e) {
        return {...empty, broken: true};
    }
    if (!data || typeof data !== 'object' || Array.isArray(data))
        return {...empty, broken: true};
    if (isInt(data.version) && data.version > LAYOUT_VERSION)
        return {...empty, newer: true};
    if (data.version !== LAYOUT_VERSION || !Array.isArray(data.layouts))
        return {...empty, broken: true};
    const seen = new Set();
    const layouts = [];
    for (const raw of data.layouts) {
        const l = validLayout(raw);
        if (!l || seen.has(l.name)) continue;
        seen.add(l.name);
        layouts.push(l);
        if (layouts.length >= MAX_LAYOUTS) break;
    }
    return {layouts, newer: false, broken: false};
}

/** `layouts` as the stored text of `terminal-layouts`. */
export function serializeLayouts(layouts) {
    return JSON.stringify({version: LAYOUT_VERSION,
        layouts: Array.isArray(layouts) ? layouts : []});
}

/** The layout named `name` in `layouts`, or null. */
export function findLayout(layouts, name) {
    return (layouts ?? []).find(l => l.name === name) ?? null;
}

/**
 * `layouts` with `layout` in it: in the place of the layout of the same
 * name, else at the end. Returns {layouts, replaced}, or null when a new
 * name would make more than MAX_LAYOUTS. `layouts` is not modified.
 */
export function upsertLayout(layouts, layout) {
    const list = Array.isArray(layouts) ? layouts.slice() : [];
    const i = list.findIndex(l => l.name === layout.name);
    if (i >= 0) {
        list[i] = layout;
        return {layouts: list, replaced: true};
    }
    if (list.length >= MAX_LAYOUTS) return null;
    list.push(layout);
    return {layouts: list, replaced: false};
}

/** `layouts` without the layout named `name`. */
export function removeLayout(layouts, name) {
    return (layouts ?? []).filter(l => l.name !== name);
}

// ---------------------------------------------------------- geometry

/** `rect` ({x, y, w, h}) with its origin moved to that of `origin`. */
export function relativeRect(rect, origin) {
    return {x: rect.x - (origin?.x ?? 0), y: rect.y - (origin?.y ?? 0),
        w: rect.w, h: rect.h};
}

/** A relative `rect` back in absolute coordinates of `geometry`. */
export function absoluteRect(rect, geometry) {
    return {x: rect.x + (geometry?.x ?? 0), y: rect.y + (geometry?.y ?? 0),
        w: rect.w, h: rect.h};
}

/**
 * `rect` moved, then shrunk if needed, to lie inside `area`: a window
 * larger than the area takes its size, one that sticks out is pushed
 * back in. `area` null leaves `rect` as it is.
 */
export function clampRect(rect, area) {
    if (!area) return {...rect};
    const w = Math.max(1, Math.min(rect.w, area.w));
    const h = Math.max(1, Math.min(rect.h, area.h));
    const x = Math.min(Math.max(rect.x, area.x), area.x + area.w - w);
    const y = Math.min(Math.max(rect.y, area.y), area.y + area.h - h);
    return {x, y, w, h};
}

/**
 * The display that receives a saved window. `displays` are {index,
 * connectors, names, geometry, workArea}; `primary` the index of the
 * primary monitor. In order:
 *   - 'connector': a display has the saved connector;
 *   - 'name': no connector was saved, or the one saved is absent, and
 *     exactly one display has the saved monitor name — the same monitor
 *     plugged into another port;
 *   - 'index': no connector was saved and the saved index exists;
 *   - 'primary': otherwise; `displaced` is then true, the window is not
 *     where it was.
 * Returns {display, how, displaced}; `display` is null only when
 * `displays` is empty.
 */
export function resolveMonitor(saved, displays, primary = 0) {
    const list = Array.isArray(displays) ? displays : [];
    const m = saved ?? {};
    if (m.connector) {
        const d = list.find(x => (x.connectors ?? []).includes(m.connector));
        if (d) return {display: d, how: 'connector', displaced: false};
    }
    if (m.name) {
        const named = list.filter(x => (x.names ?? []).includes(m.name));
        if (named.length === 1)
            return {display: named[0], how: 'name', displaced: false};
    }
    if (!m.connector && isInt(m.index)) {
        const d = list.find(x => x.index === m.index);
        if (d) return {display: d, how: 'index', displaced: false};
    }
    const d = list.find(x => x.index === primary) ?? list[0] ?? null;
    return {display: d, how: 'primary', displaced: true};
}

/**
 * `rect`, relative to a monitor of size `from` ({w, h}), scaled to a
 * monitor of size `to`: windows that split one screen split the other in
 * the same proportions. Unchanged when either size is unknown or both are
 * equal.
 */
export function scaleRect(rect, from, to) {
    if (!from?.w || !from?.h || !to?.w || !to?.h) return {...rect};
    if (from.w === to.w && from.h === to.h) return {...rect};
    const sx = to.w / from.w;
    const sy = to.h / from.h;
    return {x: Math.round(rect.x * sx), y: Math.round(rect.y * sy),
        w: Math.max(1, Math.round(rect.w * sx)),
        h: Math.max(1, Math.round(rect.h * sy))};
}

/**
 * Where `entry` goes on the current displays: {monitorIndex, rect,
 * workspace, sticky, maximized, fullscreen, displaced}. `rect` is
 * absolute: the saved one scaled from the saved monitor's size to the
 * display's geometry (scaleRect), then clamped inside the display's work
 * area (its geometry when the work area is unknown).
 */
export function targetFor(entry, displays, primary = 0) {
    const {display, displaced} = resolveMonitor(entry.monitor, displays,
        primary);
    const scaled = scaleRect(entry.rect, entry.monitor, display?.geometry);
    const abs = absoluteRect(scaled, display?.geometry);
    return {
        monitorIndex: display?.index ?? null,
        rect: clampRect(abs, display?.workArea ?? display?.geometry ?? null),
        workspace: entry.workspace,
        sticky: entry.sticky === true,
        maximized: entry.maximized,
        fullscreen: entry.fullscreen,
        displaced,
    };
}

/**
 * The workspace the windows of saved workspace `want` go to: {index,
 * add}, `add` workspaces being appended first. `count` is the number of
 * workspaces there are, `dynamic` whether GNOME adds and removes them on
 * demand, `lastEmpty` whether the last one holds no window of its own.
 * null `want` gives index null.
 *
 * An existing index is kept. With a fixed number of workspaces the last
 * one takes a missing index. With dynamic workspaces GNOME removes every
 * empty workspace that is neither the active one nor the last, so a
 * missing index never creates a run of empty ones, which would collapse
 * under the window: the empty last workspace takes it, else one
 * workspace is appended; MAX_WORKSPACES bounds the count. Called for the
 * saved workspaces in ascending order, each with the count of the
 * moment, the windows keep the order of their workspaces and those that
 * shared one keep sharing it.
 */
export function workspacePlan(want, count, dynamic, lastEmpty = false) {
    if (want === null || want === undefined) return {index: null, add: 0};
    const n = Math.max(1, isInt(count) ? count : 1);
    if (want < n) return {index: want, add: 0};
    if (!dynamic || lastEmpty || n >= MAX_WORKSPACES)
        return {index: n - 1, add: 0};
    return {index: n, add: 1};
}

// ------------------------------------------------------------ folders

const PATH_CHAR = /[\w.\-/~]/;

/** Whether `title` holds `needle` as a whole path, not inside a longer one. */
function mentions(title, needle) {
    if (!needle) return false;
    let at = title.indexOf(needle);
    while (at >= 0) {
        const before = at > 0 ? title[at - 1] : '';
        const after = title[at + needle.length] ?? '';
        if (!PATH_CHAR.test(before) && !PATH_CHAR.test(after)) return true;
        at = title.indexOf(needle, at + 1);
    }
    return false;
}

/**
 * How strongly window title `title` names folder `cwd`: 3 for the whole
 * path, 2 for its `~` form under `home`, 1 for its last component (two
 * characters at least), 0 for none; a match must not be part of a longer
 * path. The returned number adds the path's length / 10000, so a longer
 * path wins a tie.
 */
export function cwdTitleScore(title, cwd, home) {
    if (!isStr(title) || !isStr(cwd) || cwd === '') return 0;
    const tie = Math.min(cwd.length, 9999) / 10000;
    if (mentions(title, cwd)) return 3 + tie;
    if (home && (cwd === home || cwd.startsWith(`${home}/`))
        && mentions(title, `~${cwd.slice(home.length)}`))
        return 2 + tie;
    const base = cwd.replace(/\/+$/, '').split('/').pop();
    if (base && base.length >= 2 && mentions(title, base)) return 1 + tie;
    return 0;
}

/**
 * The folders `cwds` (one per shell of a terminal process) given to the
 * windows of that process, whose titles are `titles`. Returns one
 * {cwds, titleMatched} per window, in order:
 *   1. each window takes at most one folder its title names
 *      (cwdTitleScore), the strongest matches first; that folder comes
 *      first in its list and `titleMatched` is true;
 *   2. the remaining folders, in order, go first to the windows still
 *      without any, then in turn to every window.
 * Each folder goes to exactly one window, MAX_CWDS_PER_WINDOW at most.
 */
export function distributeCwds(titles, cwds, home) {
    const out = titles.map(() => ({cwds: [], titleMatched: false}));
    if (!out.length) return out;
    const pairs = [];
    titles.forEach((t, w) => cwds.forEach((c, i) => {
        const s = cwdTitleScore(t, c, home);
        if (s > 0) pairs.push({s, w, i});
    }));
    pairs.sort((a, b) => b.s - a.s || a.w - b.w || a.i - b.i);
    const used = new Set();
    for (const {w, i} of pairs) {
        if (out[w].titleMatched || used.has(i)) continue;
        out[w].cwds.push(cwds[i]);
        out[w].titleMatched = true;
        used.add(i);
    }
    const rest = cwds.filter((_c, i) => !used.has(i));
    const order = [...out.keys()].filter(w => !out[w].cwds.length);
    let turn = 0;
    for (const c of rest) {
        let w;
        if (order.length) {
            w = order.shift();
        } else {
            w = turn % out.length;
            turn++;
        }
        if (out[w].cwds.length < MAX_CWDS_PER_WINDOW) out[w].cwds.push(c);
    }
    return out;
}

// ------------------------------------------------------------ capture

/**
 * A layout from the windows of the moment. `windows` are {record, rect,
 * maximized, fullscreen}: `record` as describeWindow (lib/terminal-app.js),
 * `rect` the absolute frame rectangle. `apps` is the result of
 * probeTerminals; each process's shells are given to its windows by
 * distributeCwds. `displays` as resolveMonitor. Windows whose app is not
 * a terminal of TERMINAL_APPS, or whose rectangle is unknown, are left
 * out; MAX_LAYOUT_WINDOWS are kept at most.
 */
export function captureLayout({name, savedAt = '', windows = [], apps = [],
    displays = [], home = ''}) {
    const kept = windows.filter(w => TERMINAL_APPS.includes(w.record?.app)
        && validRect(w.rect)).slice(0, MAX_LAYOUT_WINDOWS);
    const cwdsOf = new Map();
    const byPid = new Map();
    kept.forEach((w, i) => {
        const pid = w.record.pid;
        if (!byPid.has(pid)) byPid.set(pid, []);
        byPid.get(pid).push(i);
    });
    for (const [pid, idx] of byPid) {
        const tabs = apps.find(a => a.pid === pid)?.tabs ?? [];
        const cwds = tabs.map(t => t.cwd).filter(c => isStr(c) && c !== '');
        const dist = distributeCwds(idx.map(i => kept[i].record.title ?? ''),
            cwds, home);
        idx.forEach((i, k) => cwdsOf.set(i, dist[k].cwds));
    }
    const entries = kept.map((w, i) => {
        const mi = w.record.monitorIndex;
        const d = displays.find(x => x.index === mi) ?? null;
        return validEntry({
            app: w.record.app,
            title: w.record.title ?? '',
            monitor: {connector: d?.connectors?.[0] ?? null,
                index: isInt(mi) ? mi : null,
                name: d?.names?.[0] ?? null,
                w: d?.geometry?.w ?? null, h: d?.geometry?.h ?? null},
            workspace: w.record.workspace,
            sticky: w.record.sticky === true,
            rect: relativeRect(w.rect, d?.geometry),
            maximized: w.maximized ?? 0,
            fullscreen: Boolean(w.fullscreen),
            cwds: cwdsOf.get(i) ?? [],
        });
    }).filter(Boolean);
    return {name: normalizeLayoutName(name), savedAt,
        screens: displays.length || null, windows: entries};
}

// ------------------------------------------------------------ restore

/**
 * How far rectangle `b` ({x, y, w, h}) is from `a`: the distance between
 * their centres plus their difference in size, in pixels.
 */
export function rectDistance(a, b) {
    return Math.abs((a.x + a.w / 2) - (b.x + b.w / 2))
        + Math.abs((a.y + a.h / 2) - (b.y + b.h / 2))
        + Math.abs(a.w - b.w) + Math.abs(a.h - b.h);
}

/**
 * How well live window `w` ({app, title}) answers saved `entry`: 2 when
 * the titles are equal, 1 when its title names one of the entry's
 * folders, 0 otherwise.
 */
function _titleRank(entry, w, home) {
    if (entry.title && w.title === entry.title) return 2;
    if (entry.cwds.some(c => cwdTitleScore(w.title ?? '', c, home) >= 1))
        return 1;
    return 0;
}

/**
 * Pairs saved entries with open windows of the same app. `entries` are
 * {app, title, cwds, target} (target as targetFor), `live` are {id, app,
 * title, rect}. Every same-app pair is ranked by title match first
 * (_titleRank), then by how far the window is from the entry's target
 * (centre and size); the best pairs are taken first, each entry and
 * window once. An entry with folders takes only a window whose title
 * matches (rank 1 or 2): a window moved in its place would leave its
 * folders unopened. Returns {pairs: [{entry, id}], unmatched: [entry
 * index]}.
 */
export function matchWindows(entries, live, home = '') {
    const cand = [];
    entries.forEach((e, ei) => live.forEach(w => {
        if (w.app !== e.app || !w.rect) return;
        const rank = _titleRank(e, w, home);
        if (rank === 0 && e.cwds.length) return;
        cand.push({ei, id: w.id, rank,
            dist: rectDistance(e.target.rect, w.rect)});
    }));
    cand.sort((a, b) => b.rank - a.rank || a.dist - b.dist
        || a.ei - b.ei || a.id - b.id);
    const usedE = new Set();
    const usedW = new Set();
    const pairs = [];
    for (const c of cand) {
        if (usedE.has(c.ei) || usedW.has(c.id)) continue;
        usedE.add(c.ei);
        usedW.add(c.id);
        pairs.push({entry: c.ei, id: c.id});
    }
    pairs.sort((a, b) => a.entry - b.entry);
    const unmatched = entries.map((_e, i) => i).filter(i => !usedE.has(i));
    return {pairs, unmatched};
}

/**
 * The moves and opens of `plan` (planRestore) as one list, in the order a
 * restore places them: by saved workspace, ascending, then the windows
 * with no workspace index; moves before opens, each in layout order,
 * within one workspace. Each step is {kind: 'move' | 'open', ...step}.
 * workspacePlan relies on that order.
 */
export function restoreSteps(plan) {
    const key = s => (isInt(s.target.workspace) ? s.target.workspace
        : Infinity);
    return [...plan.moves.map(m => ({kind: 'move', ...m})),
        ...plan.opens.map(o => ({kind: 'open', ...o}))]
        .map((s, i) => ({s, i}))
        .sort((a, b) => key(a.s) - key(b.s) || a.i - b.i)
        .map(x => x.s);
}

/**
 * What a restore of `layout` does: {moves, opens, skipped, displaced}.
 * `live` are the open terminal windows ({id, app, title, rect}),
 * `displays` and `primary` as resolveMonitor.
 *   - moves: [{id, entry, target}]: open windows matched by matchWindows;
 *   - opens: [{entry, target}]: the other entries, MAX_OPEN_PER_RESTORE
 *     (`maxOpen`) at most, in layout order;
 *   - skipped: the entries left out by that bound;
 *   - displaced: the moves and opens whose screen is absent, placed on
 *     the primary one.
 */
export function planRestore({layout, live = [], displays = [], primary = 0,
    home = '', maxOpen = MAX_OPEN_PER_RESTORE}) {
    const entries = (layout?.windows ?? []).map(e => ({...e,
        target: targetFor(e, displays, primary)}));
    const {pairs, unmatched} = matchWindows(entries, live, home);
    const moves = pairs.map(p => ({id: p.id, entry: entries[p.entry],
        target: entries[p.entry].target}));
    const opens = unmatched.slice(0, Math.max(0, maxOpen))
        .map(i => ({entry: entries[i], target: entries[i].target}));
    const displaced = [...moves, ...opens].filter(x => x.target.displaced)
        .length;
    return {moves, opens, skipped: unmatched.length - opens.length,
        displaced};
}

/**
 * The commands that reopen one window of `terminal` with its folders
 * `cwds` (the first one is the window's own): {window, tabs,
 * extraWindows, dropped}.
 *   - gnome-terminal opens every folder as a tab of one new window, in
 *     one command (`--tab` after `--window`);
 *   - ptyxis and kgx open the window, then each `tabs` command adds a
 *     tab to the ACTIVE window: the caller focuses the new window first;
 *   - a terminal without a tab option gets EXTRA_WINDOWS_WITHOUT_TABS
 *     `extraWindows` at most, one per extra folder;
 * `dropped` counts the folders no command reopens. A window without
 * folder opens in `home`.
 */
export function openCommands({terminal, cwds = [], home = '/'}) {
    const list = cwds.length ? cwds : [home];
    const [first, ...more] = list;
    const window = buildNewTerminalArgv({terminal, cwd: first});
    if (terminal === 'gnome-terminal') {
        return {window: [...window, ...more.flatMap(c =>
            ['--tab', `--working-directory=${c}`])], tabs: [],
        extraWindows: [], dropped: 0};
    }
    const probe = buildTabArgv({terminal, cwd: first});
    if (probe) {
        return {window, tabs: more.map(c => buildTabArgv({terminal, cwd: c})),
            extraWindows: [], dropped: 0};
    }
    const extra = more.slice(0, EXTRA_WINDOWS_WITHOUT_TABS);
    return {window, tabs: [],
        extraWindows: extra.map(c => buildNewTerminalArgv({terminal, cwd: c})),
        dropped: more.length - extra.length};
}

/**
 * The stored text `text` without the layout named `name`: {text,
 * removed}, `removed` false when no layout had that name. null when a
 * newer version wrote `text`, which is then left as it is.
 */
export function deleteFromStore(text, name) {
    const store = parseLayouts(text);
    if (store.newer) return null;
    const layouts = removeLayout(store.layouts, name);
    return {text: serializeLayouts(layouts),
        removed: layouts.length !== store.layouts.length};
}

/**
 * The end-of-restore notification for layout `name`. `report` counts
 * {moved, opened, displaced, skipped, lost, failed, dropped}: windows
 * moved, windows opened, windows put on the primary screen because
 * their screen is absent, entries over MAX_OPEN_PER_RESTORE, new windows
 * that did not appear in time, windows that could not be started, and
 * folders that no command reopens. A sentence appears only for a count
 * above zero.
 */
export function restoreSummary(name, report) {
    const r = {moved: 0, opened: 0, displaced: 0, skipped: 0, lost: 0,
        failed: 0, dropped: 0, ...report};
    const out = [fill(_('Layout “{name}” restored: {moved} window(s) '
        + 'moved, {opened} opened.'), {name, moved: r.moved,
        opened: r.opened})];
    if (r.displaced) {
        out.push(fill(_('{n} window(s) placed on the primary screen: '
            + 'their screen is absent.'), {n: r.displaced}));
    }
    if (r.skipped) {
        out.push(fill(_('{n} window(s) not reopened: a restore opens '
            + '{max} at most.'), {n: r.skipped, max: MAX_OPEN_PER_RESTORE}));
    }
    if (r.lost) {
        out.push(fill(_('{n} new window(s) did not appear in time and '
            + 'were not placed.'), {n: r.lost}));
    }
    if (r.failed) {
        out.push(fill(_('{n} window(s) could not be opened.'),
            {n: r.failed}));
    }
    if (r.dropped) {
        out.push(fill(_('{n} folder(s) not reopened: this terminal opens '
            + 'no tabs.'), {n: r.dropped}));
    }
    return out.join(' ');
}
