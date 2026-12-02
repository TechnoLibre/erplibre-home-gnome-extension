/**
 * Applies the `workspace-layout` key and the grid's keys
 * (`workspace-grid-fixed`, `workspace-grid-rows`,
 * `workspace-grid-columns`) in the Shell (pure helpers:
 * lib/workspace-layout.js).
 *
 * WorkspaceLayoutController writes the layout to Mutter through
 * override_workspace_layout and follows the keys and the workspace
 * count. It never writes GNOME's own settings: extension.js starts and
 * stops it at each enable and disable, and at each screen lock and
 * unlock while `keep-active-when-locked` is false, and a setting written
 * from there would change each time. The fixed number of workspaces a
 * grid wants is the preferences' explicit button.
 *
 * GridSwitchAnimation makes the switch animation slide along the real
 * direction in a grid; GNOME Shell slides every switch sideways unless
 * the layout is a single column (ui/workspaceAnimation.js). The
 * direction is the one Mutter gives the switch, read from its own grid,
 * so a grid filled column by column slides as it is laid out.
 *
 * GridDynamicWorkspaces replaces GNOME Shell's dynamic workspace policy
 * while a grid runs on dynamic workspaces: GNOME's keeps a single empty
 * workspace at the end and removes an empty one in the middle, and its
 * insertWorkspace shifts every later workspace by one; both move
 * workspaces to another cell of the grid.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as WorkspaceAnimation
    from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';

import {PrototypePatches} from './prototype-patch.js';
import {DEFAULT_LAYOUT, DIRECTIONS, GRID_COLUMNS_KEY, GRID_FIXED_KEY,
    GRID_ROWS_KEY, LAYOUT_KEY, containerAt, directionOffset, gridSpec,
    gridWorkspacePlan, normalizeMode, overrideArgs, pairOffset, progressAt,
    sameArgs}
    from './workspace-layout.js';
import {systemSettings} from './workspaces.js';

const MUTTER_SCHEMA = 'org.gnome.mutter';
const DYNAMIC_KEY = 'dynamic-workspaces';

// Instance property of a MonitorGroup laid out by GridSwitchAnimation:
// the position {x, y} of its second workspace, the first being at (0, 0).
const PAIR_PROP = '_erplibreGridPair';

// GNOME Shell's WORKSPACE_SPACING, should a release stop exporting it.
const _FALLBACK_SPACING = 100;

/** The lowercase name of a Meta.MotionDirection value, null if unknown. */
function directionName(value) {
    for (const name of DIRECTIONS) {
        if (Meta.MotionDirection?.[name.toUpperCase()] === value)
            return name;
    }
    return null;
}

/** Whether `workspace` holds a fullscreen window on monitor `index`. */
function hasFullscreen(workspace, index) {
    const wins = workspace?.list_windows?.() ?? [];
    return wins.some(w => w.get_monitor?.() === index && w.is_fullscreen?.());
}

/**
 * Lays out the two workspaces of MonitorGroup `mg`, made for a switch
 * from `from` to `to` in `direction`, along that direction, and marks it
 * so that the overridden members below drive it. A group that is not
 * that pair, or a direction without an offset, is left to the Shell.
 * Everything is computed before the first actor moves, so a throw leaves
 * the group as the Shell made it.
 */
function placePair(mg, {from, to, direction}) {
    const groups = mg._workspaceGroups;
    const offset = directionOffset(direction);
    if (!offset || !mg._container || groups?.length !== 2) return;
    const first = groups[0].workspace?.index?.();
    const second = groups[1].workspace?.index?.();
    const fromFirst = first === from && second === to;
    if (!fromFirst && !(first === to && second === from)) return;

    const monitor = mg._monitor;
    const scale = St.ThemeContext?.get_for_stage?.(global.stage)
        ?.scale_factor;
    const spacing = (WorkspaceAnimation.WORKSPACE_SPACING
        ?? _FALLBACK_SPACING) * (Number.isFinite(scale) ? scale : 1);
    // The top bar covers the top of the primary monitor: the Shell
    // shortens a vertical step by its height unless the lower workspace
    // is fullscreen there, which hides the bar.
    let panelShift = 0;
    if (offset.dy !== 0 && monitor.index === Main.layoutManager.primaryIndex) {
        const secondLower = pairOffset(offset, fromFirst,
            {width: 0, height: 1}).y > 0;
        const lower = (secondLower ? groups[1] : groups[0]).workspace;
        if (!hasFullscreen(lower, monitor.index))
            panelShift = Main.panel?.height ?? 0;
    }
    const v = pairOffset(offset, fromFirst, {width: monitor.width,
        height: monitor.height, spacing, panelShift});

    groups[0].set_position(0, 0);
    groups[1].set_position(v.x, v.y);
    mg[PAIR_PROP] = v;
    mg.progress = fromFirst ? 0 : 1;
}

