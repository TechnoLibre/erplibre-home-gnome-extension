/**
 * Fake GJS runtime for node --test, so the GJS code paths (extension.js,
 * the indicator classes, the dialogs, the lib/ functions that import gi
 * modules) run under node.
 *
 * Importing this module installs in-thread module hooks: every `gi://` and
 * `resource:///` specifier then loads the fakes below. The modules that use
 * them must be imported AFTER this one, through `await import()`: a static
 * import is linked before this module runs. A lib/ module that imports gi
 * only from inside its functions can stay a static import.
 *
 * What the fakes do:
 * - Gio.Subprocess.new records each argv in `fake.spawned` and answers
 *   through `fake.onSpawn(argv, record)`: it returns {exit, stdout, stderr}
 *   (all optional), or throws to make the spawn itself fail. The stdin a
 *   caller writes lands in `record.stdin`. With `{hang: true}` the process
 *   never ends: communicate_utf8_async answers only once its cancellable
 *   is cancelled, with a cancellation error; `force_exit` sets
 *   `record.killed` and ends a pending communicate with the `stdout`
 *   answered so far and a failed exit. Gio.SubprocessLauncher spawns the same way; the
 *   variables set on it land in `record.env`, which is null for a plain
 *   Gio.Subprocess.new.
 * - GLib file functions and Gio.File read and write the real file system;
 *   the user directories, `$USER` and the host name come from `fake.env`,
 *   which points at a fresh temporary directory, removed at the next
 *   `fake.reset()` or at process exit.
 * - GLib.find_program_in_path finds only the names in `fake.programs`.
 * - GLib.timeout_add and friends record {ms, fn} in `fake.timeouts` and
 *   never fire by themselves.
 * - Gio.File's asynchronous replace behaves as GIO's local one: without
 *   REPLACE_DESTINATION it renames a temporary file over a regular file of
 *   one name, keeping its mode, but writes IN PLACE a symbolic link's
 *   target, a file of several names, a file whose directory is not
 *   writable and a missing file; with REPLACE_DESTINATION it always
 *   renames, a link replaced and not followed. A missing file fails its
 *   asynchronous reads with an error that `matches` Gio.IOErrorEnum
 *   NOT_FOUND. `query_info_async` reads without following links
 *   (`get_is_symlink`, `get_symlink_target`, `unix::mode`);
 *   `set_attributes_async` sets `unix::mode`; `move_async` renames, or
 *   fails while `fake.moveFails` is set.
 *   `enumerate_children_async` lists a directory, each entry with
 *   `get_name` and `get_file_type`; so does the synchronous
 *   `enumerate_children` (`next_file`, `close`), its types read through
 *   links. `make_symbolic_link`, `make_directory`, `get_child` and a
 *   synchronous `query_info` (`get_is_symlink`, `get_symlink_target`) work on the real
 *   file system. `monitor_directory` records each monitor in
 *   `fake.monitors` ({dir, handlers, cancelled}), whose `emit()` runs
 *   its `changed` handlers.
 * - Main.notify records [title, body] in `fake.notified`; the panel records
 *   each addToStatusArea in `fake.panel`; St.Clipboard records in
 *   `fake.clipboard`; each St widget records {type, props} in
 *   `fake.widgets`, keeps the callbacks of its `connect` in `handlers`
 *   and runs them with `emit(signal)`; each panel record carries the
 *   widget count at its mount, so the widgets of one indicator are the
 *   slice between two;
 *   Gio.DBusExportedObject.wrapJSObject records {xml, object, exported}
 *   in `fake.exported`, `exported` true between export() and
 *   unexport(); each Soup message records
 *   {method, uri, headers} in `fake.http`; each ModalDialog subclass
 *   instance lands in `fake.dialogs`. A MessageTray.Notification added to
 *   its source lands in `fake.notifications`, with its `actions` ({label,
 *   cb}) in the order added.
 * - A Soup message records its flags, its request body as text in `body`
 *   and the cancellable it was sent with; `answer(message, {status, body,
 *   error})` completes its send_and_read_async, `error` making the finish
 *   throw.
 * - Secret keeps passwords in memory, in `fake.secrets` keyed by schema
 *   name and attributes; lookup and clear match the items holding the
 *   given attributes, as libsecret does; `fake.secretError` makes the next
 *   calls fail. `fake.secretLocked` locks the default collection: a lookup
 *   then finds nothing and does not fail, as libsecret answers when the
 *   unlock prompt is dismissed; Secret.Collection.for_alias gives that
 *   collection, null with `fake.secretNoDefault`.
 * - GUdev.Client lists `fake.udevDevices` (see `udevDevice`), records each
 *   client in `fake.udevClients`, and `fake.udevEmit(action, device)` runs
 *   their `uevent` handlers; `fake.udevMissing` makes the constructor
 *   throw, as a missing typelib does.
 * - GLib.compute_hmac_for_string computes the HMAC with node's crypto;
 *   Gio.Credentials gives `fake.uid` as the process's Unix user.
 * - Extension.openPreferences counts its calls in `fake.prefsOpened`.
 * - ui/workspaceAnimation.js gives a MonitorGroup and a
 *   WorkspaceAnimationController cut down from the Shell's: each
 *   animateSwitch lands in `fake.switches` as {group, start, end}, on the
 *   monitor `fake.monitor` ({index, x, y, width, height}). An St widget's
 *   connect() keeps its handlers and emit(signal) runs them.
 * - Meta.DisplayCorner and Meta.MotionDirection hold Mutter's values.
 * - Main.sessionMode is `fake.sessionMode`: setMode('unlock-dialog') locks
 *   the screen and setMode('user') unlocks it, each emitting 'updated'.
 * - Anything else is loose: any property, call or `new` of it gives another
 *   loose value, so widget-building code runs without being asserted on.
 *
 * `makeSettings(overrides)` gives a Gio.Settings stand-in holding the
 * gschema defaults; a set_* call fires the `changed::<key>` handlers and
 * the plain `changed` ones, in the order they were connected; `bind`
 * records {key, object, property, flags} in `settings.bindings`.
 * `Gio.SettingsSchemaSource.get_default().lookup(id)` gives a schema for
 * an id `fake.schemas` holds, null otherwise. `new Gio.Settings` with
 * that `settings_schema`, or with a `schema_id`, gives the stand-in of
 * `fake.schemas` under that id; it throws for an id it does not hold, as
 * GIO aborts on a schema that is not installed. reset() fills it with the
 * GNOME keys the code reads: org.gnome.desktop.wm.preferences
 * (`workspace-names`, `num-workspaces`) and org.gnome.mutter
 * (`dynamic-workspaces`).
 *
 * `workspaceManager({count, active})` gives a Meta.WorkspaceManager
 * stand-in; see its comment.
 */

