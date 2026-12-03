/**
 * Automatic hot reload on a new commit, in GNOME Shell (pure part:
 * lib/auto-reload.js).
 *
 * AutoReloadController watches the git directories of the checkout the
 * extension runs from while `auto-reload-on-commit` is true and the user
 * part runs (resume() to pause()). Each change there is debounced
 * (DEBOUNCE_MS), then check() reads HEAD and compares it with the commit
 * the running code was built from:
 *
 * - same commit, or one already handled: nothing;
 * - metadata.json changed in a key only a login reads (RELOGIN_KEYS):
 *   the copy the next login loads gets the checkout's metadata.json,
 *   schemas and translations, and a notification asks to log out and
 *   back in, once per commit;
 * - otherwise the preflight runs (preflightSteps: syntax, schemas,
 *   optionally the unit tests), each step a subprocess with a time
 *   limit. A failure keeps the running version and writes the reason to
 *   the journal. On success a copy named by a new reload UUID is built:
 *   one link per entry of the checkout, its own metadata.json, schemas
 *   compiled into its schemas/, catalogs compiled into its locale/ and
 *   HEAD_RECORD holding the commit. GNOME Shell loads it, the running
 *   UUID is disabled and the new one enabled; a copy that does not reach
 *   the enabled state is removed and the previous UUID enabled again.
 *   With `auto-reload-clean`, the other reload copies are removed then,
 *   never the main UUID nor the new copy.
 *
 * Only the enabled copy watches: a disabled one has been stopped. The
 * new copy starts from the commit in its HEAD_RECORD, so it does not
 * reload itself. `state` ({baseline, loaded, handled}) lives at module
 * level by default: GNOME Shell keeps a module once imported, so the
 * same copy disabled then enabled again within the session (a rollback)
 * keeps the commits it already refused.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {_} from './i18n.js';
import {AUTO_RELOAD_CLEAN_KEY, AUTO_RELOAD_KEY, AUTO_RELOAD_TESTS_KEY,
    DEBOUNCE_MS, HEAD_RECORD, STEP_TIMEOUT_MS, autoReloadPlan, findGitDirs,
    headWatchDirs, isCheckedJs, localeTargets, newReloadUuid,
    preflightSteps, readHead, reloginReasons, shortSha, staleReloadUuids,
    stepFailure, withUuid} from './auto-reload.js';
import {makeGioReadLink, normalizePath} from './project-root.js';

// GNOME Shell's ExtensionState (misc/extensionUtils.js) values the
// controller reads; the same numbers since GNOME 45.
const STATE_ENABLED = 1;
const STATE_ERROR = 3;
const STATE_OUT_OF_DATE = 4;
const EXTENSION_TYPE_PER_USER = 2;

/** How long a new copy has to reach the enabled state, in ms. */
export const ENABLE_WAIT_MS = 10000;

// Entries of the checkout a copy does not link: it holds its own, or,
// for .git, has no use for it.
const OWN_ENTRIES = new Set(['metadata.json', 'schemas', 'locale',
    HEAD_RECORD, '.git']);

const SESSION_STATE = {baseline: undefined, loaded: undefined,
    handled: new Set()};

function _readText(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? new TextDecoder().decode(bytes) : null;
    } catch (_e) {
        return null;
    }
}

function _children(dir) {
    const out = [];
    let en;
    try {
        en = Gio.File.new_for_path(dir).enumerate_children(
            'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE,
            null);
    } catch (_e) {
        return out;
    }
    let info;
    while ((info = en.next_file(null)) !== null)
        out.push({name: info.get_name(),
            dir: info.get_file_type() === Gio.FileType.DIRECTORY});
    en.close(null);
    return out;
}