/**
 * The grid switch animation, installed by install() and removed by
 * remove(). It overrides, on GNOME Shell's classes:
 *   - WorkspaceAnimationController.animateSwitch: notes the switch
 *     (from, to, direction) while the Shell builds its MonitorGroups;
 *   - MonitorGroup._init: lays out the pair of a noted switch along its
 *     direction (placePair);
 *   - MonitorGroup.progress and _getWorkspaceGroupProgress: for a pair
 *     so laid out, progress 0 is the first workspace and 1 the second,
 *     and the container moves on the line between them.
 * Every other MonitorGroup (a swipe gesture, the overview) runs the
 * Shell's own members unchanged. install() returns false and changes
 * nothing when one of these members is missing; it then keeps returning
 * false without trying again, until remove() resets it.
 */
export class GridSwitchAnimation {
    constructor({log = () => {}} = {}) {
        this._log = log;
        this._patches = new PrototypePatches();
        this._unavailable = false;
    }

    get installed() {
        return this._patches.active;
    }

    install() {
        if (this.installed) return true;
        if (this._unavailable) return false;
        const controller = WorkspaceAnimation.WorkspaceAnimationController
            ?.prototype;
        const group = WorkspaceAnimation.MonitorGroup?.prototype;
        const log = this._log;
        let pending = null;
        try {
            this._patches.override(controller, 'animateSwitch', orig => ({
                value(from, to, direction, ...rest) {
                    pending = {from, to, direction: directionName(direction)};
                    try {
                        return orig.value.call(this, from, to, direction,
                            ...rest);
                    } finally {
                        pending = null;
                    }
                },
            }));
            this._patches.override(group, '_init', orig => ({
                value(...args) {
                    orig.value.apply(this, args);
                    if (!pending) return;
                    try {
                        placePair(this, pending);
                    } catch (e) {
                        delete this[PAIR_PROP];
                        log(`grid switch: ${e.message}`);
                    }
                },
            }));
            this._patches.override(group, 'progress', orig => {
                if (!orig.get || !orig.set)
                    throw new Error('progress is not an accessor');
                return {
                    get() {
                        const v = this[PAIR_PROP];
                        if (!v) return orig.get.call(this);
                        return progressAt({x: this._container.x,
                            y: this._container.y}, v);
                    },
                    set(p) {
                        const v = this[PAIR_PROP];
                        if (!v) {
                            orig.set.call(this, p);
                            return;
                        }
                        const c = containerAt(p, v);
                        this._container.set_position(c.x, c.y);
                        this.notify('progress');
                    },
                };
            });
            this._patches.override(group, '_getWorkspaceGroupProgress',
                orig => ({
                    value(g) {
                        if (!this[PAIR_PROP]) return orig.value.call(this, g);
                        return this._workspaceGroups.indexOf(g) === 1 ? 1 : 0;
                    },
                }));
        } catch (e) {
            this._patches.restoreAll();
            this._unavailable = true;
            log(`grid switch animation unavailable: ${e.message}`);
            return false;
        }
        return true;
    }

    remove() {
        this._patches.restoreAll();
        this._unavailable = false;
    }
}

/**
 * GNOME's emptiness array for the workspaces of `tracker`, computed as
 * WorkspaceTracker._checkWorkspaces computes it (ui/windowManager.js):
 * `true` for an empty workspace, `false` for a used one. A workspace is
 * used when its last removed window is a splash screen, a dialog or a
 * modal dialog (the grace period of an application's first window),
 * while it is kept alive (`_keepAliveId`), when a startup sequence
 * targets it, or when it holds a window that is not on all workspaces.
 * The active workspace is left to gridWorkspacePlan.
 */
