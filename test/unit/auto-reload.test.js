// The automatic hot reload on a new commit: the pure part of
// lib/auto-reload.js, then AutoReloadController (lib/auto-reload-shell.js)
// and its wiring in extension.js on the fakes of gjs-fake.js.
import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fake, makeSettings, settle} from './gjs-fake.js';
import {AUTO_RELOAD_CLEAN_KEY, AUTO_RELOAD_KEY, AUTO_RELOAD_TESTS_KEY,
    DEBOUNCE_MS, HEAD_RECORD, RELOGIN_KEYS, STEP_TIMEOUT_MS,
    autoReloadPlan, findGitDirs, headWatchDirs, isCheckedJs, localeTargets,
    newReloadUuid, parsePackedRefs, preflightSteps, readHead, realPath,
    reloginReasons, shortSha, staleReloadUuids, stepFailure, withUuid}
    from '../../lib/auto-reload.js';

// After gjs-fake.js: these import gi:// modules statically.
const {AutoReloadController, ENABLE_WAIT_MS} =
    await import('../../lib/auto-reload-shell.js');
const {default: ERPLibreHomeExtension} = await import('../../extension.js');

const MAIN = 'erplibre-home@technolibre.ca';
const PREFIX = 'erplibre-home-reload-';
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);
const OPTS = {mainUuid: MAIN, reloadPrefix: PREFIX};

beforeEach(() => fake.reset());

/** `files` ({path: text}) as a read() over memory; null elsewhere. */
function memRead(files) {
    return p => (Object.hasOwn(files, p) ? files[p] : null);
}

// ---------------------------------------------------------------- pure

test('the git directory is found from a folder inside the work tree', () => {
    const read = memRead({'/w/repo/.git/HEAD': 'ref: refs/heads/main\n'});
    assert.deepEqual(findGitDirs('/w/repo/lib/sub', read),
        {workTree: '/w/repo', gitDir: '/w/repo/.git',
            commonDir: '/w/repo/.git'});
    assert.equal(findGitDirs('/elsewhere/x', read), null);
});

test('a linked worktree reads HEAD in its gitdir, refs in commondir', () => {
    const read = memRead({
        '/w/wt/.git': 'gitdir: ../main/.git/worktrees/wt\n',
        '/w/main/.git/worktrees/wt/commondir': '../..\n',
        '/w/main/.git/worktrees/wt/HEAD': 'ref: refs/heads/dev/x\n',
        '/w/main/.git/refs/heads/dev/x': `${SHA_B}\n`,
    });
    const dirs = findGitDirs('/w/wt', read);
    assert.deepEqual(dirs, {workTree: '/w/wt',
        gitDir: '/w/main/.git/worktrees/wt', commonDir: '/w/main/.git'});
    assert.deepEqual(readHead(dirs, read), {sha: SHA_B, ref: 'refs/heads/dev/x'});
    assert.deepEqual(headWatchDirs(dirs, 'refs/heads/dev/x'), [
        '/w/main/.git/worktrees/wt', '/w/main/.git',
        '/w/main/.git/refs/heads/dev']);
});

test('a branch without a loose file is read from packed-refs', () => {
    const packed = `# pack-refs with: peeled fully-peeled sorted\n${SHA_A} refs/heads/main\n` +
        `${SHA_C} refs/tags/v1\n^${SHA_B}\n`;
    assert.deepEqual([...parsePackedRefs(packed)], [
        ['refs/heads/main', SHA_A], ['refs/tags/v1', SHA_C]]);
    const read = memRead({'/r/.git/HEAD': 'ref: refs/heads/main\n',
        '/r/.git/packed-refs': packed});
    const dirs = findGitDirs('/r', read);
    assert.deepEqual(readHead(dirs, read), {sha: SHA_A, ref: 'refs/heads/main'});
});

test('a detached HEAD is its commit; an unborn or broken one is null', () => {
    const dirs = {gitDir: '/r/.git', commonDir: '/r/.git'};
    assert.deepEqual(readHead(dirs, memRead({'/r/.git/HEAD': `${SHA_C}\n`})),
        {sha: SHA_C, ref: null});
    assert.deepEqual(readHead(dirs,
        memRead({'/r/.git/HEAD': 'ref: refs/heads/new\n'})),
    {sha: null, ref: 'refs/heads/new'});
    assert.deepEqual(readHead(dirs, memRead({'/r/.git/HEAD': 'garbage'})),
        {sha: null, ref: null});
    assert.deepEqual(readHead(null, memRead({})), {sha: null, ref: null});
});

test('the watched directories are those that really hold the files', () => {
    // A checkout whose .git links its refs and packed-refs elsewhere.
    const links = {'/c/.git/refs': '/store/p.git/refs',
        '/c/.git/packed-refs': '../../store/p.git/packed-refs'};
    const readLink = p => links[p] ?? null;
    assert.equal(realPath('/c/.git/refs/heads/main', readLink),
        '/store/p.git/refs/heads/main');
    assert.deepEqual(headWatchDirs({gitDir: '/c/.git', commonDir: '/c/.git'},
        'refs/heads/main', readLink), ['/c/.git', '/store/p.git',
        '/store/p.git/refs/heads']);
    assert.deepEqual(headWatchDirs(null, null), []);
});