import {registerHooks} from 'node:module';
import {spawnSync} from 'node:child_process';
import {createHmac, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCHEMA = new URL(
    '../../schemas/org.gnome.shell.extensions.erplibre-home.gschema.xml',
    import.meta.url);

/** A value that stands for anything: properties, calls and `new` work. */
export function loose() {
    const target = function () {};
    return new Proxy(target, {
        get(t, k) {
            if (k in t) return t[k];
            if (k === 'then') return undefined;
            if (k === Symbol.iterator) return function* () {};
            if (k === Symbol.toPrimitive) return () => 0;
            if (typeof k === 'symbol') return undefined;
            const v = loose();
            Reflect.defineProperty(t, k,
                {value: v, writable: true, configurable: true});
            return v;
        },
        set(t, k, v) {
            return Reflect.defineProperty(t, k,
                {value: v, writable: true, configurable: true});
        },
        apply() { return loose(); },
        construct() { return loose(); },
    });
}

/** `explicit` with a loose value for every other property. */
function looseObject(explicit) {
    return new Proxy(explicit, {
        get(t, k) {
            if (k in t) return t[k];
            if (k === 'then' || typeof k === 'symbol') return undefined;
            t[k] = loose();
            return t[k];
        },
    });
}

function freshEnv() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gjs-fake-'));
    const env = {
        HOME: path.join(root, 'home'),
        XDG_CONFIG_HOME: path.join(root, 'config'),
        XDG_CACHE_HOME: path.join(root, 'cache'),
        XDG_STATE_HOME: path.join(root, 'state'),
        XDG_RUNTIME_DIR: path.join(root, 'run'),
        USER: 'deckuser',
        HOSTNAME: 'deckhost',
    };
    for (const k of ['HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME',
        'XDG_STATE_HOME', 'XDG_RUNTIME_DIR'])
        fs.mkdirSync(env[k], {recursive: true});
    return {root, env};
}

/** Remove a directory made by freshEnv; '' (none yet) is a no-op. */
function removeRoot(root) {
    if (root) fs.rmSync(root, {recursive: true, force: true});
}

/**
 * Main.sessionMode of GNOME Shell, cut down to what extension.js reads:
 * `currentMode`, `parentMode`, `isLocked`, and the 'updated' signal
 * (connect/disconnect keep `handlers`). setMode(mode) sets the mode,
 * `isLocked` true for 'unlock-dialog' only, then emits 'updated' as the
 * Shell does after each mode change. reset() goes back to 'user' and
 * drops the handlers.
 */
function makeSessionMode() {
    let nextId = 0;
    const mode = {
        currentMode: 'user',
        parentMode: null,
        isLocked: false,
        handlers: [],
        connect(signal, cb) {
            mode.handlers.push({id: ++nextId, signal, cb});
            return nextId;
        },
        disconnect(id) {
            const i = mode.handlers.findIndex(h => h.id === id);
            if (i >= 0) mode.handlers.splice(i, 1);
        },
        setMode(name) {
            mode.currentMode = name;
            mode.isLocked = name === 'unlock-dialog';
            for (const h of mode.handlers.filter(x => x.signal === 'updated'))
                h.cb(mode);
        },
        reset() {
            mode.currentMode = 'user';
            mode.parentMode = null;
            mode.isLocked = false;
            mode.handlers = [];
        },
    };
    return mode;
}

export const fake = {
    spawned: [],
    onSpawn: () => ({}),
    programs: [],
    timeouts: [],
    // Ids passed to GLib.source_remove that GLib no longer knows.
    staleRemovals: [],
    notified: [],
    monitors: [],
    panel: [],
    clipboard: [],
    widgets: [],
    exported: [],
    http: [],
    dialogs: [],
    notifications: [],
    switches: [],
    monitor: null,
    secrets: new Map(),
    secretError: null,
    secretLocked: false,
    secretNoDefault: false,
    udevDevices: [],
    udevClients: [],
    udevMissing: false,
    // Set: Gio.File.move_async fails, nothing renamed.
    moveFails: false,
    udevEmit(action, device) {
        for (const c of this.udevClients)
            for (const h of c.handlers.filter(x => x.signal === 'uevent'))
                h.cb(c, action, device);
    },
    settings: null,
    // Calls of Extension.openPreferences, the base class's.
    prefsOpened: 0,
    schemas: {},
    sessionMode: makeSessionMode(),
    uid: 1000,
    root: '',
    env: {},
    /**
     * Forget every record and start from a fresh temporary directory; the
     * previous one is removed, and the last one goes at process exit.
     */
    reset() {
        removeRoot(this.root);
        for (const k of ['spawned', 'timeouts', 'staleRemovals', 'notified',
            'panel', 'monitors',
            'clipboard', 'widgets', 'exported', 'http', 'dialogs',
            'notifications', 'switches'])
            this[k] = [];
        this.monitor = {index: 0, x: 0, y: 0, width: 1000, height: 600};
        this.onSpawn = () => ({});
        this.programs = [];
        this.secrets = new Map();
        this.secretError = null;
        this.secretLocked = false;
        this.secretNoDefault = false;
        this.udevDevices = [];
        this.udevClients = [];
        this.udevMissing = false;
        this.moveFails = false;
        this.settings = null;
        this.prefsOpened = 0;
        this.sessionMode.reset();
        this.schemas = defaultSystemSchemas();
        this.uid = 1000;
        const {root, env} = freshEnv();
        this.root = root;
        this.env = env;
    },
};
fake.reset();
process.on('exit', () => removeRoot(fake.root));

/**
 * `w` with the placement methods of a Meta.Window: move_resize_frame,
 * move_frame, change_workspace_by_index, move_to_monitor, (un)maximize,
 * set_maximize_flags, (un)stick and (un)make_fullscreen record each call
 * as [name, ...args] in `w.calls`; get_frame_rect gives `rect` ({x, y,
 * width, height}), which move_resize_frame and move_frame update.
 * Returns `w`.
 */
export function placeable(w, rect = {x: 0, y: 0, width: 800, height: 600}) {
    w.calls = [];
    w.rect = {...rect};
    const rec = name => (...args) => { w.calls.push([name, ...args]); };
    for (const name of ['change_workspace_by_index', 'move_to_monitor',
        'unmaximize', 'maximize', 'set_maximize_flags', 'stick', 'unstick',
        'make_fullscreen', 'unmake_fullscreen'])
        w[name] = rec(name);
    w.move_resize_frame = (user, x, y, width, height) => {
        w.calls.push(['move_resize_frame', user, x, y, width, height]);
        w.rect = {x, y, width, height};
    };
    w.move_frame = (user, x, y) => {
        w.calls.push(['move_frame', user, x, y]);
        w.rect = {...w.rect, x, y};
    };
    w.get_frame_rect = () => ({...w.rect});
    return w;
}

/**
 * A Meta.Window as Mutter's constraints treat it, on monitor 1 whose
 * work area is `workArea`: a fullscreen window ignores moves; a
 * maximized one ignores resizes; the client's minimum size wins over
 * the asked one. unmaximize() and unmake_fullscreen() restore `saved`,
 * at once, or, with `lateRestore`, only when the test calls ack(): a
 * Wayland client acknowledging the restore after the box. With
 * `deferResize`, move_resize_frame also waits for ack(), as a Wayland
 * client's resize does, and a move_frame meanwhile replaces the
 * position of that pending request. Each size
 * change emits 'size-changed'; `alive` false makes it gone (no
 * compositor actor). `calls` records the placement calls.
 */