function trackerEmptiness(tracker, wsMgr) {
    const empty = [];
    const T = Meta.WindowType;
    const graced = [T.SPLASHSCREEN, T.DIALOG, T.MODAL_DIALOG];
    for (let i = 0; i < tracker._workspaces.length; i++) {
        const ws = tracker._workspaces[i];
        const last = ws._lastRemovedWindow;
        empty[i] = !((last && graced.includes(last.get_window_type()))
            || ws._keepAliveId);
    }
    const sequences = Shell.WindowTracker.get_default()
        .get_startup_sequences();
    for (const seq of sequences) {
        const index = seq.get_workspace();
        if (index >= 0 && index <= wsMgr.n_workspaces) empty[index] = false;
    }
    for (const actor of global.get_window_actors()) {
        const win = actor.get_meta_window();
        if (win.is_on_all_workspaces()) continue;
        empty[win.get_workspace().index()] = false;
    }
    return empty;
}

/**
 * The grid's _checkWorkspaces, run on `tracker` (GNOME's
 * WorkspaceTracker) for the grid `grid` (gridSpec): GNOME's
 * early returns (off without dynamic workspaces, retried while the
 * tracker is paused), then gridWorkspacePlan applied with the calls
 * GNOME makes.
 */
function gridCheckWorkspaces(tracker, grid) {
    const {fixed, span} = gridSpec(grid);
    if (!Meta.prefs_get_dynamic_workspaces()) {
        tracker._checkWorkspacesId = 0;
        return GLib.SOURCE_REMOVE;
    }
    if (tracker._pauseWorkspaceCheck) return GLib.SOURCE_CONTINUE;

    const wsMgr = global.workspace_manager;
    const plan = gridWorkspacePlan({
        empty: trackerEmptiness(tracker, wsMgr),
        count: wsMgr.n_workspaces,
        active: wsMgr.get_active_workspace_index(),
        span,
        fixed,
    });
    for (let k = 0; k < plan.append; k++)
        wsMgr.append_new_workspace(false, global.get_current_time());
    for (const i of plan.removeIndices) {
        wsMgr.remove_workspace(tracker._workspaces[i],
            global.get_current_time());
    }
    tracker._checkWorkspacesId = 0;
    return GLib.SOURCE_REMOVE;
}

/**
 * The grid's dynamic workspace policy, installed by install() and
 * removed by remove(). It overrides:
 *   - on the prototype of GNOME Shell's WorkspaceTracker
 *     (Main.wm._workspaceTracker; the class is not exported),
 *     _checkWorkspaces by gridCheckWorkspaces with the grid `grid()`
 *     gives at each run (gridSpec: the fixed side and its size). A run that throws falls back to GNOME's own check. A run
 *     queued before remove() runs GNOME's check;
 *   - on the prototype of Main.wm (GNOME Shell's WindowManager),
 *     insertWorkspace(pos) by a call that inserts nothing. GNOME's
 *     appends a workspace and moves every window at index >= pos one
 *     index up, which changes the cell of each of them. Its two callers
 *     then go on with the workspaces as they are: a window moved left
 *     from the first workspace (move-to-workspace-left) stays on it, at
 *     the grid's edge, and a window or an application dropped on a gap
 *     between the overview's thumbnails goes to the workspace right
 *     after the gap. A Shell without that member keeps GNOME's
 *     insertion, logged.
 *
 * install() returns false and changes nothing when the tracker, its
 * members or the globals the check reads are missing or not what they
 * are in GNOME Shell; it then keeps returning false without trying
 * again, until remove() resets it. install() and remove() queue a check
 * (requeue) so that the count follows at once; remove({queue: false})
 * leaves the next check to GNOME.
 */
export class GridDynamicWorkspaces {
    constructor({grid = () => 2, log = () => {}} = {}) {
        this._gridOf = grid;
        this._log = log;
        this._patches = new PrototypePatches();
        this._unavailable = false;
        this._tracker = null;
    }

