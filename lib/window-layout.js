/**
 * The deck's window layouts: the records ListWindows and CaptureLayout
 * answer, the saved records RestoreLayout and ApplyLayout take back, and
 * the plan of a restore. Pure: extension.js reads Mutter, hands plain
 * records in, and carries out what comes back. The screen geometry,
 * the folder attribution and the matching of terminals are those of
 * lib/terminal-layout.js.
 *
 * A record describes one window:
 *   - id, wm_class, title; stacking: its rank, bottom first;
 *   - x, y, w, h: its frame in absolute logical pixels, and monitor: the
 *     index of its monitor, as every version answered them;
 *   - screen: {connector, index, name, w, h}, the identity and size of
 *     its monitor; rect: {x, y, w, h}, its frame relative to that
 *     monitor's origin;
 *   - workspace: its workspace index, 0 for a window on every workspace;
 *     all_workspaces: true for such a window; sticky: true when the
 *     window asked for it (lib/terminal-app.js describeWindow);
 *   - maximized: Meta.MaximizeFlags (0 to 3); fullscreen: a boolean;
 *   - restore_rect: {x, y, w, h}, relative to its monitor's origin, the
 *     frame a window maximized in both directions takes back when it
 *     leaves that state; null when the window is not maximized so, or
 *     when that frame is unknown (lib/unmaximized-rects.js);
 *   - focused: true for the window that has the keyboard focus;
 *   - terminal: one of TERMINAL_APPS, null for another application;
 *     cwds: the folders of its shells, only in CaptureLayout's answer
 *     with the terminals option.
 *
 * A saved record without `screen` and `rect` was written before them: it
 * is restored by its absolute x, y, w, h, on whatever monitor holds them.
 * One without `restore_rect` or `focused` reads as null and false.
 */

import {TERMINAL_APPS} from './terminal-app.js';
import {MAXIMIZE_BOTH} from './unmaximized-rects.js';
import {MAX_OPEN_PER_RESTORE, distributeCwds, matchWindows, rectDistance,
    relativeRect, targetFor, validCwds, validMonitor, validRect}
    from './terminal-layout.js';

/** Records one restore takes at most; the others are ignored. */
export const MAX_RESTORE_WINDOWS = 200;

const MAX_TITLE = 1024;

const isInt = v => Number.isInteger(v);
const isStr = v => typeof v === 'string';

/**
 * The record of one window. `w` is {id, wmClass, title, workspace,
 * allWorkspaces, sticky, monitorIndex, rect ({x, y, w, h}, absolute),
 * maximized, fullscreen, stacking, app, focused, restoreRect}, `restoreRect`
 * the absolute frame the window takes back out of the maximized state,
 * kept only when `maximized` is MAXIMIZE_BOTH; `displays` as
 * resolveMonitor of lib/terminal-layout.js, which gives the screen's
 * identity and origin.
 */
export function windowRecord(w, displays = []) {
    const rect = w.rect ?? {x: 0, y: 0, w: 0, h: 0};
    const mi = isInt(w.monitorIndex) ? w.monitorIndex : 0;
    const d = displays.find(x => x.index === mi) ?? null;
    const maximized = isInt(w.maximized) ? w.maximized : 0;
    const restore = maximized === MAXIMIZE_BOTH ? validRect(w.restoreRect)
        : null;
    return {
        id: String(w.id ?? 0),
        wm_class: w.wmClass || '',
        title: w.title || '',
        x: rect.x, y: rect.y, w: rect.w, h: rect.h,
        workspace: isInt(w.workspace) ? w.workspace : 0,
        monitor: mi,
        maximized,
        stacking: isInt(w.stacking) ? w.stacking : 0,
        fullscreen: w.fullscreen === true,
        sticky: w.sticky === true,
        all_workspaces: w.allWorkspaces === true,
        screen: {connector: d?.connectors?.[0] ?? null, index: mi,
            name: d?.names?.[0] ?? null,
            w: d?.geometry?.w ?? null, h: d?.geometry?.h ?? null},
        rect: relativeRect(rect, d?.geometry),
        restore_rect: restore ? relativeRect(restore, d?.geometry) : null,
        focused: w.focused === true,
        terminal: TERMINAL_APPS.includes(w.app) ? w.app : null,
    };
}

