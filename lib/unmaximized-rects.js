/**
 * The frame each window takes back when it leaves the maximized state.
 * Mutter keeps that frame (its saved rectangle) but gives it no getter,
 * so UnmaximizedRects follows every window and keeps its last frame
 * while it is neither maximized in any direction nor fullscreen. Once
 * the window is maximized, that frame is the one Mutter restores.
 *
 * A window already maximized when the tracking starts, or opened
 * maximized, has no known frame until it leaves that state once.
 *
 * The frame is kept with the monitor that held the window and the
 * origin of that monitor's work area. A window moved to another monitor
 * while maximized has its frame moved by the difference of the two
 * origins, so it stays at the same place relative to its work area; when
 * the work area of either monitor cannot be read, the frame is dropped.
 *
 * The module imports no gi:// module: the display and the windows are
 * handed in, and the tests drive it with plain fakes.
 */

import {windowMaximizeFlags} from './shell-compat.js';

/** Meta.MaximizeFlags.BOTH: maximized horizontally and vertically. */
export const MAXIMIZE_BOTH = 3;

const SIGNALS = ['size-changed', 'position-changed'];

/** The frame of `win` as {x, y, w, h}; null when it has no size. */
function _frame(win) {
    try {
        const r = win.get_frame_rect();
        if (!Number.isInteger(r?.width) || !Number.isInteger(r?.height)
            || r.width <= 0 || r.height <= 0)
            return null;
        return {x: r.x, y: r.y, w: r.width, h: r.height};
    } catch (_e) {
        return null;
    }
}

/** The monitor index of `win`, null when it cannot be read. */
function _monitor(win) {
    try {
        const m = win.get_monitor?.();
        return Number.isInteger(m) ? m : null;
    } catch (_e) {
        return null;
    }
}

/** The origin {x, y} of the work area of the monitor of `win`, or null. */
function _origin(win) {
    try {
        const a = win.get_work_area_current_monitor?.();
        if (!Number.isInteger(a?.x) || !Number.isInteger(a?.y)) return null;
        return {x: a.x, y: a.y};
    } catch (_e) {
        return null;
    }
}

/** True when `win` is maximized in some direction or fullscreen. */
function _sized(win) {
    try {
        if (Number(windowMaximizeFlags(win))) return true;
    } catch (_e) {}
    try {
        return Boolean(win.is_fullscreen?.());
    } catch (_e) {
        return false;
    }
}

/**
 * Follows the windows of `display` (a Meta.Display): those listed by
 * `listWindows()` when start() runs, then each one its 'window-created'
 * signal brings. A window is forgotten at its 'unmanaged' signal.
 */
export class UnmaximizedRects {
    constructor(display, listWindows = () => []) {
        this._display = display;
        this._listWindows = listWindows;
        this._windows = new Map();
        this._createdId = 0;
    }

    start() {
        if (this._createdId) return;
        try {
            this._createdId = this._display.connect('window-created',
                (_d, win) => this._watch(win));
        } catch (_e) {
            this._createdId = 0;
        }
        let list = [];
        try { list = this._listWindows() ?? []; } catch (_e) {}
        for (const win of list) this._watch(win);
    }

    stop() {
        if (this._createdId) {
            try { this._display.disconnect(this._createdId); } catch (_e) {}
            this._createdId = 0;
        }
        for (const win of [...this._windows.keys()]) this._forget(win);
    }

    /**
     * The absolute frame `win` takes back out of the maximized state:
     * its last frame seen out of that state, null when none was seen.
     */
    get(win) {
        return this._windows.get(win)?.rect ?? null;
    }

    _watch(win) {
        if (!win || this._windows.has(win)) return;
        const entry = {rect: null, monitor: null, origin: null, ids: []};
        this._windows.set(win, entry);
        const note = () => {
            if (_sized(win)) {
                const monitor = _monitor(win);
                if (!entry.rect || monitor === entry.monitor) return;
                const origin = _origin(win);
                if (!origin || !entry.origin) {
                    entry.rect = null;
                    return;
                }
                entry.rect = {...entry.rect,
                    x: entry.rect.x + origin.x - entry.origin.x,
                    y: entry.rect.y + origin.y - entry.origin.y};
                entry.monitor = monitor;
                entry.origin = origin;
                return;
            }
            const rect = _frame(win);
            if (!rect) return;
            entry.rect = rect;
            entry.monitor = _monitor(win);
            entry.origin = _origin(win);
        };
        try {
            for (const name of SIGNALS) entry.ids.push(win.connect(name, note));
            entry.ids.push(win.connect('unmanaged', () => this._forget(win)));
        } catch (_e) {}
        note();
    }

    _forget(win) {
        const entry = this._windows.get(win);
        if (!entry) return;
        this._windows.delete(win);
        for (const id of entry.ids) {
            try { win.disconnect(id); } catch (_e) {}
        }
    }
}