    get installed() {
        return this._patches.active;
    }

    install() {
        if (this.installed) return true;
        if (this._unavailable) return false;
        const tracker = Main.wm?._workspaceTracker ?? null;
        const self = this;
        try {
            const missing = trackerShapeError(tracker);
            if (missing) throw new Error(missing);
            this._patches.override(Object.getPrototypeOf(tracker),
                '_checkWorkspaces', orig => ({
                    value(...args) {
                        if (!self.installed)
                            return orig.value.apply(this, args);
                        try {
                            return gridCheckWorkspaces(this,
                                self._gridOf());
                        } catch (e) {
                            self._log(`grid workspaces: ${e.message}`);
                            return orig.value.apply(this, args);
                        }
                    },
                }));
            const wmProto = Main.wm ? Object.getPrototypeOf(Main.wm) : null;
            if (typeof (wmProto && Object.getOwnPropertyDescriptor(wmProto,
                'insertWorkspace'))?.value === 'function') {
                this._patches.override(wmProto, 'insertWorkspace', orig => ({
                    value(...args) {
                        if (!self.installed)
                            return orig.value.apply(this, args);
                        return undefined;
                    },
                }));
            } else {
                this._log('grid workspaces: no insertWorkspace, '
                    + 'GNOME inserts workspaces');
            }
        } catch (e) {
            this._patches.restoreAll();
            this._unavailable = true;
            this._log(`grid dynamic workspaces unavailable: ${e.message}`);
            return false;
        }
        this._tracker = tracker;
        this.requeue();
        return true;
    }

    remove({queue = true} = {}) {
        const wasInstalled = this.installed;
        this._patches.restoreAll();
        this._unavailable = false;
        if (wasInstalled && queue) this.requeue();
        this._tracker = null;
    }

    /**
     * Queues a check of the workspaces on the tracker. A check already
     * queued is cancelled first: it is bound to the _checkWorkspaces of
     * the moment it was queued, which may be the one just replaced.
     */
    requeue() {
        const tracker = this._tracker;
        if (!tracker) return;
        try {
            const id = tracker._checkWorkspacesId;
            if (id) {
                global.compositor.get_laters().remove(id);
                tracker._checkWorkspacesId = 0;
            }
        } catch (_e) {}
        try {
            tracker._queueCheckWorkspaces();
        } catch (e) {
            this._log(`grid workspaces: ${e.message}`);
        }
    }
}

/**
 * Why `tracker` is not GNOME Shell's WorkspaceTracker as
 * GridDynamicWorkspaces expects it, null when it is.
 */
function trackerShapeError(tracker) {
    if (!tracker || typeof tracker !== 'object')
        return 'no workspace tracker';
    const proto = Object.getPrototypeOf(tracker);
    const own = proto && Object.getOwnPropertyDescriptor(proto,
        '_checkWorkspaces');
    if (typeof own?.value !== 'function')
        return 'no _checkWorkspaces on the tracker class';
    if (Object.prototype.hasOwnProperty.call(tracker, '_checkWorkspaces'))
        return '_checkWorkspaces is set on the tracker itself';
    if (typeof tracker._queueCheckWorkspaces !== 'function')
        return 'no _queueCheckWorkspaces';
    if (!Array.isArray(tracker._workspaces))
        return 'no _workspaces list';
    if (typeof Meta.prefs_get_dynamic_workspaces !== 'function'
        || typeof Shell.WindowTracker?.get_default !== 'function'
        || typeof global.get_window_actors !== 'function')
        return 'a Shell call the check needs is missing';
    return null;
}

/**
 * Keeps Mutter's workspace layout on the `workspace-layout` key:
 * enable() applies it and follows the layout keys and the workspace
 * count, disable() stops following them and writes GNOME's layout back
 * when it had been changed.
 *
 * 'horizontal' leaves Mutter as it is, unless the extension itself had
 * set another layout: a layout written by someone else stays. A grid
 * fixes its rows or its columns (`workspace-grid-fixed`); the other side
 * follows the workspace count, so a count change writes the layout
 * again; an unchanged layout is not written twice. The grid switch
 * animation is installed in grid mode only, the grid's dynamic workspace
 * policy (GridDynamicWorkspaces) in grid mode while `dynamic-workspaces`
 * of org.gnome.mutter is true. That key is read and followed, never
 * written.
 */
