/**
 * Probes of the external programs the indicators run. GJS-only: the
 * probe looks the name up on PATH through GLib.
 *
 * A feature whose program is missing does not run, and says why in one
 * notification per program for the life of the shell process: a click
 * repeated, or a timer, does not repeat it.
 */

const _noticed = new Set();

/**
 * True when `name` is on PATH. Otherwise false, after `notify(title,
 * hint)` the first time this name is found missing.
 */
export async function requireProgram(name, {notify, title = 'ERPLibre Home',
    hint} = {}) {
    const {default: GLib} = await import('gi://GLib');
    if (GLib.find_program_in_path(name)) return true;
    if (!_noticed.has(name)) {
        _noticed.add(name);
        try {
            notify?.(title, hint ?? `${name} is missing`);
        } catch (_e) {}
    }
    return false;
}

/** Forgets the notices given: a test starts from a fresh session. */
export function resetProgramNotices() {
    _noticed.clear();
}