export function mutterWindow({
    rect = {x: 100, y: 100, width: 800, height: 600},
    saved = {x: 300, y: 200, width: 1000, height: 700}, flags = 0,
    fullscreen = false, minWidth = 1, minHeight = 1, lateRestore = false,
    deferResize = false,
    workArea = {x: 0, y: 32, width: 1920, height: 1048}} = {}) {
    const handlers = new Map();
    let nextId = 0;
    let pending = null;
    let resize = null;
    const w = {
        calls: [], rect: {...rect}, flags, fullscreen, alive: true,
        handlers,
        connect(signal, cb) {
            handlers.set(++nextId, {signal, cb});
            return nextId;
        },
        disconnect(id) { handlers.delete(id); },
        emit(signal) {
            for (const h of [...handlers.values()])
                if (h.signal === signal) h.cb(w);
        },
        _set(r) {
            const sized = r.width !== w.rect.width
                || r.height !== w.rect.height;
            w.rect = {...r};
            if (sized) w.emit('size-changed');
        },
        get_compositor_private: () => (w.alive ? {} : null),
        get_frame_rect: () => ({...w.rect}),
        get_monitor: () => 1,
        get_work_area_for_monitor: m => (m === 1 ? {...workArea} : null),
        get_stable_sequence: () => 42,
        get_maximize_flags: () => w.flags,
        is_fullscreen: () => w.fullscreen,
        unmake_fullscreen() {
            w.calls.push(['unmake_fullscreen']);
            w.fullscreen = false;
            w._set(saved);
        },
        unmaximize(...args) {
            w.calls.push(['unmaximize', ...args]);
            w.flags = 0;
            if (lateRestore) pending = {...saved};
            else w._set(saved);
        },
        ack() {
            if (resize) {
                const r = resize;
                resize = null;
                w._set(r);
            }
            if (!pending) return;
            const r = pending;
            pending = null;
            w._set(r);
        },
        move_frame(user, x, y) {
            w.calls.push(['move_frame', user, x, y]);
            if (w.fullscreen) return;
            if (resize) resize = {...resize, x, y};
            else w._set({...w.rect, x, y});
        },
        move_resize_frame(user, x, y, width, height) {
            w.calls.push(['move_resize_frame', user, x, y, width, height]);
            if (w.fullscreen || w.flags) return;
            const r = {x, y, width: Math.max(width, minWidth),
                height: Math.max(height, minHeight)};
            if (deferResize) resize = r;
            else w._set(r);
        },
    };
    return w;
}

/** Let the pending callbacks and promise chains of the fakes run. */
export async function settle(rounds = 20) {
    for (let i = 0; i < rounds; i++)
        await new Promise(r => setImmediate(r));
}

/**
 * Runs the recorded argv for real (env without the user's git config) and
 * returns what onSpawn expects: for a fake.onSpawn that needs a real
 * command, such as git in a temporary repository.
 */
export function runForReal(argv, env = {}) {
    const r = spawnSync(argv[0], argv.slice(1), {
        encoding: 'utf8',
        env: {
            ...process.env,
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_CONFIG_NOSYSTEM: '1',
            ...env,
        },
    });
    return {exit: r.status ?? 1, stdout: r.stdout || '',
        stderr: r.stderr || ''};
}

// ---------------------------------------------------------------- GLib

class Bytes {
    constructor(data) { this._data = data; }
    get_data() { return this._data; }
}

const FileTest = {EXISTS: 1, IS_REGULAR: 2, IS_DIR: 4, IS_SYMLINK: 8,
    IS_EXECUTABLE: 16};

function fileTest(p, test) {
    let st;
    try { st = fs.lstatSync(p); } catch (_e) { return false; }
    if (test & FileTest.IS_SYMLINK) return st.isSymbolicLink();
    try { st = fs.statSync(p); } catch (_e) { return false; }
    if (test & FileTest.IS_DIR) return st.isDirectory();
    if (test & FileTest.IS_REGULAR) return st.isFile();
    if (test & FileTest.IS_EXECUTABLE) {
        try { fs.accessSync(p, fs.constants.X_OK); } catch (_e) {
            return false;
        }
        return st.isFile();
    }
    return true;
}

let _sourceId = 0;
function addTimeout(ms, fn) {
    const id = ++_sourceId;
    fake.timeouts.push({id, ms, fn, removed: false});
    return id;
}

const ChecksumType = {MD5: 0, SHA1: 1, SHA256: 2, SHA512: 3, SHA384: 4};
const CHECKSUM_NAMES = ['md5', 'sha1', 'sha256', 'sha512', 'sha384'];

const GLib = looseObject({
    Bytes,
    FileTest,
    ChecksumType,
    compute_hmac_for_string: (type, key, str, _length) =>
        createHmac(CHECKSUM_NAMES[type], Buffer.from(key)).update(str)
            .digest('hex'),
    PRIORITY_DEFAULT: 0,
    PRIORITY_LOW: 300,
    SOURCE_REMOVE: false,
    SOURCE_CONTINUE: true,
    file_test: fileTest,
    file_get_contents: p => [true, new Uint8Array(fs.readFileSync(p))],
    file_set_contents: (p, s) => { fs.writeFileSync(p, s); return true; },
    rename: (a, b) => { fs.renameSync(a, b); return 0; },
    unlink: p => { fs.unlinkSync(p); return 0; },
    mkdir_with_parents: (p, mode) => {
        fs.mkdirSync(p, {recursive: true, mode});
        return 0;
    },
    build_filenamev: parts => path.join(...parts),
    get_home_dir: () => fake.env.HOME,
    get_user_config_dir: () => fake.env.XDG_CONFIG_HOME,
    get_user_cache_dir: () => fake.env.XDG_CACHE_HOME,
    get_user_runtime_dir: () => fake.env.XDG_RUNTIME_DIR,
    get_user_state_dir: () => fake.env.XDG_STATE_HOME,
    uuid_string_random: () => randomUUID(),
    get_tmp_dir: () => fake.root,
    get_user_name: () => fake.env.USER,
    get_host_name: () => fake.env.HOSTNAME,
    getenv: k => fake.env[k] ?? null,
    find_program_in_path: n =>
        fake.programs.includes(n) ? `/usr/bin/${n}` : null,
    timeout_add: (_prio, ms, fn) => addTimeout(ms, fn),
    timeout_add_seconds: (_prio, s, fn) => addTimeout(s * 1000, fn),
    idle_add: (_prio, fn) => addTimeout(0, fn),
    source_remove: id => {
        const t = fake.timeouts.find(x => x.id === id);
        // GLib logs a critical for a source it no longer knows: one
        // that fired and returned SOURCE_REMOVE, or one removed before.
        if (!t || t.removed) fake.staleRemovals.push(id);
        if (t) t.removed = true;
        return true;
    },
    spawn_command_line_sync: cmd => {
        const r = fake.onSpawn(['__sync__', cmd], {argv: [cmd]}) ?? {};
        const enc = new TextEncoder();
        return [true, enc.encode(r.stdout ?? ''), enc.encode(r.stderr ?? ''),
            r.exit ?? 0];
    },
    get_real_time: () => Date.now() * 1000,
    get_monotonic_time: () => Math.round(performance.now() * 1000),
    Variant: {new: (type, value) => ({type, value})},
});

