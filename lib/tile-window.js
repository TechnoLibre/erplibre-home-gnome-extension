/**
 * Tiling a window on a grid of its monitor's work area: the box of a
 * pick (tileBox), its placement (TilePlacement), and the focused
 * window's geometry as the deck draws it over its grid
 * (focusedWindowRect).
 *
 * Each helper takes the gi modules, or the live object it works on, as
 * arguments: the file stays Node-importable and the unit tests drive it
 * with plain fakes.
 */

import {windowMaximizeFlags, unmaximizeWindow} from './shell-compat.js';

/**
 * When a placement checks the window again, in milliseconds after it
 * starts; the last check ends it. A maximized window's unmaximize sends
 * the client its restored size, which it may acknowledge after the
 * box's size: the window then ends at its old size unless the box is
 * applied again.
 */
export const SETTLE_MS = [150, 500];

/** At most this many applications of the box after the first. */
export const MAX_REAPPLY = 2;

/**
 * The box of the cells (col1, row1)-(col2, row2) of a gridCols x
 * gridRows grid over `workArea` ({x, y, width, height}), as {x, y,
 * width, height}; null when an argument is not an integer or the grid
 * has no cell. Corners are clamped to the grid and taken in either
 * order. Each edge is rounded on its own, so the boxes of two adjacent
 * picks share their edge and the last cell ends on the work area's.
 */
export function tileBox(workArea, gridCols, gridRows, col1, row1, col2,
    row2) {
    const args = [gridCols, gridRows, col1, row1, col2, row2];
    if (!args.every(Number.isInteger)) return null;
    if (gridCols < 1 || gridRows < 1) return null;
    const clamp = (v, n) => Math.min(Math.max(v, 0), n - 1);
    const c1 = clamp(Math.min(col1, col2), gridCols);
    const c2 = clamp(Math.max(col1, col2), gridCols);
    const r1 = clamp(Math.min(row1, row2), gridRows);
    const r2 = clamp(Math.max(row1, row2), gridRows);
    const edgeX = c => workArea.x + Math.round(c * workArea.width / gridCols);
    const edgeY = r => workArea.y
        + Math.round(r * workArea.height / gridRows);
    const x = edgeX(c1);
    const y = edgeY(r1);
    return {x, y, width: edgeX(c2 + 1) - x, height: edgeY(r2 + 1) - y};
}

/**
 * The position {x, y} that keeps `rect` inside `workArea`, moving it as
 * little as possible: a window its client keeps larger than its box
 * (minimum size, size increments) grows past the box's right and bottom
 * edges, and this brings it back. A rect larger than the area keeps its
 * left or top edge on the area's.
 */
export function keepInside(rect, workArea) {
    const fit = (pos, size, start, span) =>
        Math.max(Math.min(pos, start + span - size), start);
    return {
        x: fit(rect.x, rect.width, workArea.x, workArea.width),
        y: fit(rect.y, rect.height, workArea.y, workArea.height),
    };
}

/**
 * Puts a Meta.Window on a box and keeps it there while its state
 * settles. start() leaves fullscreen and the maximized state, then
 * moves and resizes the window to the box. The window is checked on
 * its next size change and at each SETTLE_MS, never in the turn that
 * asked for the box: a Wayland client resizes only once it acknowledges
 * the request, and until then the frame is the old one.
 *
 * A check that finds the frame off the box applies the box again,
 * MAX_REAPPLY times at most, unless the frame keeps the size a check
 * already saw: that size is the client's constraint (minimum size, size
 * increments), and the box is then only moved back inside the work
 * area, which a window larger than its box overruns. A late restore of
 * the old size is a new size, and gets the box again. When the last
 * check applies the box again, one more check follows SETTLE_MS[0]
 * later, so the last application is checked too.
 *
 * The last check, a window gone (no compositor actor) or cancel() ends
 * it: every signal and live source is released, then `onDone(reason)`
 * runs once, `reason` being 'settled' after the last check, 'gone' for
 * a window gone, 'failed' when Mutter threw, 'cancelled' for cancel().
 * A source that fired leaves the live set before it returns, as
 * GLib forgets it then and removing it again logs a critical.
 */
export class TilePlacement {
    constructor(win, box, workArea, {Meta, GLib}, onDone = () => {}) {
        this._win = win;
        this._box = box;
        this._workArea = workArea;
        this._Meta = Meta;
        this._GLib = GLib;
        this._onDone = onDone;
        this._reapplied = 0;
        this._seenSize = null;
        this._sources = new Set();
        this._idleId = 0;
        this._sizeId = 0;
        this._done = false;
    }

