/**
 * Subprocess + cmdline helpers. Pure builders are unit-tested; the
 * runProcess + notify execution paths are GJS-only and exercised
 * via manual smoke.
 */

export function shellQuote(s) {
    if (s === '' || /[^\w@%+=:,./-]/.test(s)) {
        return `'${String(s).replace(/'/g, `'\\''`)}'`;
    }
    return s;
}

/**
 * argv running `command` through `bash -lc` in a new window of `terminal`,
 * in `cwd`; the shell stays open once the command ends. ptyxis takes
 * `--new-window` (without it the command opens as a tab of its last
 * window), then the command after `--` like gnome-terminal and kgx. Any
 * other name is started xterm style, with `-e` and a `cd`.
 */
export function buildTerminalArgv({cwd, command, terminal = 'gnome-terminal'}) {
    if (terminal === 'ptyxis') {
        return [
            'ptyxis', '--new-window',
            `--working-directory=${cwd}`,
            '--', 'bash', '-lc', `${command}; exec bash`,
        ];
    }
    if (terminal === 'gnome-terminal' || terminal === 'kgx') {
        return [
            terminal,
            `--working-directory=${cwd}`,
            '--', 'bash', '-lc', `${command}; exec bash`,
        ];
    }
    // xterm style
    return [terminal, '-e',
        `bash -lc "cd ${cwd} && ${command}; exec bash"`];
}

export function buildBrowserArgv(url) {
    return ['xdg-open', String(url)];
}

export function buildMpvArgv(url, position) {
    // mpv defaults to looking up `youtube-dl` for stream extraction.
    // That binary is obsolete on Debian 13+; point at `yt-dlp` instead.
    // `--save-position-on-quit` writes a `start=` line to mpv's
    // watch-later store on every quit (q / Shift-Q / window close);
    // the film indicator reads that file back to refresh the entry's
    // `position` field so the next launch resumes where the user left.
    const argv = [
        'mpv',
        '--script-opts=ytdl_hook-ytdl_path=yt-dlp',
        '--save-position-on-quit=yes',
    ];
    if (position && String(position).trim() !== '') {
        argv.push(`--start=${position}`);
    }
    argv.push(String(url));
    return argv;
}

/**
 * Open a Spotify URI (`spotify:track:…`, `https://open.spotify.com/…`)
 * via xdg-open so the host's default handler picks it up — typically
 * the Spotify desktop app when installed, falling back to the web
 * player. Returning a single argv keeps the spawn path uniform with
 * the other media launchers.
 */
export function buildSpotifyArgv(url) {
    return ['xdg-open', String(url)];
}

export function buildVlcArgv(url, position) {
    const startArg = (() => {
        if (!position || String(position).trim() === '') return '';
        const seconds = parsePosition(position);
        return seconds > 0 ? ` --start-time=${seconds}` : '';
    })();

    // VLC's bundled youtube.lua plugin is broken on Debian 13 (it
    // depends on the obsolete youtube-dl). Resolve the playable URL
    // through `yt-dlp -g` first when it is available, then fall back
    // to passing the URL directly for local files / direct streams.
    //
    // Pass the URL as `$1` so we never have to escape it inside the
    // shell command — bash's `bash -c '<script>' <name> <args...>`
    // syntax sets `$0=<name>` and `$1+=<args>`.
    const cmd =
        'URL=$(yt-dlp -g -f best "$1" 2>/dev/null | head -n1); '
        + `exec vlc${startArg} "${'$'}{URL:-${'$'}1}"`;
    return ['bash', '-c', cmd, 'sdt-vlc', String(url)];
}

const _warnConsole = m => console.warn(`[ERPLibreHome] ${m}`);

/**
 * Seconds of a position written hh:mm:ss, mm:ss or ss; 0 for an empty or
 * unreadable one. An unreadable text is reported through `warn`.
 */
export function parsePosition(text, warn = _warnConsole) {
    if (typeof text !== 'string' || text.trim() === '') return 0;
    const cleaned = text.trim();
    if (!/^\d+(:\d+){0,2}$/.test(cleaned)) {
        warn(`unreadable position ${JSON.stringify(cleaned)}, ignored`);
        return 0;
    }
    const parts = cleaned.split(':').map(Number);
    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

/**
 * `text` as HH:MM:SS, the form mpv's --start reads unambiguously; '' for
 * an empty, zero or unreadable position (warned as parsePosition does).
 */
export function normalisePosition(text, warn = _warnConsole) {
    const seconds = parsePosition(typeof text === 'string' ? text : '', warn);
    return seconds > 0 ? formatPosition(seconds) : '';
}

export function formatPosition(seconds) {
    const s = Math.max(0, parseInt(seconds, 10) || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    const pad = n => String(n).padStart(2, '0');
    return `${pad(h)}:${pad(m)}:${pad(ss)}`;
}

/**
 * Name of the environment variable that carries the auto-login password
 * to web_login.py, which reads it through --default_password_auth_env.
 */
export const LOGIN_PASSWORD_ENV = 'ERPLIBRE_HOME_LOGIN_PASSWORD';

/*
 * Auto-login steps: {argv, env?, stdin?}, the arguments of runProcess.
 * The password is never in an argv, since /proc/<pid>/cmdline is
 * readable by every local user and runProcess logs the argv of a failed
 * command; it travels in `env` (/proc/<pid>/environ is readable by the
 * owner only) or in `stdin`, neither of which is logged.
 */

/** web_login.py, run by `python`, logging `user` in at `url`. */
export function buildSeleniumLoginStep({python, script, url, user, password}) {
    return {
        argv: [python, script, '--url', String(url),
            '--default_email_auth', String(user),
            '--default_password_auth_env', LOGIN_PASSWORD_ENV],
        env: {[LOGIN_PASSWORD_ENV]: String(password)},
    };
}

/**
 * The keystrokes typed into the focused window once the login page is
 * open: user, Tab, password, Return. `xdotool type --file -` types what
 * it reads on standard input.
 */
export function buildXdotoolLoginSteps({user, password}) {
    return [
        {argv: ['sleep', '2']},
        {argv: ['xdotool', 'type', String(user)]},
        {argv: ['xdotool', 'key', 'Tab']},
        {argv: ['xdotool', 'type', '--file', '-'], stdin: String(password)},
        {argv: ['xdotool', 'key', 'Return']},
    ];
}

async function _logSpawnError(argv, message) {
    try {
        const {logError} = await import('./log.js');
        await logError(argv?.[0] || 'spawn',
            `${(argv || []).join(' ')} :: ${message}`);
    } catch (_e) {}
}

async function _logSpawnOk(argv, exit) {
    try {
        const {logInfo} = await import('./log.js');
        await logInfo(argv?.[0] || 'spawn',
            `${(argv || []).join(' ')} :: exit=${exit}`);
    } catch (_e) {}
}

/**
 * GJS-only — spawn argv asynchronously via Gio.SubprocessLauncher.
 * Returns a promise resolving to {ok, stdout, stderr, exit}. Errors
 * notify via the provided notify callback (typically Main.notify) and
 * are appended to the extension log file so the prefs Log page can
 * surface them. `env` ({NAME: value}) is added to the environment the
 * child inherits; `stdin` (a string) is written to its standard input,
 * which is otherwise inherited. The log and the notices carry the argv
 * and stderr, never `env` nor `stdin`: they are the channels for
 * secrets.
 */
export async function runProcess(argv, {notify, title, env, stdin} = {}) {
    const {default: Gio} = await import('gi://Gio');
    const input = stdin === undefined || stdin === null ? null : String(stdin);
    return new Promise(resolve => {
        try {
            let flags = Gio.SubprocessFlags.STDOUT_PIPE
                | Gio.SubprocessFlags.STDERR_PIPE;
            if (input !== null) flags |= Gio.SubprocessFlags.STDIN_PIPE;
            const launcher = new Gio.SubprocessLauncher({flags});
            for (const [name, value] of Object.entries(env || {}))
                launcher.setenv(name, String(value), true);
            const proc = launcher.spawnv(argv);
            proc.communicate_utf8_async(input, null, (p, res) => {
                try {
                    const [, stdout, stderr] = p.communicate_utf8_finish(res);
                    const ok = p.get_successful();
                    if (!ok) {
                        if (notify) notify(title || 'Stream Deck',
                            `Command failed: ${argv[0]}`);
                        _logSpawnError(argv,
                            `exit=${p.get_exit_status()} ${stderr || ''}`);
                    } else {
                        _logSpawnOk(argv, p.get_exit_status());
                    }
                    resolve({ok, stdout, stderr, exit: p.get_exit_status()});
                } catch (e) {
                    if (notify) notify(title || 'Stream Deck', e.message);
                    _logSpawnError(argv, e.message || String(e));
                    resolve({ok: false, stdout: '', stderr: e.message, exit: -1});
                }
            });
        } catch (e) {
            if (notify) notify(title || 'Stream Deck',
                `Spawn failed: ${e.message}`);
            _logSpawnError(argv, e.message || String(e));
            resolve({ok: false, stdout: '', stderr: e.message, exit: -1});
        }
    });
}

/**
 * GJS-only — runs argv without a shell and resolves to its standard
 * output, or to null when it cannot start, exits non-zero or `cancellable`
 * is cancelled. A cancelled process is killed: cancelling only stops the
 * wait, and a process that hangs would otherwise outlive its caller. Its
 * standard error is discarded, and nothing is notified nor logged: the
 * inventory polls run it every few seconds.
 */
export async function captureOutput(argv, cancellable = null) {
    const {default: Gio} = await import('gi://Gio');
    return new Promise(resolve => {
        try {
            const proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDOUT_PIPE |
                Gio.SubprocessFlags.STDERR_SILENCE);
            proc.communicate_utf8_async(null, cancellable, (p, res) => {
                try {
                    const [, stdout] = p.communicate_utf8_finish(res);
                    resolve(p.get_successful() ? stdout ?? '' : null);
                } catch (_e) {
                    if (cancellable?.is_cancelled()) p.force_exit();
                    resolve(null);
                }
            });
        } catch (_e) {
            resolve(null);
        }
    });
}

/**
 * GJS-only — fire-and-forget spawn (e.g. a terminal that the user
 * interacts with). Returns true if spawn succeeded.
 */
export async function spawnDetached(argv, {notify, title} = {}) {
    const {default: Gio} = await import('gi://Gio');
    try {
        Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
        _logSpawnOk(argv, 'detached');
        return true;
    } catch (e) {
        if (notify) notify(title || 'Stream Deck',
            `Spawn failed: ${e.message}`);
        _logSpawnError(argv, e.message || String(e));
        return false;
    }
}

/**
 * GJS-only — the terminal to start, or null when none is installed:
 * `pref` (a value of the `terminal-app` key) when it is installed, else
 * the first of TERMINAL_ORDER (lib/terminal-app.js) found in PATH.
 */
export async function findTerminal(pref = 'auto') {
    const {default: GLib} = await import('gi://GLib');
    const {pickTerminal} = await import('./terminal-app.js');
    return pickTerminal(pref, name => GLib.find_program_in_path(name));
}

/**
 * GJS-only — findTerminal for the `terminal-app` key of `settings`; a
 * missing settings object or key counts as 'auto'.
 */
export async function findTerminalFor(settings) {
    let pref = 'auto';
    try { pref = settings?.get_string('terminal-app') || 'auto'; }
    catch (_e) {}
    return findTerminal(pref);
}