// ----------------------------------------------------------------- Gio

const SubprocessFlags = {NONE: 0, STDIN_PIPE: 1, STDOUT_PIPE: 2,
    STDERR_PIPE: 4, STDERR_SILENCE: 8};

function newSubprocess(argv, flags, env = null) {
    const record = {argv: [...argv], flags, stdin: null, env};
    fake.spawned.push(record);
    const answer = fake.onSpawn([...argv], record) ?? {};
    const res = {exit: answer.exit ?? 0, stdout: answer.stdout ?? '',
        stderr: answer.stderr ?? ''};
    const enc = new TextEncoder();
    const later = (proc, cb) => setImmediate(() => cb?.(proc, null));
    // The callback of a hanging communicate, until it is answered once.
    let pending = null;
    const proc = {
        communicate_utf8_async(input, c, cb) {
            record.stdin = input;
            if (!answer.hang) {
                later(proc, cb);
                return;
            }
            pending = cb;
            c?.connect(() => {
                if (!pending) return;
                res.cancelled = true;
                pending = null;
                later(proc, cb);
            });
        },
        communicate_utf8_finish: () => {
            if (res.cancelled) throw new Error('Operation was cancelled');
            return [true, res.stdout, res.stderr];
        },
        communicate_async(bytes, _c, cb) {
            record.stdin = bytes
                ? new TextDecoder().decode(bytes.get_data()) : null;
            later(proc, cb);
        },
        communicate_finish: () => [true, new Bytes(enc.encode(res.stdout)),
            new Bytes(enc.encode(res.stderr))],
        wait_async(_c, cb) { later(proc, cb); },
        wait_finish: () => true,
        wait_check_async(_c, cb) { later(proc, cb); },
        wait_check_finish: () => res.exit === 0,
        get_successful: () => res.exit === 0,
        get_exit_status: () => res.exit,
        get_if_exited: () => true,
        get_identifier: () => '4242',
        force_exit() {
            record.killed = true;
            // A killed process closes its pipes: the pending communicate
            // ends with the output written so far, unsuccessfully.
            if (!pending) return;
            const cb = pending;
            pending = null;
            res.exit = 137;
            later(proc, cb);
        },
        send_signal() {},
    };
    return proc;
}

/** Holds flags and setenv() variables until spawnv() spawns. */
class SubprocessLauncher {
    constructor({flags = 0} = {}) {
        this._flags = flags;
        this._env = {};
    }

    setenv(name, value, _overwrite) { this._env[name] = value; }

    spawnv(argv) { return newSubprocess(argv, this._flags, {...this._env}); }
}

class FakeOutput {
    constructor(p) { this._p = p; }
    write_all(bytes) { fs.appendFileSync(this._p, bytes); return [true, 0]; }
    close() { return true; }
}

class FakeFile {
    constructor(p) { this._p = p; }
    get_path() { return this._p; }
    query_exists() { return fs.existsSync(this._p); }
    load_contents() {
        return [true, new Uint8Array(fs.readFileSync(this._p)), null];
    }
    replace_contents(bytes) {
        fs.writeFileSync(this._p, bytes);
        return [true, null];
    }
    append_to() {
        if (!fs.existsSync(this._p)) throw new Error('no such file');
        return new FakeOutput(this._p);
    }
    create() {
        fs.writeFileSync(this._p, '');
        return new FakeOutput(this._p);
    }
    monitor_directory() { return newMonitor(this._p); }
    monitor_file() { return loose(); }
    get_child(name) { return new FakeFile(path.join(this._p, name)); }
    get_uri() { return `file://${this._p}`; }
    make_directory() { fs.mkdirSync(this._p); return true; }
    make_symbolic_link(target) {
        fs.symlinkSync(target, this._p);
        return true;
    }
    query_info() {
        const st = fs.lstatSync(this._p);
        return {get_is_symlink: () => st.isSymbolicLink(),
            get_symlink_target: () => (st.isSymbolicLink()
                ? fs.readlinkSync(this._p) : null)};
    }
    // Lists the directory as the synchronous enumerator does, links
    // followed for the type.
    enumerate_children() {
        const entries = fs.readdirSync(this._p).map(name => {
            let type = FileType.UNKNOWN;
            try {
                const st = fs.statSync(path.join(this._p, name));
                type = st.isDirectory() ? FileType.DIRECTORY
                    : st.isFile() ? FileType.REGULAR : FileType.UNKNOWN;
            } catch (_e) {}
            return {get_name: () => name, get_file_type: () => type};
        });
        return {next_file: () => entries.shift() ?? null, close: () => true};
    }
    // The *_async calls complete on a later turn, like GLib's main loop;
    // `res` carries the outcome to the matching *_finish.
    _later(cb, work) {
        let res;
        try { res = {value: work()}; } catch (e) { res = {error: ioError(e)}; }
        setImmediate(() => cb?.(this, res));
    }
    _finish(res) {
        if (res.error) throw res.error;
        return res.value;
    }
    load_contents_async(_c, cb) {
        this._later(cb, () => [true, new Uint8Array(fs.readFileSync(this._p)),
            null]);
    }
    load_contents_finish(res) { return this._finish(res); }
    replace_contents_bytes_async(bytes, _etag, _backup, flags, _c, cb) {
        this._later(cb, () => {
            const replace = !!(flags & Gio.FileCreateFlags.REPLACE_DESTINATION);
            const mode = flags & Gio.FileCreateFlags.PRIVATE ? 0o600 : 0o666;
            let st = null;
            try {
                st = fs.lstatSync(this._p);
            } catch (_e) {}
            let dirWritable = true;
            try {
                fs.accessSync(path.dirname(this._p), fs.constants.W_OK);
            } catch (_e) {
                dirWritable = false;
            }
            if (!replace && (st === null || st.isSymbolicLink() ||
                st.nlink > 1 || !dirWritable)) {
                fs.writeFileSync(this._p, bytes.get_data(), {mode});
                return [true, null];
            }
            const tmp = `${this._p}.fake-tmp`;
            fs.writeFileSync(tmp, bytes.get_data(), {mode});
            if (!replace) fs.chmodSync(tmp, st.mode & 0o7777);
            fs.renameSync(tmp, this._p);
            return [true, null];
        });
    }
    replace_contents_finish(res) { return this._finish(res); }
    make_directory_async(_prio, _c, cb) {
        this._later(cb, () => { fs.mkdirSync(this._p); return true; });
    }
    make_directory_finish(res) { return this._finish(res); }
    delete_async(_prio, _c, cb) {
        this._later(cb, () => { fs.unlinkSync(this._p); return true; });
    }
    delete_finish(res) { return this._finish(res); }
    query_info_async(_attrs, _flags, _prio, _c, cb) {
        this._later(cb, () => {
            const st = fs.lstatSync(this._p);
            const target = st.isSymbolicLink() ? fs.readlinkSync(this._p)
                : null;
            return {
                get_is_symlink: () => st.isSymbolicLink(),
                get_symlink_target: () => target,
                get_attribute_uint32: name =>
                    (name === 'unix::mode' ? st.mode : 0),
            };
        });
    }
    query_info_finish(res) { return this._finish(res); }
    set_attributes_async(info, _flags, _prio, _c, cb) {
        this._later(cb, () => {
            const mode = info.get_attribute_uint32('unix::mode');
            if (mode !== null) fs.chmodSync(this._p, mode & 0o7777);
            return true;
        });
    }
    set_attributes_finish(res) { return this._finish(res); }
    move_async(dest, _flags, _prio, _c, _progress, cb) {
        this._later(cb, () => {
            if (fake.moveFails) throw new Error('rename failed');
            fs.renameSync(this._p, dest.get_path());
            return true;
        });
    }
    move_finish(res) { return this._finish(res); }
    enumerate_children_async(_attrs, _flags, _prio, _c, cb) {
        this._later(cb, () => {
            const entries = fs.readdirSync(this._p, {withFileTypes: true})
                .map(e => ({get_name: () => e.name,
                    get_file_type: () => (e.isDirectory()
                        ? FileType.DIRECTORY : e.isFile() ? FileType.REGULAR
                            : FileType.UNKNOWN)}));
            return {
                next_files_async(n, _p2, _c2, cb2) {
                    const batch = entries.splice(0, n);
                    setImmediate(() => cb2?.(this, {value: batch}));
                },
                next_files_finish: res => res.value,
                close_async(_p2, _c2, cb2) { setImmediate(() => cb2?.(this)); },
                close_finish: () => true,
            };
        });
    }
    enumerate_children_finish(res) { return this._finish(res); }
}