test('only the keys a login reads ask for a new login', () => {
    const meta = {'uuid': MAIN, 'name': 'X', 'version': 1,
        'shell-version': ['47', '48'], 'session-modes': ['user'],
        'settings-schema': 'org.example.x'};
    assert.deepEqual(RELOGIN_KEYS, ['uuid', 'shell-version',
        'session-modes', 'settings-schema']);
    assert.deepEqual(reloginReasons(meta, {...meta, version: 2,
        name: 'Y'}, OPTS), []);
    // A reload copy counts as the main UUID it was copied from.
    assert.deepEqual(reloginReasons({...meta, uuid: `${PREFIX}17@technolibre.ca`},
        meta, OPTS), []);
    assert.deepEqual(reloginReasons(meta, {...meta,
        'session-modes': ['user', 'unlock-dialog'],
        'shell-version': ['48']}, OPTS), ['shell-version', 'session-modes']);
    assert.deepEqual(reloginReasons(meta, {...meta, uuid: 'other@x'}, OPTS),
        ['uuid']);
});

test('a HEAD reloads once, unless it is the baseline or handled', () => {
    const handled = new Set([SHA_C]);
    const plan = (sha, reasons = []) =>
        autoReloadPlan({sha, baseline: SHA_A, handled, reasons});
    assert.equal(plan(null), 'none');
    assert.equal(plan(SHA_A), 'none');
    assert.equal(plan(SHA_C), 'none');
    assert.equal(plan(SHA_B), 'reload');
    assert.equal(plan(SHA_B, ['session-modes']), 'relogin');
});

test('the syntax check covers the entry points, lib, indicators and ui',
    () => {
    for (const rel of ['extension.js', 'prefs.js', 'lib/a.js',
        'lib/deep/b.js', 'indicators/c.js', 'ui/d.js'])
        assert.ok(isCheckedJs(rel), rel);
    for (const rel of ['tools/pick-color.js', 'test/unit/x.test.js',
        'lib/readme.md', 'hooks/h.js', 'scratch.js', 'run.js'])
        assert.ok(!isCheckedJs(rel), rel);
});

test('the preflight prefers gjs, falls back to node, adds the tests', () => {
    const files = ['/s/extension.js', '/s/lib/a.js'];
    const all = n => ['gjs', 'node', 'glib-compile-schemas'].includes(n);
    let r = preflightSteps({srcDir: '/s', files, checker: '/s/tools/c.js',
        has: all, runTests: false});
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(r.steps.map(s => s.id), ['syntax', 'schemas']);
    assert.deepEqual(r.steps[0].argv, ['env', '-u', 'DISPLAY', '-u',
        'WAYLAND_DISPLAY', 'gjs', '-m', '/s/tools/c.js', ...files]);
    assert.deepEqual(r.steps[1].argv, ['glib-compile-schemas', '--strict',
        '--dry-run', '/s/schemas']);
    assert.equal(r.steps[0].timeoutMs, STEP_TIMEOUT_MS.syntax);

    r = preflightSteps({srcDir: '/s', files, checker: '/s/tools/c.js',
        has: n => n === 'node', runTests: true});
    assert.deepEqual(r.steps.map(s => s.id), ['syntax', 'tests']);
    assert.deepEqual(r.steps[0].argv.slice(0, 3), ['sh', '-c',
        'for f do node --check "$f" || exit 1; done']);
    assert.deepEqual(r.steps[0].argv.slice(4), files);
    assert.deepEqual(r.steps[1].argv, ['sh', '-c',
        'cd "$1" && exec node --test test/unit/*.test.js', 'sh', '/s']);
    assert.deepEqual(r.skipped, ['schemas']);

    r = preflightSteps({srcDir: '/s', files, checker: null,
        has: () => false, runTests: true});
    assert.deepEqual(r.steps, []);
    assert.deepEqual(r.skipped, ['syntax', 'schemas', 'tests']);
});

test('a failed step is journaled with its exit and its last lines', () => {
    const step = {id: 'syntax', timeoutMs: 60000};
    assert.equal(stepFailure(step, {exit: 1,
        stderr: 'one\n\ntwo\nthree\n'}, 2), 'syntax failed (exit 1): two | three');
    assert.equal(stepFailure(step, {exit: 2, stderr: '', stdout: 'out'}),
        'syntax failed (exit 2): out');
    assert.equal(stepFailure(step, {timedOut: true, exit: -1}),
        'syntax timed out after 60 s');
});

test('the clean-up keeps the main UUID and the copies asked for', () => {
    const names = [MAIN, `${PREFIX}1@technolibre.ca`,
        `${PREFIX}2@technolibre.ca`, 'other@example.org'];
    assert.deepEqual(staleReloadUuids(names, {...OPTS,
        keep: [`${PREFIX}2@technolibre.ca`]}), [`${PREFIX}1@technolibre.ca`]);
    // A main UUID carrying the prefix is still kept.
    assert.deepEqual(staleReloadUuids([`${PREFIX}main`],
        {reloadPrefix: PREFIX, mainUuid: `${PREFIX}main`}), []);
});

test('a new reload UUID is the second, the next one when taken', () => {
    assert.equal(newReloadUuid({...OPTS, ms: 1700000000999}),
        `${PREFIX}1700000000@technolibre.ca`);
    assert.equal(newReloadUuid({...OPTS, ms: 1700000000000,
        taken: [`${PREFIX}1700000000@technolibre.ca`]}),
    `${PREFIX}1700000001@technolibre.ca`);
});