export class AutoReloadController {
    /**
     * `settings`: the extension's Gio.Settings. `manager`: GNOME Shell's
     * extension manager. `srcDir`: the checkout's real path. `selfDir`,
     * `selfUuid`, `selfMetadata`: the running copy's path, UUID and
     * metadata. `mainUuid`, `reloadPrefix`: the installed UUID and the
     * prefix of the reload UUIDs. `extensionsDir`: the folder holding
     * them. `listReloadUuids()` gives the entries of that folder that
     * carry the prefix, `removeUuid(uuid)` disables, unloads and deletes
     * one. `notify(title, body)` shows a notification, `log(text)` writes
     * a journal line.
     */
    constructor({settings, manager, srcDir, selfDir, selfUuid, selfMetadata,
        mainUuid, reloadPrefix, extensionsDir, listReloadUuids, removeUuid,
        notify, log, state = SESSION_STATE}) {
        Object.assign(this, {settings, manager, srcDir, selfDir, selfUuid,
            selfMetadata, mainUuid, reloadPrefix, extensionsDir,
            listReloadUuids, removeUuid, notify, log, state});
        this._readLink = makeGioReadLink(Gio);
        this._paused = true;
        this._stopped = false;
        this._busy = false;
        this._again = false;
        this._timer = 0;
        this._monitors = [];
        this._watched = '';
        this._signals = [];
        this._cancellables = new Set();
        this._noRepoLogged = false;
    }

    /**
     * The commit the running code was loaded from (start()), or null
     * when it could not be read or when srcDir is not the top of its
     * own repository: findGitDirs then names the commit of the
     * repository holding it, not one of the extension.
     */
    get loadedSha() {
        return this.state.loaded ?? null;
    }

    get isCopy() {
        return this.selfUuid.startsWith(this.reloadPrefix);
    }

    /** Whether `auto-reload-on-commit` is true. */
    get enabled() {
        try {
            return this.settings.get_boolean(AUTO_RELOAD_KEY);
        } catch (_e) {
            return false;
        }
    }

    /** The checkout's HEAD: {dirs, sha, ref}. */
    head() {
        const dirs = findGitDirs(this.srcDir, _readText);
        return {dirs, ...readHead(dirs, _readText)};
    }

    /**
     * Sets the commit the running code was built from, once per module:
     * the copy's HEAD_RECORD, else the checkout's HEAD now. `loaded`
     * keeps it for good, where the baseline moves when the switch is
     * turned on; null when srcDir has no repository of its own. Follows the switch from here on. Paused until resume().
     */
    start() {
        if (this.state.baseline === undefined) {
            const record = this.isCopy
                ? _readText(`${this.selfDir}/${HEAD_RECORD}`)?.trim() : null;
            const {dirs, sha} = this.head();
            this.state.baseline = record || sha;
            this.state.loaded = dirs?.workTree === normalizePath(this.srcDir)
                ? this.state.baseline : null;
        }
        this._signals.push(this.settings.connect(
            `changed::${AUTO_RELOAD_KEY}`, () => this._onSwitch()));
    }

    /** Watches while the switch is on, and checks once now. */
    resume() {
        if (this._stopped) return;
        this._paused = false;
        if (this.enabled) {
            this._watch();
            this._schedule();
        }
    }

    /** Stops watching; a check in progress loads nothing. */
    pause() {
        this._paused = true;
        this._unwatch();
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
    }

    /** Stops for good: watch, signals and running subprocesses. */
    stop() {
        this.pause();
        this._stopped = true;
        for (const id of this._signals) this.settings.disconnect(id);
        this._signals = [];
        this._cancelRuns();
    }

    // Kills the running subprocesses: their runs resolve unsuccessfully.
    _cancelRuns() {
        for (const c of this._cancellables) c.cancel();
        this._cancellables.clear();
    }

    // Whether a check in progress must load nothing: stopped, paused or
    // the switch turned off since it began.
    get _halted() {
        return this._stopped || this._paused || !this.enabled;
    }