const FileType = {UNKNOWN: 0, REGULAR: 1, DIRECTORY: 2, SYMBOLIC_LINK: 3};

/**
 * A Gio.FileMonitor of `dir`, recorded in `fake.monitors`: `emit()` runs
 * its `changed` handlers, `cancelled` turns true at cancel().
 */
function newMonitor(dir) {
    const m = {dir, handlers: [], cancelled: false,
        connect(signal, cb) {
            this.handlers.push({signal, cb});
            return this.handlers.length;
        },
        disconnect(id) { this.handlers[id - 1] = {signal: null, cb: null}; },
        cancel() { this.cancelled = true; return true; },
        set_rate_limit() {},
        emit() {
            for (const h of [...this.handlers])
                if (h.signal === 'changed') h.cb(this);
        }};
    fake.monitors.push(m);
    return m;
}

/** Gio.FileInfo: the uint32 attributes set on it, null for one unset. */
class FileInfo {
    constructor() { this._attrs = {}; }
    set_attribute_uint32(name, value) { this._attrs[name] = value; }
    get_attribute_uint32(name) { return this._attrs[name] ?? null; }
}
const IOErrorEnum = {FAILED: 0, NOT_FOUND: 1};

/** `e` as a GLib.Error of Gio.IOErrorEnum: a missing file is NOT_FOUND. */
function ioError(e) {
    const code = e?.code === 'ENOENT' ? IOErrorEnum.NOT_FOUND
        : IOErrorEnum.FAILED;
    if (e && typeof e === 'object')
        e.matches = (domain, c) => domain === IOErrorEnum && c === code;
    return e;
}

// Like GCancellable: `connect(cb)` runs cb at the cancellation, at once
// when it is already cancelled.
class Cancellable {
    cancel() {
        if (this._cancelled) return;
        this._cancelled = true;
        for (const cb of this._handlers ?? []) cb();
    }
    is_cancelled() { return !!this._cancelled; }
    connect(cb) {
        if (this._cancelled) {
            cb();
            return 0;
        }
        (this._handlers ??= []).push(cb);
        return this._handlers.length;
    }
    disconnect() {}
}

class Credentials {
    get_unix_user() { return fake.uid; }
}

class FakeGioSettings {
    constructor({schema_id, settings_schema} = {}) {
        const id = settings_schema?.get_id() ?? schema_id;
        const store = fake.schemas[id];
        if (!store) throw new Error(`gjs-fake: schema ${id} not installed`);
        return store;
    }
}

const SettingsSchemaSource = {
    get_default: () => ({
        lookup: id => (fake.schemas[id] ? {get_id: () => id} : null),
    }),
};

const Gio = looseObject({
    Settings: FakeGioSettings,
    SettingsSchemaSource,
    SubprocessFlags,
    Credentials,
    Subprocess: looseObject({new: (argv, flags) => newSubprocess(argv, flags)}),
    SubprocessLauncher,
    File: looseObject({new_for_path: p => new FakeFile(p)}),
    FileCreateFlags: {NONE: 0, REPLACE_DESTINATION: 1, PRIVATE: 2},
    FileCopyFlags: {NONE: 0, OVERWRITE: 1, BACKUP: 2, NOFOLLOW_SYMLINKS: 4},
    FileInfo,
    FileType,
    IOErrorEnum,
    FileQueryInfoFlags: {NONE: 0, NOFOLLOW_SYMLINKS: 1},
    Cancellable,
    icon_new_for_string: s => ({icon: s}),
    DBus: looseObject({session: loose()}),
    DBusExportedObject: {
        wrapJSObject(xml, object) {
            const record = {xml, object, exported: false};
            fake.exported.push(record);
            return {
                export: () => { record.exported = true; return 1; },
                unexport() { record.exported = false; },
                emit_signal() {},
            };
        },
    },
});

// ------------------------------------------------------- GObject, St

const GObject = looseObject({
    registerClass: (meta, cls) => cls ?? meta,
});

function widgetClass(type) {
    return class {
        constructor(props = {}) {
            this.props = props;
            this._text = props.text ?? '';
            this.handlers = {};
            fake.widgets.push({type, props, widget: this});
            return new Proxy(this, {
                get(t, k) {
                    if (k in t || typeof k === 'symbol' || k === 'then')
                        return t[k];
                    return loose();
                },
            });
        }
        get_text() { return this._text; }
        set_text(text) { this._text = text; }
        connect(signal, cb) {
            (this.handlers[signal] ??= []).push(cb);
            return this.handlers[signal].length;
        }
        disconnect() {}
        /** Run the handlers of `signal`, as Clutter does. */
        emit(signal, ...args) {
            for (const cb of this.handlers[signal] ?? []) cb(this, ...args);
        }
        get_style() { return this._style ?? this.props.style ?? null; }
        set_style(style) { this._style = style; }
        destroy() { this.destroyed = true; }
    };
}

const _stClasses = {};
const St = new Proxy({
    Clipboard: {
        get_default: () => ({
            set_text: (_type, text) => fake.clipboard.push(text),
        }),
    },
    ClipboardType: {CLIPBOARD: 0, PRIMARY: 1},
}, {
    get(t, k) {
        if (k in t) return t[k];
        if (typeof k !== 'string' || k === 'then') return undefined;
        if (/^[A-Z]/.test(k)) {
            _stClasses[k] ??= widgetClass(k);
            return _stClasses[k];
        }
        t[k] = loose();
        return t[k];
    },
});

// ---------------------------------------------------------------- Soup

