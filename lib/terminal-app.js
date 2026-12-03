/**
 * Terminal emulators known to the extension: which one to start, with
 * which argv, and which windows belong to one. Pure: no gi:// import, so
 * node unit tests load it as it is.
 *
 * The `terminal-app` GSettings key holds one of TERMINAL_APP_CHOICES.
 * 'auto' takes the first of TERMINAL_ORDER found in PATH; a named one is
 * taken when it is installed, and 'auto' applies otherwise, so a setting
 * copied from a machine that has another terminal still opens one.
 */

/** Terminals the extension drives fully: the named values of the key. */
export const TERMINAL_APPS = ['ptyxis', 'gnome-terminal', 'kgx'];

/** Values of the `terminal-app` key. */
export const TERMINAL_APP_CHOICES = ['auto', ...TERMINAL_APPS];

/**
 * The order in which 'auto' tries the terminals: ptyxis, GNOME's default
 * one, then gnome-terminal, xterm and kgx. This is the one order of the
 * extension; the "No terminal found" notices name the terminals in it.
 * xterm is no value of the key and has no working-directory option;
 * buildTerminalArgv (lib/spawn.js) gives it a `cd` instead.
 */
export const TERMINAL_ORDER = ['ptyxis', 'gnome-terminal', 'xterm', 'kgx'];

/**
 * The terminal to start: `pref` when it is one of TERMINAL_APPS and
 * `hasProgram(pref)` is true, else the first of `order` that `hasProgram`
 * accepts, else null. A `hasProgram` that throws counts as a missing
 * program.
 */
export function pickTerminal(pref, hasProgram, order = TERMINAL_ORDER) {
    const has = name => {
        try { return Boolean(hasProgram(name)); } catch (_e) { return false; }
    };
    if (TERMINAL_APPS.includes(pref) && has(pref)) return pref;
    for (const name of order)
        if (has(name)) return name;
    return null;
}

/**
 * argv opening an interactive shell in a new window of `terminal`, in
 * `cwd`. Each of TERMINAL_APPS takes `--working-directory`; ptyxis also
 * needs `--new-window`, without which it opens a tab in its last window.
 * Any other name is started with `cd` through bash, xterm style.
 */
export function buildNewTerminalArgv({terminal, cwd}) {
    if (terminal === 'ptyxis')
        return ['ptyxis', '--new-window', `--working-directory=${cwd}`];
    if (terminal === 'gnome-terminal')
        return ['gnome-terminal', '--window', `--working-directory=${cwd}`];
    if (terminal === 'kgx')
        return ['kgx', `--working-directory=${cwd}`];
    const quoted = `'${String(cwd).replace(/'/g, `'\\''`)}'`;
    return [terminal, '-e', `bash -c "cd ${quoted} && exec bash -l"`];
}

/**
 * argv opening a tab in `cwd` in the ACTIVE window of `terminal`, or null
 * for a terminal that has no such option. The `--tab` of ptyxis and of
 * kgx adds the tab to the application's active window, so the caller
 * focuses the window first. gnome-terminal takes its tabs in the command
 * that opens the window (lib/terminal-layout.js openCommands) and has
 * none here.
 */
export function buildTabArgv({terminal, cwd}) {
    if (terminal === 'ptyxis' || terminal === 'kgx')
        return [terminal, '--tab', `--working-directory=${cwd}`];
    return null;
}

/*
 * Window identifiers of each terminal, lowercase. A window carries its
 * WM_CLASS (X11 or Xwayland) or its Wayland app id through
 * Meta.Window.get_wm_class(), and its GApplication id through
 * get_gtk_application_id(); a Flatpak build adds get_sandboxed_app_id().
 * The Devel and Flatpak builds use the same ids with a suffix.
 */
const WINDOW_IDS = {
    'ptyxis': ['org.gnome.ptyxis', 'org.gnome.ptyxis.devel', 'ptyxis'],
    'gnome-terminal': ['org.gnome.terminal', 'gnome-terminal-server',
        'gnome-terminal'],
    'kgx': ['org.gnome.console', 'org.gnome.console.devel', 'kgx'],
};

/**
 * The terminal of TERMINAL_APPS a window belongs to, from any of its
 * identifiers (`wmClass`, `appId`, `sandboxedId`, compared without
 * case), or null for a window of another application.
 */
export function terminalAppOf(...ids) {
    const lower = ids.filter(x => typeof x === 'string' && x !== '')
        .map(x => x.toLowerCase());
    for (const [app, known] of Object.entries(WINDOW_IDS))
        if (lower.some(id => known.includes(id))) return app;
    return null;
}

/** Display name of a terminal of TERMINAL_APPS, its own name otherwise. */
export function terminalDisplayName(app) {
    return {'ptyxis': 'Ptyxis', 'gnome-terminal': 'GNOME Terminal',
        'kgx': 'Console'}[app] ?? String(app ?? '');
}

function _get(w, name) {
    try {
        return typeof w?.[name] === 'function' ? w[name]() : null;
    } catch (_e) {
        return null;
    }
}

/**
 * A Meta.Window as the plain record the terminals indicator works on:
 * {id, title, app, pid, workspace, sticky, monitorIndex, userTime}, `app`
 * being terminalAppOf its identifiers (null for another application). A
 * getter missing from this Mutter, or failing, gives null.
 *
 * Mutter puts a window on every workspace for two reasons: the window
 * asked for it (`sticky` true), or it sits on a screen other than the
 * primary one while workspaces span the primary screen only
 * (is_always_on_all_workspaces). In both cases Mutter gives it no
 * workspace of its own, so `workspace`, the index of its workspace, is
 * null; only the first case sets `sticky`.
 */
export function describeWindow(w) {
    const ws = _get(w, 'get_workspace');
    const wsIndex = _get(ws, 'index');
    const num = v => (Number.isInteger(v) ? v : null);
    const onAll = Boolean(_get(w, 'is_on_all_workspaces'));
    return {
        id: num(_get(w, 'get_stable_sequence')),
        title: _get(w, 'get_title') ?? '',
        app: terminalAppOf(_get(w, 'get_wm_class'),
            _get(w, 'get_gtk_application_id'),
            _get(w, 'get_sandboxed_app_id')),
        pid: num(_get(w, 'get_pid')),
        workspace: onAll ? null : num(wsIndex),
        sticky: onAll && !_get(w, 'is_always_on_all_workspaces'),
        monitorIndex: num(_get(w, 'get_monitor')),
        userTime: num(_get(w, 'get_user_time')) ?? 0,
    };
}
