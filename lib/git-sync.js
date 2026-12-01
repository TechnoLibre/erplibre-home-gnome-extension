export class Debouncer {
    constructor({delayMs, scheduler = setTimeout, canceller = clearTimeout}) {
        this._delay = delayMs;
        this._sched = scheduler;
        this._cancel = canceller;
        this._handle = null;
    }
    bump(fn) {
        if (this._handle !== null) this._cancel(this._handle);
        this._handle = this._sched(() => { this._handle = null; fn(); },
            this._delay);
    }
    flush() {
        if (this._handle !== null) this._cancel(this._handle);
        this._handle = null;
    }
}

/**
 * GJS-only — git pull --rebase / commit / push helpers.
 */
export async function gitPull(repoPath) {
    const {default: Gio} = await import('gi://Gio');
    return new Promise(resolve => {
        try {
            const proc = Gio.Subprocess.new(
                ['git', '-C', repoPath, 'pull', '--rebase',
                 '--strategy-option=theirs'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    p.communicate_utf8_finish(res);
                    resolve(p.get_successful());
                } catch (_e) { resolve(false); }
            });
        } catch (_e) { resolve(false); }
    });
}

/**
 * GJS-only — `git rebase --abort` in repoPath, after a failed pull left
 * the rebase half done; resolves to whether git succeeded (false when no
 * rebase was in progress).
 */
export async function gitAbortRebase(repoPath) {
    const {default: Gio} = await import('gi://Gio');
    return new Promise(resolve => {
        try {
            const proc = Gio.Subprocess.new(
                ['git', '-C', repoPath, 'rebase', '--abort'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    p.communicate_utf8_finish(res);
                    resolve(p.get_successful());
                } catch (_e) { resolve(false); }
            });
        } catch (_e) { resolve(false); }
    });
}

export async function gitCommitPush(repoPath, hostname) {
    const {default: Gio} = await import('gi://Gio');
    const ts = new Date().toISOString();
    const message = `auto sync ${hostname} ${ts}`;
    return new Promise(resolve => {
        try {
            const proc = Gio.Subprocess.new(
                ['bash', '-c',
                 `cd "${repoPath}" && git add -A && ` +
                 `git commit -m "${message}" --allow-empty && ` +
                 `if git remote get-url origin >/dev/null 2>&1; then ` +
                 `git push; fi`],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    p.communicate_utf8_finish(res);
                    resolve(p.get_successful());
                } catch (_e) { resolve(false); }
            });
        } catch (_e) { resolve(false); }
    });
}

/** File the git sync writes in the user's sync repository. */
export const SYNC_FILE = 'erplibre-home.json';

/**
 * File name the extension wrote before it became ERPLibre Home. A sync
 * repository shared with a workstation that still runs the old extension
 * holds only this one, so the import falls back to it.
 */
export const LEGACY_SYNC_FILE = 'streamdeck-tiler.json';

/**
 * Path the import reads: SYNC_FILE when it exists, else LEGACY_SYNC_FILE,
 * else null. `exists(path)` is injected so Node tests run without Gio.
 */
export function syncImportPath(repo, exists) {
    for (const name of [SYNC_FILE, LEGACY_SYNC_FILE]) {
        const path = `${repo}/${name}`;
        if (exists(path)) return path;
    }
    return null;
}

/**
 * GJS-only — the object of the sync file of `repo` (SYNC_FILE, else the
 * legacy one), or null when there is none. A file that is not JSON
 * throws.
 */
export async function readSyncFile(repo) {
    const {default: Gio} = await import('gi://Gio');
    const path = syncImportPath(repo,
        p => Gio.File.new_for_path(p).query_exists(null));
    if (!path) return null;
    const [, contents] = Gio.File.new_for_path(path).load_contents(null);
    return JSON.parse(new TextDecoder().decode(contents));
}

/** GJS-only — writes `obj` as indented JSON to SYNC_FILE in `repo`. */
export async function writeSyncFile(repo, obj) {
    const {default: Gio} = await import('gi://Gio');
    Gio.File.new_for_path(`${repo}/${SYNC_FILE}`).replace_contents(
        new TextEncoder().encode(JSON.stringify(obj, null, 2)),
        null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
}