test('the catalogs compile per language, the template left out', () => {
    assert.deepEqual(localeTargets(['fr.po', 'x.pot', 'en.po'], 'dom'), [
        {lang: 'en', po: 'en.po', mo: 'locale/en/LC_MESSAGES/dom.mo'},
        {lang: 'fr', po: 'fr.po', mo: 'locale/fr/LC_MESSAGES/dom.mo'}]);
});

test('withUuid changes the uuid value only', () => {
    const text = '{\n  "uuid": "a@b",\n  "name": "uuid"\n}\n';
    assert.equal(withUuid(text, 'c@d'), '{\n  "uuid": "c@d",\n  "name": "uuid"\n}\n');
    assert.equal(shortSha(SHA_B), 'bbbbbbbbbb');
});

// ------------------------------------------------------------ controller

const META = {'uuid': MAIN, 'name': 'Invented', 'version': 1,
    'shell-version': ['48'], 'session-modes': ['user', 'unlock-dialog'],
    'gettext-domain': 'invented-domain',
    'settings-schema': 'org.example.invented'};

function write(p, text) {
    fs.mkdirSync(path.dirname(p), {recursive: true});
    fs.writeFileSync(p, text);
}

/** A checkout on branch main at SHA_A, under the fake root. */
function checkout(meta = META) {
    const src = path.join(fake.root, 'src');
    write(`${src}/.git/HEAD`, 'ref: refs/heads/main\n');
    write(`${src}/.git/refs/heads/main`, `${SHA_A}\n`);
    write(`${src}/metadata.json`, `${JSON.stringify(meta, null, 2)}\n`);
    write(`${src}/extension.js`, 'export default 1;\n');
    write(`${src}/lib/a.js`, 'export const a = 1;\n');
    write(`${src}/lib/deep/b.js`, 'export const b = 1;\n');
    write(`${src}/tools/check-syntax.js`, '// checker\n');
    write(`${src}/tools/pick-color.js`, '// not checked\n');
    write(`${src}/test/unit/x.test.js`, '// not checked\n');
    write(`${src}/schemas/org.example.invented.gschema.xml`, '<schemalist/>\n');
    write(`${src}/po/fr.po`, 'msgid ""\nmsgstr ""\n');
    write(`${src}/po/invented-domain.pot`, '');
    return src;
}

function commit(src, sha) {
    write(`${src}/.git/refs/heads/main`, `${sha}\n`);
}

/**
 * GNOME Shell's extension manager over `extensionsDir`: each call lands
 * in `calls`; an enabled UUID takes the state `enableState(uuid)`
 * gives, 1 (ENABLED) by default.
 */
function manager({enableState = () => 1, loadFails = false} = {}) {
    const exts = new Map();
    const handlers = [];
    return {
        calls: [],
        exts,
        createExtensionObject(uuid, dir, type) {
            this.calls.push(['create', uuid, dir.get_path(), type]);
            const ext = {uuid, dir, state: 6};
            exts.set(uuid, ext);
            return ext;
        },
        async loadExtension(ext) {
            this.calls.push(['load', ext.uuid]);
            if (loadFails) throw new Error('invented load failure');
        },
        disableExtension(uuid) {
            this.calls.push(['disable', uuid]);
            const ext = exts.get(uuid);
            if (ext) ext.state = 2;
        },
        enableExtension(uuid) {
            this.calls.push(['enable', uuid]);
            const ext = exts.get(uuid) ?? {uuid};
            exts.set(uuid, ext);
            ext.state = enableState(uuid);
            for (const h of handlers) h(this, ext);
        },
        lookup(uuid) { return exts.get(uuid) ?? null; },
        connect(_signal, cb) {
            handlers.push(cb);
            return handlers.length;
        },
        disconnect() {},
    };
}

/**
 * Answers the subprocesses as their programs would: glib-compile-schemas
 * writes gschemas.compiled into its --targetdir, msgfmt writes its -o
 * file; `extra(argv)` answers first when it returns an answer.
 */
function answerPrograms(extra = () => null) {
    fake.onSpawn = argv => {
        const a = extra(argv);
        if (a) return a;
        if (argv[0] === 'glib-compile-schemas' && !argv.includes('--dry-run')) {
            const target = argv.find(x => x.startsWith('--targetdir='))
                .slice('--targetdir='.length);
            write(`${target}/gschemas.compiled`, 'compiled');
        }
        if (argv[0] === 'msgfmt') write(argv[argv.indexOf('-o') + 1], 'mo');
        return {};
    };
}

/**
 * A controller running as `selfUuid` from `selfDir` over the checkout
 * `src`, the switch on unless `on` is false; `logs` holds its journal
 * lines.
 */
function controller(src, {selfUuid = MAIN, selfDir = src, meta = META,
    on = true, tests = false, clean = true, mgr = manager()} = {}) {
    const settings = makeSettings({[AUTO_RELOAD_KEY]: on,
        [AUTO_RELOAD_TESTS_KEY]: tests, [AUTO_RELOAD_CLEAN_KEY]: clean});
    const extensionsDir = path.join(fake.root, 'extensions');
    fs.mkdirSync(extensionsDir, {recursive: true});
    const logs = [];
    const removed = [];
    const ctl = new AutoReloadController({settings, manager: mgr, srcDir: src,
        selfDir, selfUuid, selfMetadata: {...meta, uuid: selfUuid},
        mainUuid: MAIN, reloadPrefix: PREFIX, extensionsDir,
        listReloadUuids: () => fs.readdirSync(extensionsDir)
            .filter(n => n.startsWith(PREFIX)),
        removeUuid: uuid => {
            removed.push(uuid);
            fs.rmSync(`${extensionsDir}/${uuid}`, {recursive: true,
                force: true});
        },
        notify: (title, body) => fake.notified.push([title, body]),
        log: m => logs.push(m),
        state: {baseline: undefined, handled: new Set()}});
    ctl.start();
    ctl.resume();
    return {ctl, settings, logs, removed, extensionsDir, mgr};
}

