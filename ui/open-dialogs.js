/**
 * The extension's dialogs that are still on screen, whatever opened them
 * (a panel menu, a D-Bus call). Each dialog class of ui/ calls
 * trackDialog() from its _init; the dialog leaves the set when it is
 * destroyed, which a ModalDialog does once closed.
 *
 * closeOpenDialogs() is what the extension calls when its user part
 * stops, at disable() and at the screen lock. A ModalDialog lives in
 * Main.layoutManager.modalDialogGroup, drawn above the lock screen and
 * inside the shield's grab: one left open there stays visible and keeps
 * taking input while the screen is locked.
 */

const _open = new Set();

/** Records `dialog` as open until its 'destroy'; returns it. */
export function trackDialog(dialog) {
    _open.add(dialog);
    try {
        dialog.connect('destroy', () => _open.delete(dialog));
    } catch (_e) {}
    return dialog;
}

/**
 * Closes every tracked dialog without running its confirm action, and
 * empties the set. Returns how many were closed.
 */
export function closeOpenDialogs() {
    const dialogs = [..._open];
    _open.clear();
    for (const dialog of dialogs) {
        try { dialog.close(); } catch (_e) {}
    }
    return dialogs.length;
}

/** How many tracked dialogs are open. */
export function openDialogCount() {
    return _open.size;
}