class SoupSession {
    constructor(props = {}) {
        this.props = props;
        this.features = [];
    }
    add_feature(feature) { this.features.push(feature); }
    send_and_read_async(message, _prio, c, cb) {
        message.callback = cb;
        message.session = this;
        message.cancellable = c;
    }
    send_and_read_finish(result) {
        if (result?.error) throw new Error(result.error);
        return new Bytes(new TextEncoder().encode(result?.body ?? ''));
    }
}

/** Completes the send of a fake Soup `message`, as the server's answer. */
export function answer(message, {status = 200, body = '', error = null} = {}) {
    message.status = status;
    message.callback(message.session, {body, error});
}

class CookieJar {}

const Soup = looseObject({
    Session: SoupSession,
    CookieJar,
    MessageFlags: {NO_REDIRECT: 2},
    Message: {
        new(method, uri) {
            const headers = {};
            const message = {
                method, uri, headers, status: 200,
                get_request_headers: () => ({
                    append: (k, v) => { headers[k] = v; },
                }),
                get_status: () => message.status,
                flags: 0,
                body: null,
                contentType: null,
                set_flags: f => { message.flags = f; },
                set_request_body_from_bytes: (type, bytes) => {
                    message.contentType = type;
                    message.body = new TextDecoder().decode(bytes.get_data());
                },
            };
            fake.http.push(message);
            return message;
        },
    },
});

// -------------------------------------------------------------- Secret

class SecretSchema {
    constructor(name, flags, attributes) {
        this.name = name;
        this.flags = flags;
        this.attributes = attributes;
    }
}

function secretKey(schema, attrs) {
    const sorted = Object.keys(attrs).sort().map(k => [k, attrs[k]]);
    return `${schema.name}|${JSON.stringify(sorted)}`;
}

// libsecret's lookup and clear match the items holding all the given
// attributes, whatever other attributes they hold.
function secretMatches(schema, item, attrs) {
    return item.schema === schema.name &&
        Object.entries(attrs).every(([k, v]) => item.attrs[k] === v);
}

function secretLater(cb, work) {
    let res;
    try {
        if (fake.secretError) throw new Error(fake.secretError);
        res = {value: work()};
    } catch (e) {
        res = {error: e};
    }
    setImmediate(() => cb?.(null, res));
}

function secretFinish(res) {
    if (res.error) throw res.error;
    return res.value;
}

const Secret = looseObject({
    Schema: SecretSchema,
    SchemaFlags: {NONE: 0},
    SchemaAttributeType: {STRING: 0},
    COLLECTION_DEFAULT: 'default',
    CollectionFlags: {NONE: 0},
    password_lookup(schema, attrs, _c, cb) {
        secretLater(cb, () => (fake.secretLocked ? null
            : [...fake.secrets.values()].find(item =>
                secretMatches(schema, item, attrs))?.password ?? null));
    },
    Collection: {
        for_alias(_service, alias, _flags, _c, cb) {
            secretLater(cb, () => (alias !== 'default' || fake.secretNoDefault
                ? null : {get_locked: () => fake.secretLocked}));
        },
        for_alias_finish: secretFinish,
    },
    password_lookup_finish: secretFinish,
    password_store(schema, attrs, collection, label, password, _c, cb) {
        secretLater(cb, () => {
            fake.secrets.set(secretKey(schema, attrs),
                {schema: schema.name, attrs: {...attrs}, collection, label,
                    password});
            return true;
        });
    },
    password_store_finish: secretFinish,
    password_clear(schema, attrs, _c, cb) {
        secretLater(cb, () => {
            let removed = false;
            for (const [key, item] of fake.secrets) {
                if (!secretMatches(schema, item, attrs)) continue;
                fake.secrets.delete(key);
                removed = true;
            }
            return removed;
        });
    },
    password_clear_finish: secretFinish,
});

// --------------------------------------------------------------- GUdev

/**
 * A GUdev.Device stand-in: `name` the kernel name (`1-2.3`), `attrs` its
 * sysfs attributes (idVendor, idProduct, serial…), devtype usb_device.
 */
export function udevDevice(name, attrs, devtype = 'usb_device') {
    return {
        get_name: () => name,
        get_devtype: () => devtype,
        get_subsystem: () => 'usb',
        get_sysfs_attr: k => attrs[k] ?? null,
    };
}

class UdevClient {
    constructor(props = {}) {
        if (fake.udevMissing) throw new Error('Typelib GUdev not found');
        this.props = props;
        this.handlers = [];
        this.queries = 0;
        fake.udevClients.push(this);
    }
    query_by_subsystem(subsystem) {
        this.queries++;
        return subsystem === 'usb' ? [...fake.udevDevices] : [];
    }
    connect(signal, cb) {
        const id = this.handlers.length + 1;
        this.handlers.push({id, signal, cb});
        return id;
    }
    disconnect(id) {
        this.handlers = this.handlers.filter(h => h.id !== id);
    }
}

const GUdev = looseObject({Client: UdevClient});

// ------------------------------------------------------- shell modules

class FakeMenu {
    constructor() { this.items = []; this.handlers = {}; }
    addMenuItem(item) { this.items.push(item); }
    removeAll() { this.items = []; }
    connect(signal, cb) {
        (this.handlers[signal] ??= []).push(cb);
        return 1;
    }
    /** Run the handlers of `signal`, as the shell does. */
    emit(signal, ...args) {
        for (const cb of this.handlers[signal] ?? []) cb(this, ...args);
    }
    disconnect() {}
    open() {}
    close() {}
    toggle() {}
}

class MenuItem {
    constructor(label = '', params = {}) {
        this.text = label;
        this.label = {text: label};
        this.params = params;
        this.handlers = {};
        this.menu = new FakeMenu();
        this.visible = true;
    }
    connect(signal, cb) { this.handlers[signal] = cb; return 1; }
    disconnect() {}
    activate() { this.handlers.activate?.(this); }
    /** A switch item's toggle(): flips its state and emits 'toggled'. */
    toggle() {
        this.state = !(this.state ?? this.params === true);
        this.handlers.toggled?.(this, this.state);
    }
    add_child() {}
    insert_child_at_index() {}
    setOrnament(ornament) { this.ornament = ornament; }
    setSensitive() {}
    destroy() {}
}

class Button {
    constructor(...args) { this._init(...args); }
    _init(_align, name) {
        this.name = name;
        this.menu = new FakeMenu();
        this.visible = true;
    }
    add_child() {}
    remove_child() {}
    get_style() { return this._style ?? null; }
    set_style(style) { this._style = style; }
    connect() { return 1; }
    disconnect() {}
    destroy() { this.destroyed = true; }
    hide() {}
    show() {}
}

class ModalDialog {
    constructor(...args) { this._init(...args); }
    _init(params) {
        this.params = params;
        this.contentLayout = loose();
        this.buttonLayout = loose();
        fake.dialogs.push(this);
    }
    setButtons(buttons) { this.buttons = buttons; }
    open() { this.opened = true; return true; }
    close() { this.closed = true; }
    connect() { return 1; }
    destroy() {}
}

// MessageTray of GNOME Shell 46 on: properties in, actions added by label.
class TrayNotification {
    constructor(props = {}) {
        this.props = props;
        this.source = props.source ?? null;
        this.title = props.title ?? '';
        this.body = props.body ?? '';
        this.actions = [];
    }
    addAction(label, cb) { this.actions.push({label, cb}); }
    connect() { return 1; }
    destroy() { this.destroyed = true; }
}