/**
 * Gives each terminal record of `records` its `cwds`: `pids[i]` is the
 * process of records[i], `apps` the answer of probeTerminals; the shells
 * of one process go to its windows by distributeCwds. Records of another
 * application get none. Returns `records`, changed in place.
 */
export function attachCwds(records, pids, apps, home = '') {
    const byPid = new Map();
    records.forEach((r, i) => {
        r.cwds = [];
        if (!r.terminal || !isInt(pids[i])) return;
        if (!byPid.has(pids[i])) byPid.set(pids[i], []);
        byPid.get(pids[i]).push(i);
    });
    for (const [pid, idx] of byPid) {
        const tabs = (apps ?? []).find(a => a.pid === pid)?.tabs ?? [];
        const cwds = tabs.map(t => t.cwd).filter(c => isStr(c) && c !== '');
        const dist = distributeCwds(idx.map(i => records[i].title), cwds,
            home);
        idx.forEach((i, k) => { records[i].cwds = dist[k].cwds; });
    }
    return records;
}

/**
 * One saved record checked field by field, as the plan reads it:
 * {wm_class, title, stacking, focused, legacy, monitor, rect, restoreRect,
 * workspace, sticky, maximized, fullscreen, app, cwds}. A record with a
 * valid `screen` object and `rect` gives `monitor` (validMonitor) and the
 * relative `rect`; one without (legacy) gives its absolute x, y, w, h as
 * `rect` and `monitor` null. `restoreRect` is the relative restore_rect
 * of a modern record maximized in both directions, else null. `workspace` is null for a window on every
 * workspace; `sticky` is null for a legacy record, which never carried
 * it. null when the record has no valid rectangle.
 */
export function savedEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const modern = raw.screen && typeof raw.screen === 'object'
        ? validRect(raw.rect) : null;
    const rect = modern ?? validRect({x: raw.x, y: raw.y, w: raw.w,
        h: raw.h});
    if (!rect) return null;
    const ws = isInt(raw.workspace) && raw.workspace >= 0
        && raw.workspace < 1000 ? raw.workspace : 0;
    const max = isInt(raw.maximized) && raw.maximized >= 0
        && raw.maximized <= 3 ? raw.maximized : 0;
    return {
        wm_class: isStr(raw.wm_class) ? raw.wm_class : '',
        title: isStr(raw.title) ? raw.title.slice(0, MAX_TITLE) : '',
        stacking: isInt(raw.stacking) ? raw.stacking : 0,
        focused: raw.focused === true,
        legacy: !modern,
        monitor: modern ? validMonitor(raw.screen) : null,
        rect,
        restoreRect: modern && max === MAXIMIZE_BOTH
            ? validRect(raw.restore_rect) : null,
        workspace: raw.all_workspaces === true ? null : ws,
        sticky: modern ? raw.sticky === true : null,
        maximized: max,
        fullscreen: raw.fullscreen === true,
        app: TERMINAL_APPS.includes(raw.terminal) ? raw.terminal : null,
        cwds: validCwds(raw.cwds),
    };
}

/**
 * Where `entry` (savedEntry) goes: targetFor of lib/terminal-layout.js
 * for a record with its screen, which finds the screen by connector,
 * then name, then index, scales the rectangle to its size and sends a
 * window of an absent screen to the primary one. A legacy record keeps
 * its absolute rectangle and its monitor (monitorIndex null). The target
 * also carries `restoreRect`: the entry's restoreRect placed the same
 * way, on the same display, else null. With `workspaces` false,
 * workspace and sticky are null: the window stays on the workspaces it
 * is on.
 */