    // Turned on, the commits from now on are loaded: the baseline moves
    // to the current HEAD. Turned off, the watch stops and a check in
    // progress is dropped, its subprocesses killed.
    _onSwitch() {
        if (this.enabled) {
            this.state.baseline = this.head().sha ?? this.state.baseline;
            if (!this._paused) this._watch();
        } else {
            this._unwatch();
            this._cancelRuns();
        }
    }

    /** The directories under watch, as headWatchDirs gives them. */
    get watchedDirs() {
        return this._monitors.map(m => m.dir);
    }

    _watch() {
        const {dirs, ref} = this.head();
        if (!dirs) {
            if (!this._noRepoLogged)
                this.log(`auto-reload: no git repository holds ${this.srcDir}, nothing watched`);
            this._noRepoLogged = true;
            this._unwatch();
            return;
        }
        const wanted = headWatchDirs(dirs, ref, this._readLink);
        if (wanted.join('\n') === this._watched) return;
        this._unwatch();
        for (const dir of wanted) {
            try {
                const monitor = Gio.File.new_for_path(dir).monitor_directory(
                    Gio.FileMonitorFlags.NONE, null);
                const id = monitor.connect('changed', () => this._schedule());
                this._monitors.push({dir, monitor, id});
            } catch (e) {
                this.log(`auto-reload: cannot watch ${dir}: ${e.message}`);
            }
        }
        this._watched = wanted.join('\n');
    }

    _unwatch() {
        for (const {monitor, id} of this._monitors) {
            try {
                monitor.disconnect(id);
                monitor.cancel();
            } catch (_e) {}
        }
        this._monitors = [];
        this._watched = '';
    }