const argvs = () => fake.spawned.map(r => r.argv);

test('a new commit is checked, built as a copy and swapped in', async () => {
    const src = checkout();
    fake.programs = ['gjs', 'glib-compile-schemas', 'msgfmt'];
    answerPrograms();
    const {ctl, logs, extensionsDir, mgr} = controller(src);
    assert.equal(await ctl.check(), 'none');
    commit(src, SHA_B);
    assert.equal(await ctl.check(), 'reloaded');

    const [syntax, dry, compile, msgfmt] = argvs();
    assert.deepEqual(syntax, ['env', '-u', 'DISPLAY', '-u', 'WAYLAND_DISPLAY',
        'gjs', '-m', `${src}/tools/check-syntax.js`, `${src}/extension.js`,
        `${src}/lib/a.js`, `${src}/lib/deep/b.js`]);
    assert.deepEqual(dry, ['glib-compile-schemas', '--strict', '--dry-run',
        `${src}/schemas`]);
    const uuid = mgr.calls.find(c => c[0] === 'create')[1];
    assert.match(uuid, /^erplibre-home-reload-\d+@technolibre\.ca$/);
    const dir = `${extensionsDir}/${uuid}`;
    assert.deepEqual(compile, ['glib-compile-schemas', '--strict',
        `--targetdir=${dir}/schemas`, `${src}/schemas`]);
    assert.deepEqual(msgfmt, ['msgfmt', '--check', '-o',
        `${dir}/locale/fr/LC_MESSAGES/invented-domain.mo.tmp`,
        `${src}/po/fr.po`]);

    // The copy: links to the checkout, its own metadata, schemas,
    // catalogs and commit.
    assert.equal(fs.readlinkSync(`${dir}/lib`), `${src}/lib`);
    assert.equal(fs.readlinkSync(`${dir}/extension.js`), `${src}/extension.js`);
    for (const own of ['metadata.json', 'schemas', 'locale', HEAD_RECORD])
        assert.ok(!fs.lstatSync(`${dir}/${own}`).isSymbolicLink(), own);
    assert.ok(!fs.existsSync(`${dir}/.git`));
    assert.equal(JSON.parse(fs.readFileSync(`${dir}/metadata.json`,
        'utf8')).uuid, uuid);
    assert.equal(JSON.parse(fs.readFileSync(`${src}/metadata.json`,
        'utf8')).uuid, MAIN);
    assert.equal(fs.readFileSync(`${dir}/${HEAD_RECORD}`, 'utf8'), `${SHA_B}\n`);
    assert.equal(fs.readFileSync(`${dir}/schemas/gschemas.compiled`, 'utf8'),
        'compiled');
    assert.ok(fs.existsSync(
        `${dir}/locale/fr/LC_MESSAGES/invented-domain.mo`));
    assert.ok(!fs.existsSync(
        `${dir}/locale/fr/LC_MESSAGES/invented-domain.mo.tmp`));

    assert.deepEqual(mgr.calls.map(c => c.slice(0, 2)), [['create', uuid],
        ['load', uuid], ['disable', MAIN], ['enable', uuid]]);
    assert.equal(mgr.calls[0][3], 2);
    assert.ok(logs.some(l => l === `auto-reload: bbbbbbbbbb loaded as ${uuid}`),
        logs.join('\n'));
    // The wait for the enabled state left no timer behind.
    const wait = fake.timeouts.find(t => t.ms === ENABLE_WAIT_MS);
    assert.ok(wait.removed);
});

test('a failed check keeps the running version and journals why',
    async () => {
        const src = checkout();
        fake.programs = ['gjs', 'glib-compile-schemas'];
        answerPrograms(argv => (argv[5] === 'gjs'
            ? {exit: 1, stderr: `${src}/lib/a.js:3: expected expression\n`}
            : null));
        const {ctl, logs, extensionsDir, mgr} = controller(src);
        commit(src, SHA_B);
        assert.equal(await ctl.check(), 'refused');
        assert.deepEqual(mgr.calls, []);
        assert.deepEqual(fs.readdirSync(extensionsDir), []);
        assert.deepEqual(logs, [`auto-reload: bbbbbbbbbb not loaded, running version kept: syntax failed (exit 1): ${src}/lib/a.js:3: expected expression`]);
        // The same commit is not checked again; the next one is.
        const spawned = fake.spawned.length;
        assert.equal(await ctl.check(), 'none');
        assert.equal(fake.spawned.length, spawned);
        commit(src, SHA_C);
        answerPrograms();
        assert.equal(await ctl.check(), 'reloaded');
    });

