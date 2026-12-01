/**
 * The monitors behind each monitor index of the Shell, read from Mutter's
 * monitor manager. Written like lib/shell-compat.js: every function takes
 * the live object it reads and tests each method before calling it, so
 * the file stays Node-importable and the tests drive it with plain fakes.
 *
 * A monitor index (Meta.Window.get_monitor(), Main.layoutManager.monitors)
 * is a LOGICAL monitor: two mirrored screens share one, so each index
 * holds a list of physical monitors.
 */

function _call(obj, name, fallback = null) {
    try {
        return typeof obj?.[name] === 'function' ? obj[name]() : fallback;
    } catch (_e) {
        return fallback;
    }
}

function _list(value) {
    return Array.isArray(value) ? value : [];
}

/**
 * One physical monitor (Meta.Monitor) as {connector, vendor, product,
 * serial, displayName, builtin}. A getter missing from this Mutter, or
 * failing, gives null (false for `builtin`).
 */
export function describeMonitor(m) {
    return {
        connector: _call(m, 'get_connector'),
        vendor: _call(m, 'get_vendor'),
        product: _call(m, 'get_product'),
        serial: _call(m, 'get_serial'),
        displayName: _call(m, 'get_display_name'),
        builtin: Boolean(_call(m, 'is_builtin', false)),
    };
}

/**
 * [{index, monitors: [describeMonitor…]}] from a Meta.MonitorManager, in
 * index order; [] when it lacks get_logical_monitors. The index is the
 * logical monitor's get_number(), the number Meta.Window.get_monitor()
 * returns; a logical monitor without it takes its position in the list.
 */
export function monitorsFromManager(manager) {
    const logical = _call(manager, 'get_logical_monitors', []);
    if (!Array.isArray(logical)) return [];
    return logical.map((lm, i) => {
        const n = _call(lm, 'get_number');
        return {
            index: Number.isInteger(n) ? n : i,
            monitors: _list(_call(lm, 'get_monitors', []))
                .map(describeMonitor),
        };
    }).sort((a, b) => a.index - b.index);
}

/**
 * [{index, monitors: []}] for `count` monitor indexes: what is known when
 * the monitor manager cannot be read, the index alone.
 */
export function monitorsFromCount(count) {
    const n = Number.isInteger(count) && count > 0 ? count : 0;
    return Array.from({length: n}, (_v, index) => ({index, monitors: []}));
}

/**
 * The monitor manager of the running Shell: `global.backend`'s from
 * GNOME 45 on, Meta.MonitorManager.get() before; null when neither
 * exists.
 */
export function monitorManagerOf(globalObj, Meta) {
    const viaBackend = _call(globalObj?.backend, 'get_monitor_manager');
    if (viaBackend) return viaBackend;
    return _call(Meta?.MonitorManager, 'get');
}