class TraySource {
    constructor(props = {}) {
        this.props = props;
        this.handlers = [];
        this.destroyed = false;
    }
    addNotification(n) { fake.notifications.push(n); }
    connect(signal, cb) {
        this.handlers.push({signal, cb});
        return this.handlers.length;
    }
    destroy() {
        this.destroyed = true;
        for (const h of this.handlers.filter(x => x.signal === 'destroy'))
            h.cb(this);
    }
}

class Extension {
    constructor(metadata = {}) {
        this.metadata = metadata;
        this.uuid = metadata.uuid ?? 'erplibre-home@technolibre.ca';
        this.path = metadata.path ?? fake.root;
    }
    getSettings() { return fake.settings; }
    openPreferences() { fake.prefsOpened++; }
    gettext(s) { return s; }
}

// The base class of prefs.js, in the preferences process.
class ExtensionPreferences {
    constructor(metadata = {}) {
        this.metadata = metadata;
        this.path = metadata.path ?? fake.root;
    }
    getSettings() { return fake.settings; }
    gettext(s) { return s; }
}

// ui/workspaceAnimation.js of GNOME Shell, cut down to what
// lib/workspace-layout-shell.js overrides: a MonitorGroup lays its
// workspaces out left to right and moves its container along x, and
// animateSwitch orders the pair as the Shell does, then records the
// group with its start and end progress in `fake.switches`.
const _SPACING = 100;

class FakeActor {
    constructor() { this.x = 0; this.y = 0; }
    set_position(x, y) { this.x = x; this.y = y; }
}

class MonitorGroup {
    constructor(...args) { this._init(...args); }
    _init(monitor, workspaceIndices) {
        this._monitor = monitor;
        this._container = new FakeActor();
        this._workspaceGroups = [];
        this.notified = 0;
        const wm = globalThis.global.workspace_manager;
        let x = 0;
        for (const i of workspaceIndices) {
            const group = new FakeActor();
            group.workspace = wm.get_workspace_by_index(i);
            group.set_position(x, 0);
            this._workspaceGroups.push(group);
            x += this.baseDistance;
        }
        this.progress = this.getWorkspaceProgress(wm.get_active_workspace());
    }
    get baseDistance() { return this._monitor.width + _SPACING; }
    get progress() { return -this._container.x / this.baseDistance; }
    set progress(p) {
        this._container.x = -Math.round(p * this.baseDistance);
        this.notify('progress');
    }
    notify() { this.notified++; }
    get index() { return this._monitor.index; }
    getWorkspaceProgress(workspace) {
        const group = this._workspaceGroups.find(g =>
            g.workspace.index() === workspace.index());
        return this._getWorkspaceGroupProgress(group);
    }
    _getWorkspaceGroupProgress(group) {
        return group.x / this.baseDistance;
    }
}

class WorkspaceAnimationController {
    animateSwitch(from, to, direction) {
        const D = GI.Meta.MotionDirection;
        const first = [D.UP, D.LEFT, D.UP_LEFT, D.UP_RIGHT]
            .includes(direction);
        const wm = globalThis.global.workspace_manager;
        const group = new MonitorGroup(fake.monitor,
            first ? [to, from] : [from, to]);
        group.progress = group.getWorkspaceProgress(
            wm.get_workspace_by_index(from));
        const start = group.progress;
        const end = group.getWorkspaceProgress(wm.get_workspace_by_index(to));
        fake.switches.push({group, start, end});
        return group;
    }
}

const RESOURCES = {
    'resource:///org/gnome/shell/ui/main.js': {
        notify: (title, body) => fake.notified.push([title, body]),
        panel: {
            addToStatusArea: (role, indicator, position, box) =>
                fake.panel.push({role, indicator, position, box,
                    widgetCount: fake.widgets.length}),
        },
        layoutManager: loose(),
        extensionManager: loose(),
        messageTray: loose(),
        overview: loose(),
        wm: loose(),
        sessionMode: fake.sessionMode,
        activateWindow() {},
    },
    'resource:///org/gnome/shell/ui/panelMenu.js': {Button},
    'resource:///org/gnome/shell/ui/workspaceAnimation.js': {
        MonitorGroup, WorkspaceAnimationController,
        WORKSPACE_SPACING: _SPACING},
    'resource:///org/gnome/shell/ui/popupMenu.js': {
        PopupMenuItem: MenuItem,
        PopupSubMenuMenuItem: MenuItem,
        PopupBaseMenuItem: MenuItem,
        PopupSeparatorMenuItem: MenuItem,
        PopupSwitchMenuItem: MenuItem,
        PopupMenuSection: FakeMenu,
        Ornament: loose(),
    },
    'resource:///org/gnome/shell/ui/modalDialog.js': {ModalDialog},
    'resource:///org/gnome/shell/ui/messageTray.js': {
        Source: TraySource, Notification: TrayNotification},
    'resource:///org/gnome/shell/extensions/extension.js': {Extension},
    'resource:///org/gnome/shell/misc/config.js': {PACKAGE_VERSION: '48.0'},
    'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js':
        {ExtensionPreferences},
};

const GI = {
    Gio, GLib, GObject, St, Soup, Secret, GUdev,
    Clutter: loose(), Meta: loose(), Shell: loose(), Gtk: loose(),
    Adw: loose(),
};
// The enum values of Mutter 18 (Meta typelib).
GI.Meta.DisplayCorner = {TOPLEFT: 0, TOPRIGHT: 1, BOTTOMLEFT: 2,
    BOTTOMRIGHT: 3};
GI.Meta.MotionDirection = {UP: -1, DOWN: -2, LEFT: -3, RIGHT: -4,
    UP_LEFT: -5, UP_RIGHT: -6, DOWN_LEFT: -7, DOWN_RIGHT: -8};

globalThis.__gjsFake = {gi: GI, resources: RESOURCES};

registerHooks({
    resolve(specifier, context, next) {
        if (specifier.startsWith('gi://') || specifier.startsWith('resource:'))
            return {url: specifier, shortCircuit: true};
        return next(specifier, context);
    },
    load(url, context, next) {
        if (url.startsWith('gi://')) {
            const name = url.slice('gi://'.length).split('?')[0];
            return {
                format: 'module',
                shortCircuit: true,
                source: 'export default globalThis.__gjsFake.gi['
                    + `${JSON.stringify(name)}];`,
            };
        }
        if (url.startsWith('resource:')) {
            const names = Object.keys(RESOURCES[url] ?? {});
            const ref = 'globalThis.__gjsFake.resources'
                + `[${JSON.stringify(url)}]`;
            return {
                format: 'module',
                shortCircuit: true,
                source: names.map(n =>
                    `export const ${n} = ${ref}[${JSON.stringify(n)}];`)
                    .join('\n'),
            };
        }
        return next(url, context);
    },
});

// ------------------------------------------------------------ settings