test('a broken schema stops the reload at the dry run', async () => {
    const src = checkout();
    fake.programs = ['glib-compile-schemas'];
    answerPrograms(argv => (argv.includes('--dry-run')
        ? {exit: 1, stderr: 'invented.gschema.xml: invalid key\n'} : null));
    const {ctl, logs, mgr} = controller(src);
    commit(src, SHA_B);
    assert.equal(await ctl.check(), 'refused');
    assert.deepEqual(mgr.calls, []);
    assert.match(logs[0], /syntax check skipped, its program is not installed/);
    assert.match(logs[1], /schemas failed \(exit 1\): invented\.gschema\.xml: invalid key$/);
});

test('a check past its time limit is killed and refused', async () => {
    const src = checkout();
    fake.programs = ['gjs', 'glib-compile-schemas'];
    answerPrograms(argv => (argv[5] === 'gjs' ? {hang: true} : null));
    const {ctl, logs, mgr} = controller(src);
    commit(src, SHA_B);
    const pending = ctl.check();
    await settle();
    const limit = fake.timeouts.find(t => t.ms === STEP_TIMEOUT_MS.syntax);
    limit.fn();
    assert.equal(await pending, 'refused');
    assert.ok(fake.spawned[0].killed);
    assert.match(logs.at(-1), /syntax timed out after 60 s$/);
    assert.deepEqual(mgr.calls, []);
});

test('the unit tests run when asked, node being installed', async () => {
    const src = checkout();
    fake.programs = ['node', 'glib-compile-schemas'];
    answerPrograms(argv => (argv[2]?.includes('node --test')
        ? {exit: 1, stdout: 'not ok 3 - invented test\n'} : null));
    const {ctl, logs} = controller(src, {tests: true});
    commit(src, SHA_B);
    assert.equal(await ctl.check(), 'refused');
    assert.deepEqual(argvs().map(a => a[0]), ['sh', 'glib-compile-schemas',
        'sh']);
    assert.match(logs.at(-1), /tests failed \(exit 1\): not ok 3 - invented test$/);
});

test('a copy that does not start is removed, the previous one enabled',
    async () => {
        const src = checkout();
        fake.programs = ['gjs', 'glib-compile-schemas'];
        answerPrograms();
        const mgr = manager({enableState: uuid => (uuid === MAIN ? 1 : 3)});
        const {ctl, logs, extensionsDir, removed} = controller(src, {mgr});
        commit(src, SHA_B);
        assert.equal(await ctl.check(), 'rolled-back');
        const uuid = mgr.calls[0][1];
        assert.deepEqual(mgr.calls.slice(2).map(c => c.slice(0, 2)), [
            ['disable', MAIN], ['enable', uuid], ['disable', uuid],
            ['enable', MAIN]]);
        assert.deepEqual(removed, [uuid]);
        assert.deepEqual(fs.readdirSync(extensionsDir), []);
        assert.match(logs.at(-1), /did not start \(state 3\), back to erplibre-home@technolibre\.ca$/);
        assert.equal(await ctl.check(), 'none');
    });

test('a copy that never reaches the enabled state times out', async () => {
    const src = checkout();
    answerPrograms();
    const mgr = manager({enableState: () => 8});
    const {ctl} = controller(src, {mgr});
    commit(src, SHA_B);
    const pending = ctl.check();
    await settle();
    fake.timeouts.find(t => t.ms === ENABLE_WAIT_MS && !t.removed).fn();
    assert.equal(await pending, 'rolled-back');
});

test('a load failure removes the copy and changes nothing else', async () => {
    const src = checkout();
    answerPrograms();
    const mgr = manager({loadFails: true});
    const {ctl, logs, extensionsDir} = controller(src, {mgr});
    commit(src, SHA_B);
    assert.equal(await ctl.check(), 'refused');
    assert.deepEqual(mgr.calls.map(c => c[0]), ['create', 'load']);
    assert.deepEqual(fs.readdirSync(extensionsDir), []);
    assert.match(logs.at(-1), /invented load failure$/);
});

test('the clean-up removes the older copies, not the new nor the main',
    async () => {
        const src = checkout();
        answerPrograms();
        const old = `${PREFIX}100@technolibre.ca`;
        const {ctl, extensionsDir, removed, mgr} = controller(src);
        fs.mkdirSync(`${extensionsDir}/${old}`);
        fs.mkdirSync(`${extensionsDir}/${MAIN}`);
        commit(src, SHA_B);
        assert.equal(await ctl.check(), 'reloaded');
        const uuid = mgr.calls[0][1];
        assert.deepEqual(removed, [old]);
        assert.deepEqual(fs.readdirSync(extensionsDir).sort(),
            [MAIN, uuid].sort());
    });

test('without the clean-up the older copies stay', async () => {
    const src = checkout();
    answerPrograms();
    const old = `${PREFIX}100@technolibre.ca`;
    const {ctl, extensionsDir, removed} = controller(src, {clean: false});
    fs.mkdirSync(`${extensionsDir}/${old}`);
    commit(src, SHA_B);
    assert.equal(await ctl.check(), 'reloaded');
    assert.deepEqual(removed, []);
    assert.equal(fs.readdirSync(extensionsDir).length, 2);
});

