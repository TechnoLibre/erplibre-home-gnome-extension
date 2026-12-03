/**
 * The Shell side of a window restore, shared by the terminals
 * indicator's layouts and the deck's window layouts (extension.js
 * RestoreLayout): the displays as lib/terminal-layout.js takes them, a
 * window's state, the workspace a saved one maps to, a window's screen
 * and workspace, and the start of a terminal window that waits until
 * Mutter shows it.
 *
 * A restore in progress is a `run` (newRun): `cancelled`, the
 * `cleanups` that end its waits, and the Meta.Workspace each saved
 * workspace index went to. cancelRun ends every wait at once.
 *
 * Each function takes the gi modules it needs ({GLib}, {Meta}) as
 * arguments and reads `globalThis.global` when it runs, so the file
 * stays Node-importable and the tests drive it with plain fakes.
 */

import {findTerminal, spawnDetached} from './spawn.js';
import {describeWindow, terminalAppOf} from './terminal-app.js';
import {openCommands, workspacePlan} from './terminal-layout.js';
import {windowMaximizeFlags} from './shell-compat.js';
import {monitorsFromManager, monitorsFromCount, monitorManagerOf}
    from './monitor-info.js';

/** Longest wait for the window of a terminal a restore starts. */
export const WINDOW_WAIT_MS = 10000;

/** Wait for a created window's 'shown' signal before taking it anyway. */
export const SHOWN_FALLBACK_MS = 1000;

/**
 * Pause between focusing a new ptyxis or kgx window and adding its tabs,
 * so the terminal sees that window as its active one.
 */
export const TAB_DELAY_MS = 500;

/** A restore in progress, not cancelled, with nothing to clean up. */
export function newRun() {
    return {cancelled: false, cleanups: new Set(), workspaces: new Map()};
}

/** Cancels `run`: each of its waits resolves at once with null. */
export function cancelRun(run) {
    if (!run) return;
    run.cancelled = true;
    for (const stop of [...run.cleanups]) stop(null);
}

/** A Mtk/Meta rectangle as {x, y, w, h}; null when it is not one. */
export function rectOf(r) {
    try {
        if (!r || !Number.isInteger(r.width) || !Number.isInteger(r.height))
            return null;
        return {x: r.x, y: r.y, w: r.width, h: r.height};
    } catch (_e) {
        return null;
    }
}

/**
 * The monitor list of lib/monitor-info.js for this Shell: from Mutter's
 * monitor manager, else one entry per monitor of `layoutManager` (the
 * Shell's Main.layoutManager) with no identity.
 */
export function mutterScreens({Meta, layoutManager}) {
    let screens = [];
    try {
        screens = monitorsFromManager(
            monitorManagerOf(globalThis.global, Meta));
    } catch (_e) {}
    if (screens.length) return screens;
    const count = layoutManager?.monitors?.length;
    return monitorsFromCount(Number.isInteger(count) ? count : 0);
}

/**
 * The displays as lib/terminal-layout.js takes them: {displays: [{index,
 * connectors, names, geometry, workArea}], primary}. `screens` is the
 * monitor list of lib/monitor-info.js, which gives the connectors and
 * names; the rectangles come from Mutter's display and from
 * `layoutManager` (the Shell's Main.layoutManager).
 */
export function mutterDisplays(screens, layoutManager) {
    const display = globalThis.global?.display;
    const list = Array.isArray(screens) ? screens : [];
    let n = 0;
    try { n = display?.get_n_monitors?.() ?? 0; } catch (_e) {}
    const displays = [];
    for (let i = 0; i < n; i++) {
        let geometry = null;
        let workArea = null;
        try { geometry = rectOf(display.get_monitor_geometry(i)); }
        catch (_e) {}
        try { workArea = rectOf(layoutManager.getWorkAreaForMonitor(i)); }
        catch (_e) {}
        const mons = list.find(s => s.index === i)?.monitors ?? [];
        displays.push({index: i, geometry, workArea,
            connectors: mons.map(m => m.connector).filter(Boolean),
            names: mons.map(m => m.displayName).filter(Boolean)});
    }
    let primary = 0;
    try { primary = display?.get_primary_monitor?.() ?? 0; } catch (_e) {}
    return {displays, primary};
}