export function entryTarget(entry, displays, primary, workspaces = true) {
    const base = entry.legacy
        ? {monitorIndex: null, rect: {...entry.rect},
            workspace: entry.workspace, sticky: null,
            maximized: entry.maximized, fullscreen: entry.fullscreen,
            displaced: false}
        : targetFor(entry, displays, primary);
    const restoreRect = entry.restoreRect
        ? targetFor({...entry, rect: entry.restoreRect}, displays,
            primary).rect
        : null;
    const t = {...base, restoreRect};
    if (!workspaces) return {...t, workspace: null, sticky: null};
    return t;
}

/**
 * The box a restore puts the window of `target` (entryTarget) in before
 * it gives the window its saved state:
 *   - maximized in both directions with a `restoreRect`: that frame, so
 *     the window maximized on it takes it back when it leaves the
 *     maximized state;
 *   - maximized in both directions without one: null, the window keeps
 *     its own frame, which Mutter then keeps as the frame to take back;
 *     a box the size of the work area would become that frame;
 *   - otherwise `target.rect`, which a window maximized in one
 *     direction only keeps in the other.
 */
export function placementBox(target) {
    if (target.maximized === MAXIMIZE_BOTH)
        return target.restoreRect ?? null;
    return target.rect;
}

/**
 * The order in which a restore raises the windows of `placed` ([{win,
 * entry}], `entry` as savedEntry): by saved stacking rank, bottom
 * first, and the window saved with the focus last, so it ends on top.
 * Stable for equal ranks.
 */
export function raiseOrder(placed) {
    return placed.map((p, i) => ({p, i})).sort((a, b) =>
        Number(a.p.entry.focused) - Number(b.p.entry.focused)
        || a.p.entry.stacking - b.p.entry.stacking || a.i - b.i)
        .map(x => x.p);
}

/**
 * The display whose geometry holds the centre of `rect`, else null.
 * `displays` as resolveMonitor takes them.
 */
export function displayAt(rect, displays = []) {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    return displays.find(d => d.geometry
        && cx >= d.geometry.x && cx < d.geometry.x + d.geometry.w
        && cy >= d.geometry.y && cy < d.geometry.y + d.geometry.h) ?? null;
}

function _titleScore(entry, title) {
    if (title === entry.title) return 1001;
    if (entry.title && (title.includes(entry.title)
        || entry.title.includes(title)))
        return 101;
    return 1;
}

/**
 * Pairs the saved terminals `entries` that matchWindows left over with
 * the open terminal windows `live` ({id, app, rect, cwds}) not taken
 * yet, each once, best first:
 *   - a window whose folders share one with the entry, the most shared
 *     first;
 *   - a window whose folders are unknown (no `cwds`, or empty: the probe
 *     failed or found none), the nearest to the entry's target first;
 * a window with folders that share none is another terminal and stays.
 * Returns {pairs: [{entry, id}], unmatched: [entry]}.
 */
function _pairByFolder(entries, live) {
    const cand = [];
    entries.forEach((e, ei) => live.forEach(w => {
        if (w.app !== e.app || !w.rect) return;
        const known = Array.isArray(w.cwds) && w.cwds.length > 0;
        const shared = known ? e.cwds.filter(c => w.cwds.includes(c)).length
            : 0;
        if (known && !shared) return;
        cand.push({ei, id: w.id, shared,
            dist: rectDistance(e.target.rect, w.rect)});
    }));
    cand.sort((a, b) => b.shared - a.shared || a.dist - b.dist
        || a.ei - b.ei);
    const usedE = new Set();
    const usedW = new Set();
    const pairs = [];
    for (const c of cand) {
        if (usedE.has(c.ei) || usedW.has(c.id)) continue;
        usedE.add(c.ei);
        usedW.add(c.id);
        pairs.push({entry: entries[c.ei], id: c.id});
    }
    return {pairs, unmatched: entries.filter((_e, i) => !usedE.has(i))};
}