export class WorkspaceLayoutController {
    constructor({settings, workspaceManager = null, mutterSettings,
        log = () => {}} = {}) {
        this._settings = settings;
        this._wsMgr = workspaceManager
            ?? globalThis.global?.workspace_manager ?? null;
        // undefined: looked up at enable(); null: no org.gnome.mutter.
        this._mutterGiven = mutterSettings;
        this._mutter = null;
        this._log = log;
        this._applied = null;
        // The grid of the last apply(), gridSpec; null before the first.
        this._spec = null;
        this._grid = new GridSwitchAnimation({log});
        this._dynamic = new GridDynamicWorkspaces({log,
            grid: () => this._spec});
        this._sigs = [];
    }

    /** The arguments last written by this controller, null for none. */
    get applied() {
        return this._applied;
    }

    get gridAnimation() {
        return this._grid;
    }

    get gridWorkspaces() {
        return this._dynamic;
    }

    enable() {
        const watch = (obj, signal) => {
            if (obj) this._sigs.push([obj, obj.connect(signal,
                () => this.apply())]);
        };
        watch(this._settings, `changed::${LAYOUT_KEY}`);
        for (const key of [GRID_FIXED_KEY, GRID_ROWS_KEY, GRID_COLUMNS_KEY])
            watch(this._settings, `changed::${key}`);
        watch(this._wsMgr, 'notify::n-workspaces');
        if (this._mutterGiven !== undefined) {
            this._mutter = this._mutterGiven;
        } else {
            try {
                this._mutter = systemSettings(Gio, MUTTER_SCHEMA);
            } catch (e) {
                this._mutter = null;
                this._log(`workspace layout: ${e.message}`);
            }
        }
        watch(this._mutter, `changed::${DYNAMIC_KEY}`);
        this.apply();
    }

    disable() {
        for (const [obj, id] of this._sigs) {
            try { obj.disconnect(id); } catch (_e) {}
        }
        this._sigs = [];
        this._grid.remove();
        // No check queued: GNOME's policy takes over at its next check.
        this._dynamic.remove({queue: false});
        this._mutter = null;
        if (this._applied) this._write(DEFAULT_LAYOUT);
        this._applied = null;
    }

    apply() {
        let mode = 'horizontal';
        const keys = {};
        try {
            mode = normalizeMode(this._settings?.get_string(LAYOUT_KEY));
            keys.fixed = this._settings?.get_string(GRID_FIXED_KEY);
            keys.rows = this._settings?.get_int(GRID_ROWS_KEY);
            keys.columns = this._settings?.get_int(GRID_COLUMNS_KEY);
        } catch (_e) {}
        const spec = gridSpec(keys);
        const count = this._wsMgr?.get_n_workspaces?.()
            ?? this._wsMgr?.n_workspaces ?? 1;

        if (mode === 'horizontal') {
            if (this._applied) this._write(DEFAULT_LAYOUT);
            this._applied = null;
        } else {
            const args = overrideArgs(mode, spec, count);
            if (!sameArgs(args, this._applied) && this._write(args))
                this._applied = args;
        }

        if (mode === 'grid') this._grid.install();
        else this._grid.remove();

        let dynamic = false;
        try {
            dynamic = !!this._mutter?.get_boolean(DYNAMIC_KEY);
        } catch (_e) {}
        const changed = spec.fixed !== this._spec?.fixed
            || spec.span !== this._spec?.span;
        this._spec = spec;
        if (mode === 'grid' && dynamic) {
            const was = this._dynamic.installed;
            if (this._dynamic.install() && was && changed)
                this._dynamic.requeue();
        } else {
            this._dynamic.remove();
        }
    }

    /** override_workspace_layout with `args`; false when it failed. */
    _write(args) {
        try {
            this._wsMgr.override_workspace_layout(
                Meta.DisplayCorner[args.corner], args.vertical, args.rows,
                args.columns);
            return true;
        } catch (e) {
            this._log(`workspace layout: ${e.message}`);
            return false;
        }
    }
}