    start() {
        const win = this._win;
        if (win.is_fullscreen?.()) win.unmake_fullscreen();
        if (windowMaximizeFlags(win)) unmaximizeWindow(win, this._Meta);
        this._apply();
        if (typeof win.connect === 'function') {
            this._sizeId = win.connect('size-changed',
                () => this._queueCheck());
        }
        const last = SETTLE_MS.length - 1;
        SETTLE_MS.forEach((ms, i) => this._after(ms, i === last));
    }

    /**
     * A check `ms` from now; the `last` one ends the placement, or, when
     * it applied the box again, hands over to one more last check.
     */
    _after(ms, last) {
        const GLib = this._GLib;
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._sources.delete(id);
            const settled = this._check();
            if (last && !this._done) {
                if (settled) this._finish('settled');
                else this._after(SETTLE_MS[0], true);
            }
            return GLib.SOURCE_REMOVE;
        });
        this._sources.add(id);
    }

    /** Ends the placement; the window stays where it is. */
    cancel() {
        this._finish('cancelled');
    }

    _finish(reason) {
        if (this._done) return;
        this._done = true;
        const GLib = this._GLib;
        for (const id of this._sources) {
            try { GLib.source_remove(id); } catch (_e) {}
        }
        this._sources.clear();
        if (this._idleId) {
            try { GLib.source_remove(this._idleId); } catch (_e) {}
            this._idleId = 0;
        }
        if (this._sizeId) {
            try { this._win.disconnect(this._sizeId); } catch (_e) {}
            this._sizeId = 0;
        }
        this._onDone(reason);
    }

    /**
     * A size change runs the check from an idle source, never from the
     * signal itself: Mutter emits it while it resizes, and a resize
     * from inside it would re-enter.
     */
    _queueCheck() {
        if (this._done || this._idleId) return;
        const GLib = this._GLib;
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._idleId = 0;
            this._check();
            return GLib.SOURCE_REMOVE;
        });
    }

    _gone() {
        try {
            return this._win.get_compositor_private?.() === null;
        } catch (_e) {
            return true;
        }
    }

    /**
     * Checks the frame against the box. False when it applied the box
     * again, so the frame is not known yet; true otherwise.
     */
    _check() {
        if (this._done) return true;
        if (this._gone()) {
            this._finish('gone');
            return true;
        }
        try {
            const r = this._win.get_frame_rect();
            const b = this._box;
            if (r.x === b.x && r.y === b.y && r.width === b.width
                && r.height === b.height)
                return true;
            const size = `${r.width}x${r.height}`;
            const constrained = size === this._seenSize
                && (r.width !== b.width || r.height !== b.height);
            this._seenSize = size;
            if (!constrained && this._reapplied < MAX_REAPPLY) {
                this._reapplied++;
                this._apply();
                return false;
            }
            this._keepInside(r);
        } catch (e) {
            console.log(`[ERPLibreHome] tile: ${e.message}`);
            this._finish('failed');
        }
        return true;
    }

    _apply() {
        const {x, y, width, height} = this._box;
        this._win.move_frame(true, x, y);
        this._win.move_resize_frame(true, x, y, width, height);
    }

    _keepInside(r) {
        const pos = keepInside(r, this._workArea);
        if (pos.x !== r.x || pos.y !== r.y)
            this._win.move_frame(true, pos.x, pos.y);
    }
}

/**
 * The geometry of Meta.Window `win` against its monitor, as
 * GetFocusedWindowRect answers it: {ok: true, id, window: {x, y, width,
 * height} (its frame), workArea: {x, y, width, height} (of its
 * monitor), monitor, maximized (Meta.MaximizeFlags as an integer, 0
 * when not maximized), fullscreen}; {ok: false} without a window or
 * when Mutter fails to answer.
 */
export function focusedWindowRect(win) {
    if (!win) return {ok: false};
    try {
        const rect = win.get_frame_rect();
        const monitor = win.get_monitor();
        const wa = win.get_work_area_for_monitor(monitor);
        const id = win.get_stable_sequence?.() ?? win.get_id?.() ?? 0;
        return {
            ok: true,
            id: String(id),
            window: {x: rect.x, y: rect.y, width: rect.width,
                height: rect.height},
            workArea: {x: wa.x, y: wa.y, width: wa.width, height: wa.height},
            monitor,
            maximized: windowMaximizeFlags(win) | 0,
            fullscreen: Boolean(win.is_fullscreen?.()),
        };
    } catch (_e) {
        return {ok: false};
    }
}