test('a metadata change a login reads is notified once, not reloaded',
    async () => {
        const src = checkout();
        answerPrograms();
        const {ctl, logs, mgr} = controller(src);
        write(`${src}/metadata.json`, JSON.stringify({...META,
            'session-modes': ['user']}));
        commit(src, SHA_B);
        assert.equal(await ctl.check(), 'relogin');
        assert.deepEqual(mgr.calls, []);
        assert.equal(fake.notified.length, 1);
        assert.equal(fake.notified[0][0], 'ERPLibre Home');
        assert.equal(fake.notified[0][1], 'Commit bbbbbbbbbb changes '
            + 'session-modes in metadata.json, which only a new login '
            + 'loads: log out and back in to use it.');
        assert.match(logs.at(-1), /bbbbbbbbbb changes session-modes of metadata\.json, not reloaded/);
        // The main UUID's next login reads the checkout: its schemas
        // are compiled there.
        assert.ok(argvs().some(a => a.includes(`--targetdir=${src}/schemas`)));
        assert.equal(await ctl.check(), 'none');
        assert.equal(fake.notified.length, 1);
        commit(src, SHA_C);
        assert.equal(await ctl.check(), 'relogin');
        assert.equal(fake.notified.length, 2);
    });

test('a running copy is made ready for the next login', async () => {
    const src = checkout();
    fake.programs = ['msgfmt'];
    answerPrograms();
    const self = `${PREFIX}200@technolibre.ca`;
    const selfDir = path.join(fake.root, 'extensions', self);
    fs.mkdirSync(selfDir, {recursive: true});
    write(`${selfDir}/${HEAD_RECORD}`, `${SHA_A}\n`);
    fs.symlinkSync(`${src}/extension.js`, `${selfDir}/extension.js`);
    const {ctl} = controller(src, {selfUuid: self, selfDir});
    write(`${src}/metadata.json`, JSON.stringify({...META,
        'shell-version': ['49']}));
    write(`${src}/ui/new.js`, '');
    commit(src, SHA_B);
    assert.equal(await ctl.check(), 'relogin');
    const meta = JSON.parse(fs.readFileSync(`${selfDir}/metadata.json`, 'utf8'));
    assert.equal(meta.uuid, self);
    assert.deepEqual(meta['shell-version'], ['49']);
    assert.equal(fs.readFileSync(`${selfDir}/${HEAD_RECORD}`, 'utf8'),
        `${SHA_B}\n`);
    assert.equal(fs.readlinkSync(`${selfDir}/ui`), `${src}/ui`);
    assert.ok(fs.existsSync(`${selfDir}/schemas/gschemas.compiled`));
    assert.ok(fs.existsSync(
        `${selfDir}/locale/fr/LC_MESSAGES/invented-domain.mo`));
});

test('a copy starts from the commit it was built from', async () => {
    const src = checkout();
    answerPrograms();
    const self = `${PREFIX}300@technolibre.ca`;
    const selfDir = path.join(fake.root, 'extensions', self);
    write(`${selfDir}/${HEAD_RECORD}`, `${SHA_A}\n`);
    commit(src, SHA_B);
    // Built from A while HEAD is B: B is loaded.
    let {ctl} = controller(src, {selfUuid: self, selfDir});
    assert.equal(await ctl.check(), 'reloaded');
    ctl.stop();
    // Built from B: nothing to do, no reload loop.
    const self2 = `${PREFIX}400@technolibre.ca`;
    const dir2 = path.join(fake.root, 'extensions', self2);
    write(`${dir2}/${HEAD_RECORD}`, `${SHA_B}\n`);
    ({ctl} = controller(src, {selfUuid: self2, selfDir: dir2}));
    assert.equal(await ctl.check(), 'none');
});

test('the loaded commit is the extension repository\'s, never a parent\'s',
    () => {
        const src = checkout();
        answerPrograms();
        let {ctl} = controller(src);
        assert.equal(ctl.loadedSha, SHA_A);
        ctl.stop();
        // A source folder without .git, inside another repository: its
        // HEAD is not the extension's commit.
        const inner = `${src}/ext`;
        write(`${inner}/metadata.json`, `${JSON.stringify(META)}\n`);
        ({ctl} = controller(inner, {selfDir: inner}));
        assert.equal(ctl.loadedSha, null);
        ctl.stop();
    });

test('turned on, the switch loads the commits made from then on',
    async () => {
        const src = checkout();
        answerPrograms();
        const {ctl, settings} = controller(src, {on: false});
        assert.equal(await ctl.check(), 'off');
        assert.deepEqual(fake.monitors, []);
        commit(src, SHA_B);
        settings.set_boolean(AUTO_RELOAD_KEY, true);
        assert.equal(await ctl.check(), 'none');
        assert.ok(fake.monitors.length > 0);
        commit(src, SHA_C);
        assert.equal(await ctl.check(), 'reloaded');
    });

test('the watch follows the switch and debounces the changes', () => {
    const src = checkout();
    const {ctl, settings} = controller(src);
    assert.deepEqual(ctl.watchedDirs, [`${src}/.git`,
        `${src}/.git/refs/heads`]);
    const debounce = () => fake.timeouts.filter(t => t.ms === DEBOUNCE_MS
        && !t.removed);
    // resume() checks once.
    assert.equal(debounce().length, 1);
    fake.monitors[0].emit();
    fake.monitors[1].emit();
    assert.equal(debounce().length, 1);
    assert.deepEqual(fake.staleRemovals, []);
    settings.set_boolean(AUTO_RELOAD_KEY, false);
    assert.ok(fake.monitors.every(m => m.cancelled));
    assert.deepEqual(ctl.watchedDirs, []);
});