/** {rect, maximized, fullscreen} of a Meta.Window. */
export function windowState(meta) {
    let rect = null;
    let maximized = 0;
    let fullscreen = false;
    try { rect = rectOf(meta.get_frame_rect()); } catch (_e) {}
    try { maximized = Number(windowMaximizeFlags(meta)) || 0; }
    catch (_e) {}
    try { fullscreen = Boolean(meta.is_fullscreen?.()); } catch (_e) {}
    return {rect, maximized, fullscreen};
}

/** Resolves after `ms`, or at once when `run` is cancelled. */
export function sleep(run, ms, {GLib}) {
    return new Promise(resolve => {
        let id = 0;
        const stop = () => {
            if (id) GLib.source_remove(id);
            id = 0;
            run.cleanups.delete(stop);
            resolve();
        };
        run.cleanups.add(stop);
        id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            id = 0;
            stop();
            return GLib.SOURCE_REMOVE;
        });
    });
}

/**
 * Waits for a window of terminal `app` whose id is not in `known`.
 * Each created window is examined once Mutter emits its 'shown'
 * signal, or SHOWN_FALLBACK_MS after its creation, by when its
 * identifiers are set and its first placement is done. Returns
 * {promise, stop}; `stop(value)` resolves the promise with `value` and
 * disconnects everything, as does WINDOW_WAIT_MS, a match, or the
 * cancellation of `run`.
 */
export function waitForWindow(app, known, run, {GLib}) {
    const sigs = [];
    const timers = new Set();
    let done = false;
    let resolveFn;
    const promise = new Promise(r => { resolveFn = r; });
    const stop = value => {
        if (done) return;
        done = true;
        for (const [obj, id] of sigs) {
            try { obj.disconnect(id); } catch (_e) {}
        }
        for (const id of timers) GLib.source_remove(id);
        timers.clear();
        run.cleanups.delete(stop);
        resolveFn(value);
    };
    run.cleanups.add(stop);
    const later = (ms, fn) => {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            timers.delete(id);
            fn();
            return GLib.SOURCE_REMOVE;
        });
        timers.add(id);
    };
    const check = win => {
        if (done) return;
        const rec = describeWindow(win);
        if (rec.app === app && !known.has(rec.id)) stop(win);
    };
    const onCreated = (_d, win) => {
        if (done || !win) return;
        let seen = false;
        const once = () => {
            if (seen) return;
            seen = true;
            check(win);
        };
        try {
            sigs.push([win, win.connect('shown', once)]);
        } catch (_e) {}
        later(SHOWN_FALLBACK_MS, once);
    };
    const display = globalThis.global?.display;
    try {
        if (typeof display?.connect === 'function') {
            sigs.push([display,
                display.connect('window-created', onCreated)]);
        }
    } catch (_e) {}
    later(WINDOW_WAIT_MS, () => stop(null));
    return {promise, stop};
}

/**
 * The index of the workspace that receives the windows of saved
 * workspace `want` in restore `run`, null when there is no workspace
 * manager. The first window of a saved workspace picks it
 * (workspacePlan, appending what that asks) and `run.workspaces` keeps
 * the Meta.Workspace, not its index: GNOME may remove an empty
 * workspace below it meanwhile, which shifts every index above.
 */
export function workspaceIndex(want, run, {Meta}) {
    const wsMgr = globalThis.global?.workspace_manager;
    if (!wsMgr) return null;
    const count = () => wsMgr.get_n_workspaces?.() ?? wsMgr.n_workspaces;
    const byIndex = i => wsMgr.get_workspace_by_index?.(i) ?? null;
    const held = run?.workspaces?.get(want);
    if (held) {
        for (let i = 0; i < count(); i++)
            if (byIndex(i) === held) return i;
    }
    let dynamic = false;
    try {
        dynamic = Meta.prefs_get_dynamic_workspaces?.() === true;
    } catch (_e) {}
    const n = count();
    // The tracker of dynamic workspaces ignores the windows on every
    // workspace; so does this test of the last one.
    let lastEmpty = false;
    try {
        const own = (byIndex(n - 1)?.list_windows?.() ?? [])
            .filter(w => !w.is_on_all_workspaces?.());
        lastEmpty = own.length === 0;
    } catch (_e) {}
    const plan = workspacePlan(want, n, dynamic, lastEmpty);
    const time = globalThis.global?.get_current_time?.() ?? 0;
    for (let i = 0; i < plan.add; i++)
        wsMgr.append_new_workspace(false, time);
    const ws = byIndex(plan.index);
    if (ws) run?.workspaces?.set(want, ws);
    return plan.index;
}