/**
 * The plan of a restore: {moves, opens, skipped, displaced}.
 * `windows` are saved records, `live` the open windows ({id, wm_class,
 * title, app, rect, cwds}), `cwds` optional, `displays` and `primary` as
 * resolveMonitor.
 *   - with `terminals`, the saved terminals are paired with the open
 *     windows of their terminal by matchWindows of lib/terminal-layout.js
 *     (a title that names the window or one of its folders), then by
 *     _pairByFolder (the folders of the open window, `live[].cwds`, as
 *     the probe of RestoreLayout found them), so a terminal still open
 *     whose title changed is placed, not opened again; those left over
 *     are `opens`, MAX_OPEN_PER_RESTORE (`maxOpen`) at most, the rest
 *     counted in `skipped`;
 *   - every other record takes, in saved order, the open window of the
 *     same wm_class whose title matches best (equal, then one holding
 *     the other, then any), each window once;
 *   - moves are [{id, entry, target}], opens [{entry, target}], target
 *     as entryTarget; `displaced` counts those whose screen is absent.
 */
export function planLayout({windows = [], live = [], displays = [],
    primary = 0, home = '', workspaces = true, terminals = false,
    maxOpen = MAX_OPEN_PER_RESTORE}) {
    const entries = (Array.isArray(windows) ? windows : [])
        .slice(0, MAX_RESTORE_WINDOWS).map(savedEntry).filter(Boolean)
        .map(e => ({...e, target: entryTarget(e, displays, primary,
            workspaces)}));
    const usedIds = new Set();
    const moves = [];
    let opens = [];
    let skipped = 0;
    const isTerm = e => terminals && e.app !== null;
    const termEntries = entries.filter(isTerm);
    if (termEntries.length) {
        const termLive = live.filter(w => w.app);
        const {pairs, unmatched} = matchWindows(termEntries, termLive, home);
        for (const p of pairs) {
            usedIds.add(p.id);
            moves.push({id: p.id, entry: termEntries[p.entry],
                target: termEntries[p.entry].target});
        }
        const free = termLive.filter(w => !usedIds.has(w.id));
        const late = _pairByFolder(unmatched.map(i => termEntries[i]), free);
        for (const p of late.pairs) {
            usedIds.add(p.id);
            moves.push({id: p.id, entry: p.entry, target: p.entry.target});
        }
        const missing = late.unmatched;
        opens = missing.slice(0, Math.max(0, maxOpen))
            .map(entry => ({entry, target: entry.target}));
        skipped = missing.length - opens.length;
    }
    for (const entry of entries.filter(e => !isTerm(e))) {
        let best = null;
        let bestScore = -1;
        for (const w of live) {
            if (usedIds.has(w.id) || w.wm_class !== entry.wm_class)
                continue;
            const score = _titleScore(entry, w.title ?? '');
            if (score > bestScore) {
                bestScore = score;
                best = w;
            }
        }
        if (!best) continue;
        usedIds.add(best.id);
        moves.push({id: best.id, entry, target: entry.target});
    }
    const order = new Map(entries.map((e, i) => [e, i]));
    moves.sort((a, b) => order.get(a.entry) - order.get(b.entry));
    const displaced = [...moves, ...opens]
        .filter(x => x.target.displaced).length;
    return {moves, opens, skipped, displaced};
}

/**
 * The options of CaptureLayout and RestoreLayout from their JSON text:
 * {workspaces, terminals}, `workspaces` true unless false is given,
 * `terminals` false unless true is given. Text that is not a JSON object
 * gives the defaults.
 */
export function parseOptions(text) {
    let o = null;
    try { o = JSON.parse(text); } catch (_e) {}
    if (!o || typeof o !== 'object' || Array.isArray(o)) o = {};
    return {workspaces: o.workspaces !== false, terminals: o.terminals === true};
}

/**
 * RestoreLayout's payload: {windows, workspaces, terminals}, `windows`
 * the saved records and the options as parseOptions reads them; null
 * when the text is not a JSON object with a `windows` array.
 */
export function parseRestorePayload(text) {
    let o = null;
    try { o = JSON.parse(text); } catch (_e) {}
    if (!o || typeof o !== 'object' || !Array.isArray(o.windows)) return null;
    return {windows: o.windows, ...parseOptions(JSON.stringify(o))};
}