    _schedule() {
        if (this._paused || this._stopped) return;
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEBOUNCE_MS,
            () => {
                this._timer = 0;
                this.check().catch(e =>
                    this.log(`auto-reload: ${e.message}`));
                return GLib.SOURCE_REMOVE;
            });
    }

    /**
     * Reads HEAD and does what it asks for (see the module comment).
     * Resolves to 'off', 'busy', 'none', 'relogin', 'refused',
     * 'aborted', 'rolled-back' or 'reloaded'. A call made while one runs
     * answers 'busy' and is run again once it ends.
     */
    async check() {
        if (this._stopped || this._paused || !this.enabled) return 'off';
        if (this._busy) {
            this._again = true;
            return 'busy';
        }
        this._busy = true;
        let outcome;
        try {
            outcome = await this._check();
        } finally {
            this._busy = false;
        }
        if (this._again && outcome !== 'reloaded') {
            this._again = false;
            this._schedule();
        }
        return outcome;
    }

    async _check() {
        const {dirs, sha} = this.head();
        if (!dirs) return 'none';
        // A branch switch moves the loose file to watch.
        this._watch();
        const metaText = _readText(`${this.srcDir}/metadata.json`);
        let meta = null;
        try {
            meta = JSON.parse(metaText ?? '');
        } catch (_e) {}
        const reasons = meta === null ? [] : reloginReasons(this.selfMetadata,
            meta, {mainUuid: this.mainUuid, reloadPrefix: this.reloadPrefix});
        const plan = autoReloadPlan({sha, baseline: this.state.baseline,
            handled: this.state.handled, reasons});
        if (plan === 'none') return 'none';
        const short = shortSha(sha);
        if (meta === null) {
            this.state.handled.add(sha);
            this.log(`auto-reload: ${short} not loaded, metadata.json of ${this.srcDir} is not valid JSON`);
            return 'refused';
        }
        if (plan === 'relogin')
            return this._relogin(sha, reasons, metaText, meta);
        return this._reload(sha, metaText, meta);
    }

    async _relogin(sha, reasons, metaText, meta) {
        this.state.handled.add(sha);
        const short = shortSha(sha);
        // The copy the next login loads: this one, or the checkout itself
        // for the main UUID.
        const dest = this.isCopy ? this.selfDir : this.srcDir;
        try {
            if (this.isCopy) this._linkEntries(dest);
            await this._compileInto(dest, meta);
            if (this.isCopy) {
                GLib.file_set_contents(`${dest}/metadata.json`,
                    withUuid(metaText, this.selfUuid));
                GLib.file_set_contents(`${dest}/${HEAD_RECORD}`, `${sha}\n`);
            }
        } catch (e) {
            this.log(`auto-reload: preparing ${dest} for the next login: ${e.message}`);
        }
        this.log(`auto-reload: ${short} changes ${reasons.join(', ')} of metadata.json, not reloaded: a new login loads it`);
        this.notify('ERPLibre Home', _('Commit {sha} changes {keys} in '
            + 'metadata.json, which only a new login loads: log out and '
            + 'back in to use it.').replace('{sha}', short)
            .replace('{keys}', reasons.join(', ')));
        return 'relogin';
    }

    async _reload(sha, metaText, meta) {
        const short = shortSha(sha);
        const has = name => GLib.find_program_in_path(name) !== null;
        const {steps, skipped} = preflightSteps({srcDir: this.srcDir,
            files: this._jsFiles(), checker: this._checker(), has,
            runTests: this.settings.get_boolean(AUTO_RELOAD_TESTS_KEY)});
        for (const id of skipped)
            this.log(`auto-reload: ${short}: ${id} check skipped, its program is not installed`);
        for (const step of steps) {
            const result = await this._run(step.argv, step.timeoutMs);
            if (this._halted) return 'aborted';
            if (!result.ok) {
                this.state.handled.add(sha);
                this.log(`auto-reload: ${short} not loaded, running version kept: ${stepFailure(step, result)}`);
                return 'refused';
            }
        }
        const newUuid = newReloadUuid({reloadPrefix: this.reloadPrefix,
            mainUuid: this.mainUuid, ms: GLib.get_real_time() / 1000,
            taken: this.listReloadUuids()});
        const newDir = `${this.extensionsDir}/${newUuid}`;
        try {
            Gio.File.new_for_path(newDir).make_directory(null);
            this._linkEntries(newDir);
            await this._compileInto(newDir, meta, true);
            GLib.file_set_contents(`${newDir}/metadata.json`,
                withUuid(metaText, newUuid));
            GLib.file_set_contents(`${newDir}/${HEAD_RECORD}`, `${sha}\n`);
        } catch (e) {
            this._discard(newUuid);
            // A build cut short by stop() or the switch says nothing
            // about the commit: it stays to be tried.
            if (this._halted) return 'aborted';
            this.state.handled.add(sha);
            this.log(`auto-reload: ${short} not loaded, running version kept: building ${newUuid}: ${e.message}`);
            return 'refused';
        }
        if (this._halted) {
            this._discard(newUuid);
            return 'aborted';
        }
        return this._swap(sha, newUuid, newDir);
    }

    // Loads newUuid in place of the running UUID. Disabling the running
    // UUID stops this controller; what follows runs on locals only.
    async _swap(sha, newUuid, newDir) {
        const short = shortSha(sha);
        const manager = this.manager;
        const selfUuid = this.selfUuid;
        const clean = this.settings.get_boolean(AUTO_RELOAD_CLEAN_KEY);
        const state = this.state;
        const log = this.log;
        try {
            const create = manager.createExtensionObject
                ?? manager._createExtensionObject;
            const load = manager.loadExtension ?? manager._loadExtension;
            if (!create || !load)
                throw new Error('extension manager API not found');
            const ext = create.call(manager, newUuid,
                Gio.File.new_for_path(newDir), EXTENSION_TYPE_PER_USER);
            await load.call(manager, ext);
        } catch (e) {
            state.handled.add(sha);
            this._discard(newUuid);
            log(`auto-reload: ${short} not loaded, running version kept: loading ${newUuid}: ${e.message}`);
            return 'refused';
        }
        manager.disableExtension(selfUuid);
        manager.enableExtension(newUuid);
        if (!await this._waitEnabled(newUuid)) {
            state.handled.add(sha);
            const st = manager.lookup?.(newUuid)?.state;
            log(`auto-reload: ${newUuid} did not start (state ${st ?? '?'}), back to ${selfUuid}`);
            try {
                manager.disableExtension(newUuid);
            } catch (_e) {}
            manager.enableExtension(selfUuid);
            this._discard(newUuid);
            return 'rolled-back';
        }
        log(`auto-reload: ${short} loaded as ${newUuid}`);
        if (clean) {
            const stale = staleReloadUuids(this.listReloadUuids(),
                {reloadPrefix: this.reloadPrefix, mainUuid: this.mainUuid,
                    keep: [newUuid]});
            for (const uuid of stale) this.removeUuid(uuid);
            if (stale.length)
                log(`auto-reload: removed ${stale.length} older reload copies`);
        }
        return 'reloaded';
    }

    // Resolves true once `uuid` is enabled, false when it fails or
    // ENABLE_WAIT_MS passes first.
    _waitEnabled(uuid) {
        const manager = this.manager;
        return new Promise(resolve => {
            let id = 0;
            let timer = 0;
            let done = false;
            const finish = ok => {
                if (done) return;
                done = true;
                if (id) {
                    try {
                        manager.disconnect(id);
                    } catch (_e) {}
                }
                if (timer) GLib.source_remove(timer);
                resolve(ok);
            };
            const look = () => {
                const st = manager.lookup?.(uuid)?.state;
                if (st === STATE_ENABLED) finish(true);
                else if (st === STATE_ERROR || st === STATE_OUT_OF_DATE)
                    finish(false);
            };
            timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ENABLE_WAIT_MS,
                () => {
                    timer = 0;
                    finish(false);
                    return GLib.SOURCE_REMOVE;
                });
            try {
                id = manager.connect('extension-state-changed', look);
            } catch (_e) {}
            look();
        });
    }

    _discard(uuid) {
        try {
            this.removeUuid(uuid);
        } catch (e) {
            this.log(`auto-reload: removing ${uuid}: ${e.message}`);
        }
    }

    /** The checkout's .js files the preflight checks, absolute. */
    _jsFiles() {
        const out = [];
        const walk = rel => {
            const dir = rel ? `${this.srcDir}/${rel}` : this.srcDir;
            for (const {name, dir: isDir} of _children(dir)) {
                const child = rel ? `${rel}/${name}` : name;
                if (isDir && (rel || isCheckedJs(`${name}/x.js`)))
                    walk(child);
                else if (!isDir && isCheckedJs(child))
                    out.push(`${this.srcDir}/${child}`);
            }
        };
        walk('');
        return out.sort();
    }

    _checker() {
        const path = `${this.selfDir}/tools/check-syntax.js`;
        return GLib.file_test(path, GLib.FileTest.EXISTS) ? path : null;
    }

    // One link per entry of the checkout that `dest` lacks, but the
    // entries a copy holds of its own (OWN_ENTRIES).
    _linkEntries(dest) {
        const dir = Gio.File.new_for_path(dest);
        for (const {name} of _children(this.srcDir)) {
            if (OWN_ENTRIES.has(name)) continue;
            const child = dir.get_child(name);
            if (GLib.file_test(child.get_path(), GLib.FileTest.EXISTS))
                continue;
            child.make_symbolic_link(`${this.srcDir}/${name}`, null);
        }
    }

    /**
     * Compiles the checkout's schemas into `dest`/schemas and its
     * catalogs into `dest`/locale. A schema that does not compile
     * throws. A catalog is written to a temporary file renamed over the
     * previous one: GNOME Shell maps the .mo it reads, and a file
     * rewritten in place under that mapping would break it. Without
     * msgfmt, a `fresh` copy links the checkout's locale/ instead.
     */
    async _compileInto(dest, meta, fresh = false) {
        GLib.mkdir_with_parents(`${dest}/schemas`, 0o755);
        const schemas = await this._run(['glib-compile-schemas', '--strict',
            `--targetdir=${dest}/schemas`, `${this.srcDir}/schemas`],
        STEP_TIMEOUT_MS.compile);
        if (!schemas.ok)
            throw new Error(stepFailure({id: 'glib-compile-schemas',
                timeoutMs: STEP_TIMEOUT_MS.compile}, schemas));
        if (GLib.find_program_in_path('msgfmt') === null) {
            const src = `${this.srcDir}/locale`;
            if (fresh && GLib.file_test(src, GLib.FileTest.IS_DIR))
                Gio.File.new_for_path(`${dest}/locale`)
                    .make_symbolic_link(src, null);
            return;
        }
        const domain = meta['gettext-domain'] ?? 'erplibre-home';
        const names = _children(`${this.srcDir}/po`).map(c => c.name);
        for (const {po, mo} of localeTargets(names, domain)) {
            const out = `${dest}/${mo}`;
            GLib.mkdir_with_parents(out.replace(/\/[^/]*$/, ''), 0o755);
            const r = await this._run(['msgfmt', '--check', '-o',
                `${out}.tmp`, `${this.srcDir}/po/${po}`],
            STEP_TIMEOUT_MS.compile);
            if (r.ok) {
                GLib.rename(`${out}.tmp`, out);
            } else {
                this.log(`auto-reload: ${stepFailure({id: `msgfmt ${po}`,
                    timeoutMs: STEP_TIMEOUT_MS.compile}, r)}`);
            }
        }
    }

    /**
     * Runs `argv` off the main loop: resolves to {ok, exit, stdout,
     * stderr, timedOut}. Past `timeoutMs` the process is killed and the
     * run fails; stop() kills it too.
     *
     * With setsid and kill installed, `argv` runs as the leader of its
     * own process group (`setsid -w` execs it in place, its PID being the
     * group's), and a kill reaches the whole group: the processes a step
     * starts, such as the test files node runs, die with it instead of
     * running on in the session.
     */
    _run(argv, timeoutMs) {
        const group = GLib.find_program_in_path('setsid') !== null
            && GLib.find_program_in_path('kill') !== null;
        const kill = p => {
            const pid = group ? p.get_identifier() : null;
            if (pid) {
                try {
                    Gio.Subprocess.new(['kill', '-KILL', '--', `-${pid}`],
                        Gio.SubprocessFlags.STDERR_SILENCE);
                } catch (_e) {}
            }
            p.force_exit();
        };
        return new Promise(resolve => {
            let proc;
            try {
                proc = Gio.Subprocess.new(group ? ['setsid', '-w', ...argv]
                    : argv,
                    Gio.SubprocessFlags.STDOUT_PIPE |
                    Gio.SubprocessFlags.STDERR_PIPE);
            } catch (e) {
                resolve({ok: false, exit: -1, stdout: '', stderr: e.message,
                    timedOut: false});
                return;
            }
            const cancellable = new Gio.Cancellable();
            this._cancellables.add(cancellable);
            let timedOut = false;
            let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs,
                () => {
                    timer = 0;
                    timedOut = true;
                    kill(proc);
                    return GLib.SOURCE_REMOVE;
                });
            proc.communicate_utf8_async(null, cancellable, (p, res) => {
                if (timer) GLib.source_remove(timer);
                this._cancellables.delete(cancellable);
                let stdout = '';
                let stderr = '';
                let exit = -1;
                let ok = false;
                try {
                    [, stdout, stderr] = p.communicate_utf8_finish(res);
                    exit = p.get_if_exited() ? p.get_exit_status() : -1;
                    ok = !timedOut && p.get_successful();
                } catch (e) {
                    if (cancellable.is_cancelled()) kill(p);
                    stderr = e.message;
                }
                resolve({ok, exit, stdout: stdout ?? '',
                    stderr: stderr ?? '', timedOut});
            });
        });
    }
}