/**
 * Puts `meta` on the workspace and the monitor of `target` (targetFor
 * of lib/terminal-layout.js), out of fullscreen first. `target.sticky`
 * true puts it on every workspace; false takes a window that asked for
 * every workspace off them; null leaves that as it is. Unless sticky,
 * the window then goes to `target.workspace` (workspaceIndex) when that
 * is an index, and stays on its workspace when it is null. A window
 * Mutter keeps on every workspace because of its screen
 * (is_always_on_all_workspaces) is never made sticky nor unstuck.
 * `target.monitorIndex` null leaves the monitor. Throws what Mutter
 * throws.
 */
export function placeScreenAndWorkspace(meta, target, run, {Meta}) {
    if (meta.is_fullscreen?.()) meta.unmake_fullscreen?.();
    if (target.sticky === true) {
        meta.stick?.();
    } else {
        if (target.sticky === false && meta.is_on_all_workspaces?.()
            && !meta.is_always_on_all_workspaces?.())
            meta.unstick?.();
        if (Number.isInteger(target.workspace)) {
            const index = workspaceIndex(target.workspace, run, {Meta});
            if (Number.isInteger(index))
                meta.change_workspace_by_index(index, false);
        }
    }
    if (Number.isInteger(target.monitorIndex)
        && meta.get_monitor?.() !== target.monitorIndex)
        meta.move_to_monitor(target.monitorIndex);
}

/**
 * Starts `argv` and resolves to the new window of terminal `app` (null
 * when none appears within WINDOW_WAIT_MS, or `app` is not one the
 * extension recognises), false when the start fails. `knownIds()` gives
 * the stable sequences of the terminal windows open before the start.
 */
export async function spawnAndWait(argv, app, run, {GLib, knownIds,
    notify, title}) {
    const known = new Set(knownIds());
    const waiter = app ? waitForWindow(app, known, run, {GLib}) : null;
    const ok = await spawnDetached(argv, {notify, title});
    if (!ok) {
        waiter?.stop(null);
        return false;
    }
    return waiter ? waiter.promise : null;
}

/**
 * Opens the window of one saved terminal entry ({app, cwds}), and its
 * tabs or extra windows (openCommands), each placed at `target` by
 * `place(meta, target)`. The terminal is the saved one when installed,
 * else the one findTerminal picks; a window of a terminal outside
 * TERMINAL_APPS cannot be recognised, so it opens unplaced. `activate`
 * focuses the new window before its ptyxis or kgx tabs open. Returns {opened,
 * lost, failed, dropped}, the counts of restoreSummary.
 */
export async function openEntry({entry, target}, run, home, {GLib,
    knownIds, place, activate = () => {}, notify, title}) {
    const r = {opened: 0, lost: 0, failed: 0, dropped: 0};
    const terminal = await findTerminal(entry.app);
    if (!terminal || run.cancelled) {
        r.failed = 1;
        return r;
    }
    const cmds = openCommands({terminal, cwds: entry.cwds, home});
    r.dropped = cmds.dropped;
    const app = terminalAppOf(terminal);
    const argvs = [cmds.window, ...cmds.extraWindows];
    for (const [k, argv] of argvs.entries()) {
        const meta = await spawnAndWait(argv, app, run, {GLib, knownIds,
            notify, title});
        if (run.cancelled) return r;
        if (meta === false) {
            if (k === 0) r.failed = 1;
            continue;
        }
        if (k === 0) r.opened = 1;
        // A terminal the extension does not recognise (xterm) is
        // opened and left where it appears: it is not lost.
        if (!meta) {
            if (k === 0 && app) r.lost = 1;
            continue;
        }
        place(meta, target);
        if (k !== 0 || !cmds.tabs.length) continue;
        try { activate(meta); } catch (_e) {}
        await sleep(run, TAB_DELAY_MS, {GLib});
        for (const tab of cmds.tabs) {
            if (run.cancelled) return r;
            await spawnDetached(tab, {notify, title});
        }
    }
    return r;
}
