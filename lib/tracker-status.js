/**
 * The state of the third-party Tracker extension, as the D-Bus methods
 * TrackerStatus and AddTrackerTimerWithReason report it. Every function
 * takes the object Main.extensionManager.lookup() gives (or null) and
 * imports nothing, so the unit tests drive it with plain objects.
 *
 * The Tracker extension has no public API: its indicator, `_timers` and
 * `_addNewTimer` are private members. A Tracker release that renames them
 * reads as `tracker_api_changed`, never as an empty list of timers.
 */

export const TRACKER_UUID = 'tracker@aliakseiz.github.com';

/**
 * The failure reasons, in the order they are checked. An empty reason
 * goes with `ok: true`.
 * - `tracker_absent`: the Shell does not know the extension;
 * - `tracker_disabled`: it is installed and not enabled;
 * - `tracker_error`: the Shell failed to load it, or it does not
 *   support the running Shell;
 * - `tracker_api_changed`: it is enabled, and its indicator, `_timers`
 *   or `_addNewTimer` is missing, or `_addNewTimer` throws or adds no
 *   timer.
 */
export const TRACKER_REASONS = Object.freeze([
    'tracker_absent', 'tracker_disabled', 'tracker_error',
    'tracker_api_changed']);

// ExtensionState numbers, the same in GNOME Shell 45 to 51: 1 ENABLED
// (named ACTIVE in later Shells), 3 ERROR, 4 OUT_OF_DATE. The Shell 50
// names in order: 1 ACTIVE, 2 INACTIVE, 3 ERROR, 4 OUT_OF_DATE,
// 5 DOWNLOADING, 6 INITIALIZED, 7 DEACTIVATING, 8 ACTIVATING. Every
// value but 1, 3 and 4 means « not running now ».
const STATE_ACTIVE = 1;
const ERROR_STATES = new Set([3, 4]);

/**
 * {indicator, reason, state}: the Tracker's panel indicator when the
 * extension runs, else null and the reason. `state` is the Shell's
 * ExtensionState number, -1 when the extension is absent.
 */
export function trackerIndicator(ext) {
    if (!ext)
        return {indicator: null, reason: 'tracker_absent', state: -1};
    const state = Number.isInteger(ext.state) ? ext.state : -1;
    if (ERROR_STATES.has(state))
        return {indicator: null, reason: 'tracker_error', state};
    if (state !== STATE_ACTIVE)
        return {indicator: null, reason: 'tracker_disabled', state};
    let indicator = null;
    try { indicator = ext.stateObj?._indicator ?? null; } catch (_e) {}
    if (!indicator || !Array.isArray(indicator._timers))
        return {indicator: null, reason: 'tracker_api_changed', state};
    return {indicator, reason: '', state};
}

/** The wire form of one Tracker timer, as ListTrackerTimers gives it. */
export function timerRecord(t) {
    return {
        id: t.id, name: t.name ?? '',
        running: !!t.running,
        elapsed: Math.round(t.timeElapsed || 0),
    };
}

/**
 * TrackerStatus's answer: `{ok, reason, state, timers}`, `timers` the
 * records of timerRecord, empty unless `ok`.
 */
export function trackerStatus(ext) {
    const {indicator, reason, state} = trackerIndicator(ext);
    if (!indicator)
        return {ok: false, reason, state, timers: []};
    return {ok: true, reason: '', state,
        timers: indicator._timers.map(timerRecord)};
}

/**
 * Adds a timer through the Tracker's `_addNewTimer`. Gives `{ok, reason,
 * id, timer}`: on success the new timer object itself in `timer` (the
 * caller opens its editor), and its id; otherwise `id` empty, `timer`
 * null and the reason.
 */
export function addTrackerTimer(ext) {
    const {indicator, reason} = trackerIndicator(ext);
    const failed = (why) => ({ok: false, reason: why, id: '', timer: null});
    if (!indicator)
        return failed(reason);
    if (typeof indicator._addNewTimer !== 'function')
        return failed('tracker_api_changed');
    const before = new Set(indicator._timers.map(t => t.id));
    try {
        indicator._addNewTimer();
    } catch (_e) {
        return failed('tracker_api_changed');
    }
    const timer = (Array.isArray(indicator._timers) ? indicator._timers : [])
        .find(t => !before.has(t.id));
    if (!timer || typeof timer.id !== 'string' || !timer.id)
        return failed('tracker_api_changed');
    return {ok: true, reason: '', id: timer.id, timer};
}