test('paused, nothing is watched nor loaded; stopped, nothing more',
    async () => {
        const src = checkout();
        answerPrograms();
        const {ctl, mgr} = controller(src);
        ctl.pause();
        assert.ok(fake.monitors.every(m => m.cancelled));
        assert.ok(fake.timeouts.every(t => t.removed));
        commit(src, SHA_B);
        assert.equal(await ctl.check(), 'off');
        ctl.resume();
        assert.equal(fake.monitors.filter(m => !m.cancelled).length, 2);
        ctl.stop();
        assert.ok(fake.monitors.every(m => m.cancelled));
        assert.equal(await ctl.check(), 'off');
        assert.deepEqual(mgr.calls, []);
    });

test('stopped during a check, the reload is dropped', async () => {
    const src = checkout();
    fake.programs = ['gjs'];
    answerPrograms(argv => (argv[5] === 'gjs' ? {hang: true} : null));
    const {ctl, mgr, extensionsDir} = controller(src);
    commit(src, SHA_B);
    const pending = ctl.check();
    await settle();
    ctl.stop();
    assert.equal(await pending, 'aborted');
    assert.deepEqual(mgr.calls, []);
    assert.deepEqual(fs.readdirSync(extensionsDir), []);
});

test('the switch turned off during a check loads nothing', async () => {
    const src = checkout();
    fake.programs = ['gjs'];
    answerPrograms(argv => (argv[5] === 'gjs' ? {hang: true} : null));
    const {ctl, settings, mgr, extensionsDir} = controller(src);
    commit(src, SHA_B);
    const pending = ctl.check();
    await settle();
    settings.set_boolean(AUTO_RELOAD_KEY, false);
    assert.equal(await pending, 'aborted');
    assert.ok(fake.spawned[0].killed);
    assert.deepEqual(mgr.calls, []);
    assert.deepEqual(fs.readdirSync(extensionsDir), []);
    assert.ok(!ctl.state.handled.has(SHA_B));
});

test('stopped while the copy is built, the commit is not refused',
    async () => {
        const src = checkout();
        answerPrograms(argv => (argv.some(a => a.startsWith('--targetdir='))
            ? {hang: true} : null));
        const {ctl, logs, mgr, extensionsDir} = controller(src);
        commit(src, SHA_B);
        const pending = ctl.check();
        await settle();
        ctl.stop();
        assert.equal(await pending, 'aborted');
        assert.deepEqual(mgr.calls, []);
        assert.deepEqual(fs.readdirSync(extensionsDir), []);
        assert.ok(!ctl.state.handled.has(SHA_B));
        assert.ok(!logs.some(l => /not loaded/.test(l)), logs.join('\n'));
    });

test('with setsid, a step runs in its own group, killed as a whole',
    async () => {
        const src = checkout();
        fake.programs = ['gjs', 'setsid', 'kill'];
        answerPrograms(argv => (argv[7] === 'gjs' ? {hang: true} : null));
        const {ctl} = controller(src);
        commit(src, SHA_B);
        const pending = ctl.check();
        await settle();
        assert.deepEqual(argvs()[0].slice(0, 3), ['setsid', '-w', 'env']);
        fake.timeouts.find(t => t.ms === STEP_TIMEOUT_MS.syntax).fn();
        assert.equal(await pending, 'refused');
        assert.ok(fake.spawned[0].killed);
        assert.deepEqual(argvs()[1], ['kill', '-KILL', '--', '-4242']);
    });

test('without a git repository nothing is watched, once said', () => {
    const src = path.join(fake.root, 'plain');
    fs.mkdirSync(src);
    const {ctl, logs} = controller(src);
    ctl.pause();
    ctl.resume();
    assert.deepEqual(fake.monitors, []);
    assert.deepEqual(logs, [`auto-reload: no git repository holds ${src}, nothing watched`]);
});

// ------------------------------------------------------------- extension

test('the extension watches from enable while unlocked, until disable',
    async () => {
        const src = checkout();
        const extDir = `${fake.env.HOME}/.local/share/gnome-shell/extensions`;
        fs.mkdirSync(extDir, {recursive: true});
        fs.symlinkSync(src, `${extDir}/${MAIN}`);
        fake.settings = makeSettings({'enable-claude-state-watch': false,
            [AUTO_RELOAD_KEY]: true});
        const ext = new ERPLibreHomeExtension({uuid: MAIN, path: src});
        ext.enable();
        await settle();
        const live = () => fake.monitors.filter(m => !m.cancelled
            && m.dir.startsWith(src)).map(m => m.dir);
        assert.deepEqual(live(), [`${src}/.git`, `${src}/.git/refs/heads`]);
        fake.sessionMode.setMode('unlock-dialog');
        assert.deepEqual(live(), []);
        fake.sessionMode.setMode('user');
        assert.equal(live().length, 2);
        ext.disable();
        assert.deepEqual(live(), []);
    });

test('the extension watches nothing while the switch is off', async () => {
    const src = checkout();
    const extDir = `${fake.env.HOME}/.local/share/gnome-shell/extensions`;
    fs.mkdirSync(extDir, {recursive: true});
    fs.symlinkSync(src, `${extDir}/${MAIN}`);
    fake.settings = makeSettings({'enable-claude-state-watch': false});
    assert.equal(fake.settings.get_boolean(AUTO_RELOAD_KEY), false);
    assert.equal(fake.settings.get_boolean(AUTO_RELOAD_TESTS_KEY), false);
    assert.equal(fake.settings.get_boolean(AUTO_RELOAD_CLEAN_KEY), true);
    const ext = new ERPLibreHomeExtension({uuid: MAIN, path: src});
    ext.enable();
    await settle();
    assert.deepEqual(fake.monitors.filter(m => m.dir.includes('.git')), []);
    ext.disable();
});