function parseVariant(type, text) {
    const t = text.trim();
    if (type === 'b') return t === 'true';
    if (type === 'i') return parseInt(t, 10);
    if (type === 's') return JSON.parse(`"${t.slice(1, -1)
        .replace(/\\'/g, '\'').replace(/"/g, '\\"')}"`);
    if (type === 'as') {
        const body = t.replace(/^@as\s*/, '').slice(1, -1).trim();
        if (body === '') return [];
        return body.split(',').map(s => parseVariant('s', s));
    }
    throw new Error(`gjs-fake: no parser for GVariant type ${type}`);
}

/**
 * The keys of the extension's gschema: a Map name → {type, value}, value
 * being the default as GSettings unpacks it.
 */
export function schemaDefaults() {
    const xml = fs.readFileSync(SCHEMA, 'utf8');
    const keys = new Map();
    const re = /<key\s+name="([^"]+)"\s+type="([^"]+)"\s*>([\s\S]*?)<\/key>/g;
    for (const [, name, type, body] of xml.matchAll(re)) {
        const m = /<default>([\s\S]*?)<\/default>/.exec(body);
        keys.set(name, {type, value: m ? parseVariant(type, m[1]) : null});
    }
    return keys;
}

/** A Gio.Settings stand-in: the gschema defaults, then `overrides`. */
export function makeSettings(overrides = {}) {
    return settingsStore(schemaDefaults(), overrides);
}

/**
 * A Gio.Settings stand-in for the keys of `keys` (a Map name → {type,
 * value}, as schemaDefaults gives), `overrides` set over their values.
 */
export function settingsStore(keys, overrides = {}) {
    const values = new Map([...keys].map(([k, v]) => [k, v.value]));
    for (const [k, v] of Object.entries(overrides)) values.set(k, v);
    const handlers = [];
    const bindings = [];
    let nextId = 0;
    const check = k => {
        if (!keys.has(k)) throw new Error(`gjs-fake: no key ${k}`);
    };
    const set = (k, v) => {
        check(k);
        values.set(k, v);
        for (const h of handlers.filter(x =>
            x.signal === `changed::${k}` || x.signal === 'changed'))
            h.cb(settings, k);
        return true;
    };
    const settings = {
        get_boolean: k => { check(k); return values.get(k); },
        get_int: k => { check(k); return values.get(k); },
        get_string: k => { check(k); return values.get(k); },
        get_strv: k => { check(k); return [...values.get(k)]; },
        set_boolean: set,
        set_int: set,
        set_string: set,
        set_strv: (k, v) => set(k, [...v]),
        get_value: k => {
            check(k);
            const v = values.get(k);
            return {deep_unpack: () => v, unpack: () => v,
                get_type_string: () => keys.get(k).type};
        },
        set_value: (k, variant) => set(k, variant.value),
        bind: (k, object, property, flags) => {
            check(k);
            bindings.push({key: k, object, property, flags});
        },
        reset: k => set(k, keys.get(k).value),
        connect: (signal, cb) => {
            handlers.push({id: ++nextId, signal, cb});
            return nextId;
        },
        disconnect: id => {
            const i = handlers.findIndex(h => h.id === id);
            if (i >= 0) handlers.splice(i, 1);
        },
        handlers,
        bindings,
    };
    return settings;
}

/** The GNOME schemas fake.reset() installs, at GNOME's defaults. */
function defaultSystemSchemas() {
    return {
        'org.gnome.desktop.wm.preferences': settingsStore(new Map([
            ['workspace-names', {type: 'as', value: []}],
            ['num-workspaces', {type: 'i', value: 4}],
        ])),
        'org.gnome.mutter': settingsStore(new Map([
            ['dynamic-workspaces', {type: 'b', value: true}],
        ])),
    };
}

/**
 * A Meta.WorkspaceManager stand-in with `count` workspaces, `active`
 * the active one. Each workspace has index(), list_windows() (its
 * `windows` array, empty at first) and activate(time), which records
 * `time` in `wm.activations` and makes it active. set_count(n) and
 * set_active(i) change the manager and emit the signals Mutter emits:
 * 'workspace-added' or 'workspace-removed' then 'notify::n-workspaces',
 * and 'active-workspace-changed'. connect/disconnect keep `handlers`.
 * append_new_workspace(activate, time) adds one at the end, and
 * remove_workspace(workspace, time) takes that workspace out wherever it
 * is, recording its index in `wm.removed`; both emit the signals of
 * set_count.
 * `layout_rows` and `layout_columns` start at Mutter's 1 and -1;
 * override_workspace_layout(corner, vertical, rows, columns) records its
 * arguments in `wm.overrides`, sets them and emits 'notify::layout-rows'
 * and 'notify::layout-columns'.
 */
export function workspaceManager({count = 1, active = 0} = {}) {
    const handlers = [];
    let nextId = 0;
    const workspaces = [];
    const wm = {
        handlers,
        activations: [],
        overrides: [],
        layout_rows: 1,
        layout_columns: -1,
        override_workspace_layout(corner, vertical, rows, columns) {
            wm.overrides.push([corner, vertical, rows, columns]);
            wm.layout_rows = rows;
            wm.layout_columns = columns;
            wm.emit('notify::layout-rows');
            wm.emit('notify::layout-columns');
        },
        active,
        get n_workspaces() { return workspaces.length; },
        get_n_workspaces: () => workspaces.length,
        get_active_workspace_index: () => wm.active,
        get_active_workspace: () => workspaces[wm.active] ?? null,
        get_workspace_by_index: i => workspaces[i] ?? null,
        connect(signal, cb) {
            handlers.push({id: ++nextId, signal, cb});
            return nextId;
        },
        disconnect(id) {
            const i = handlers.findIndex(h => h.id === id);
            if (i >= 0) handlers.splice(i, 1);
        },
        emit(signal, ...args) {
            for (const h of handlers.filter(x => x.signal === signal))
                h.cb(wm, ...args);
        },
        set_active(i) {
            wm.active = i;
            wm.emit('active-workspace-changed');
        },
        set_count(n) {
            const added = n > workspaces.length;
            while (workspaces.length < n) workspaces.push(makeWs());
            workspaces.length = n;
            if (wm.active >= n) wm.active = n - 1;
            wm.emit(added ? 'workspace-added' : 'workspace-removed');
            wm.emit('notify::n-workspaces');
        },
        removed: [],
        append_new_workspace(_activate, _time) {
            const ws = makeWs();
            workspaces.push(ws);
            wm.emit('workspace-added');
            wm.emit('notify::n-workspaces');
            return ws;
        },
        remove_workspace(ws, _time) {
            const i = workspaces.indexOf(ws);
            if (i < 0) return;
            wm.removed.push(i);
            workspaces.splice(i, 1);
            if (wm.active >= workspaces.length)
                wm.active = workspaces.length - 1;
            wm.emit('workspace-removed');
            wm.emit('notify::n-workspaces');
        },
        workspaces,
    };
    const makeWs = () => {
        const ws = {
            windows: [],
            index: () => workspaces.indexOf(ws),
            list_windows: () => [...ws.windows],
            activate: time => {
                wm.activations.push(time);
                wm.set_active(ws.index());
            },
        };
        return ws;
    };
    for (let i = 0; i < count; i++) workspaces.push(makeWs());
    return wm;
}