// --------------------------------------------------------------- catalogs

function catalog(rel) {
    const text = fs.readFileSync(new URL(`../../${rel}`, import.meta.url),
        'utf8');
    const out = new Map();
    const str = s => [...s.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
        .map(m => JSON.parse(`"${m[1]}"`)).join('');
    const re = /^msgid ((?:"(?:[^"\\]|\\.)*"\s*\n?)+)msgstr ((?:"(?:[^"\\]|\\.)*"\s*\n?)+)/gm;
    for (const m of text.matchAll(re)) out.set(str(m[1]), str(m[2]));
    return out;
}

/** The `_('…')` strings of `src`, adjacent literals joined by `+`. */
function msgids(src) {
    const re = /\b_\(\s*((?:'(?:[^'\\]|\\.)*'\s*\+?\s*)+)\)/g;
    return [...src.matchAll(re)].map(m => [...m[1].matchAll(
        /'((?:[^'\\]|\\.)*)'/g)].map(x => x[1].replace(/\\'/g, '\''))
        .join(''));
}

test('the strings of the section and the notice are translated', () => {
    const prefs = fs.readFileSync(new URL('../../prefs.js', import.meta.url),
        'utf8');
    const start = prefs.indexOf('    _buildAutoReloadGroup(');
    assert.ok(start > 0);
    const end = prefs.indexOf('\n    _', start + 10);
    const shell = fs.readFileSync(new URL('../../lib/auto-reload-shell.js',
        import.meta.url), 'utf8');
    const ids = [...msgids(prefs.slice(start, end)), ...msgids(shell)];
    assert.equal(ids.length, 9);
    const fr = catalog('po/fr.po');
    const en = catalog('po/en.po');
    const pot = catalog('po/erplibre-home.pot');
    for (const id of ids) {
        assert.ok(fr.get(id) && fr.get(id) !== id, `fr: ${id}`);
        assert.equal(en.get(id), id, `en: ${id}`);
        assert.ok(pot.has(id), `pot: ${id}`);
        for (const p of id.match(/\{\w+\}/g) ?? [])
            assert.ok(fr.get(id).includes(p), `fr ${p}: ${id}`);
    }
});

// ---------------------------------------------------- tools/check-syntax.js

const GJS = (await import('node:child_process'))
    .spawnSync('gjs', ['--version']).status === 0;
const CHECKER = new URL('../../tools/check-syntax.js', import.meta.url)
    .pathname;
const ROOT = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');

/** The repository's files the preflight checks, absolute. */
function checkedFiles(dir = ROOT, rel = '') {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap(e => {
        const child = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory())
            return (rel || isCheckedJs(`${e.name}/x.js`))
                ? checkedFiles(`${dir}/${e.name}`, child) : [];
        return isCheckedJs(child) ? [`${ROOT}/${child}`] : [];
    });
}

test('the checker passes the repository and names a broken module',
    {skip: GJS ? false : 'gjs is not installed'}, async () => {
        const {spawnSync} = await import('node:child_process');
        const run = files => spawnSync('gjs', ['-m', CHECKER, ...files],
            {encoding: 'utf8', env: {...process.env, DISPLAY: '',
                WAYLAND_DISPLAY: ''}});
        const files = checkedFiles();
        assert.ok(files.includes(`${ROOT}/extension.js`));
        assert.ok(files.includes(`${ROOT}/lib/auto-reload.js`));
        assert.ok(!files.some(f => f.includes('/tools/')));
        let r = run(files);
        assert.equal(r.status, 0, r.stderr);

        const dir = path.join(fake.root, 'mods');
        write(`${dir}/broken.js`, 'export const x = ;\n');
        write(`${dir}/ok.js`, 'export const y = 1;\n');
        write(`${dir}/link.js`, 'import {missing} from \'./ok.js\';\n');
        write(`${dir}/uses.js`, 'import {x} from \'./broken.js\';\n');
        write(`${dir}/shell.js`,
            'import * as M from \'resource:///org/example/none.js\';\n');
        // uses.js fails on broken.js's error, reported once, there.
        r = run(['uses', 'broken', 'ok', 'link', 'shell']
            .map(n => `${dir}/${n}.js`));
        assert.equal(r.status, 1);
        const lines = r.stderr.trim().split('\n');
        assert.equal(lines.length, 2, r.stderr);
        assert.ok(lines[0].startsWith(`${dir}/broken.js:1: `), lines[0]);
        assert.ok(lines[1].startsWith(`${dir}/link.js:`), lines[1]);
        assert.match(lines[1], /missing/);
    });

test('the contract names the keys and the checker', () => {
    const contract = fs.readFileSync(new URL('../../CONTRACT.md',
        import.meta.url), 'utf8');
    for (const name of [AUTO_RELOAD_KEY, AUTO_RELOAD_TESTS_KEY,
        AUTO_RELOAD_CLEAN_KEY, 'tools/check-syntax.js'])
        assert.ok(contract.includes(`\`${name}\``), name);
    assert.ok(fs.statSync(CHECKER).isFile());
});
