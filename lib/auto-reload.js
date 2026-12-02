/**
 * Automatic hot reload on a new commit: the pure part.
 *
 * The extension's checkout is a git repository; a new commit moves its
 * HEAD, or the branch HEAD names. This module reads that HEAD from the
 * files of the repository (HEAD, the loose ref, packed-refs, the
 * `gitdir:` and `commondir` files of a worktree), tells which
 * directories to watch, compares the running metadata.json with the
 * checkout's to find what only a new login loads, decides what a new
 * HEAD asks for, builds the preflight commands and picks the temporary
 * copies to remove. lib/auto-reload-shell.js runs it in GNOME Shell.
 *
 * Pure: files are read through an injected `read(path)` that returns the
 * text, or null when the path cannot be read, so node --test loads this
 * module without any gi:// import.
 */

import {normalizePath, resolveLinks} from './project-root.js';

/** The switch of the feature, off by default. */
export const AUTO_RELOAD_KEY = 'auto-reload-on-commit';
/** Whether the preflight also runs the node unit tests, off by default. */
export const AUTO_RELOAD_TESTS_KEY = 'auto-reload-run-tests';
/** Whether a successful reload removes the older copies, on by default. */
export const AUTO_RELOAD_CLEAN_KEY = 'auto-reload-clean';

/** The keys of this feature; all stay out of the git sync. */
export const AUTO_RELOAD_KEYS = [AUTO_RELOAD_KEY, AUTO_RELOAD_TESTS_KEY,
    AUTO_RELOAD_CLEAN_KEY];

/**
 * The file of a reload copy that holds the commit its metadata.json,
 * schemas and translations were built from. The main UUID has none.
 */
export const HEAD_RECORD = 'reload-head';

/** Quiet time after the last change under .git before HEAD is read. */
export const DEBOUNCE_MS = 2000;

/**
 * The metadata.json keys GNOME Shell reads once, when it scans the
 * extensions at login: a change to one of them is loaded by a new login,
 * never by a reload.
 */
export const RELOGIN_KEYS = ['uuid', 'shell-version', 'session-modes',
    'settings-schema'];

/** Time limits of the preflight steps and of the builds, in ms. */
export const STEP_TIMEOUT_MS = {
    syntax: 60000,
    schemas: 30000,
    tests: 180000,
    compile: 30000,
};

/**
 * The root files GNOME Shell and the preferences load, and the folders
 * of the modules they import.
 */
const CHECKED_ROOT = ['extension.js', 'prefs.js'];
const CHECKED_DIRS = ['lib', 'indicators', 'ui'];

const SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

function _text(read, path) {
    try {
        const t = read(path);
        return typeof t === 'string' ? t : null;
    } catch (_e) {
        return null;
    }
}

function _join(dir, rel) {
    return rel.startsWith('/') ? normalizePath(rel)
        : normalizePath(`${dir}/${rel}`);
}

/**
 * The git directories of the repository holding `startDir`, searched
 * from it up to `/`: {workTree, gitDir, commonDir}. `gitDir` holds HEAD;
 * `commonDir` holds the branches and packed-refs, and differs from
 * `gitDir` in a linked worktree, whose `.git` file names its gitdir and
 * whose `commondir` file names the main repository's, relative to it.
 * null when no repository holds `startDir`.
 */
export function findGitDirs(startDir, read) {
    let dir = normalizePath(startDir);
    for (;;) {
        let gitDir = null;
        if (_text(read, `${dir}/.git/HEAD`) !== null) {
            gitDir = `${dir === '/' ? '' : dir}/.git`;
        } else {
            const m = /^gitdir:\s*(.+?)\s*$/m.exec(
                _text(read, `${dir}/.git`) ?? '');
            if (m) gitDir = _join(dir, m[1]);
        }
        if (gitDir !== null) {
            const common = _text(read, `${gitDir}/commondir`)?.trim();
            return {workTree: dir, gitDir,
                commonDir: common ? _join(gitDir, common) : gitDir};
        }
        if (dir === '/') return null;
        dir = dir.replace(/\/[^/]*$/, '') || '/';
    }
}

/** packed-refs text as a Map of ref name to commit; peeled lines skipped. */
export function parsePackedRefs(text) {
    const refs = new Map();
    for (const line of String(text ?? '').split('\n')) {
        const m = /^([0-9a-f]{40,64}) (\S+)$/.exec(line.trim());
        if (m) refs.set(m[2], m[1]);
    }
    return refs;
}

/**
 * The commit HEAD names in `dirs` (findGitDirs): {sha, ref}, `ref` the
 * branch (`refs/heads/x`) or null for a detached HEAD. A branch is read
 * from its loose file under `commonDir`, else from packed-refs. `sha`
 * is null for a branch without a commit or an unreadable HEAD.
 */
export function readHead(dirs, read) {
    if (!dirs) return {sha: null, ref: null};
    const head = _text(read, `${dirs.gitDir}/HEAD`)?.trim() ?? '';
    const m = /^ref:\s*(\S+)$/.exec(head);
    if (!m) return {sha: SHA_RE.test(head) ? head : null, ref: null};
    const ref = m[1];
    let sha = _text(read, `${dirs.commonDir}/${ref}`)?.trim() ?? null;
    if (!sha || !SHA_RE.test(sha))
        sha = parsePackedRefs(_text(read, `${dirs.commonDir}/packed-refs`))
            .get(ref) ?? null;
    return {sha, ref};
}

/**
 * `path` with the links of every one of its components followed, from
 * the left: a directory reached through a linked parent is named by its
 * real path. `readLink` is that of resolveLinks.
 */
export function realPath(path, readLink) {
    let out = '/';
    for (const part of normalizePath(path).split('/').filter(Boolean))
        out = resolveLinks(out === '/' ? `/${part}` : `${out}/${part}`,
            readLink);
    return out;
}

function _parent(path) {
    return path.replace(/\/[^/]*$/, '') || '/';
}

/**
 * The directories whose changes may move HEAD, each by its real path
 * (realPath): the one holding HEAD, the one holding packed-refs and the
 * one holding the branch's loose file. Git writes each of these files
 * to a `.lock` it renames over the file, in the directory that really
 * holds it, which a monitor of that directory reports; a checkout whose
 * `.git` links its refs and packed-refs elsewhere is watched there.
 */
export function headWatchDirs(dirs, ref, readLink = null) {
    if (!dirs) return [];
    const real = p => realPath(p, readLink);
    const out = [real(dirs.gitDir), real(dirs.commonDir),
        _parent(real(`${dirs.commonDir}/packed-refs`))];
    if (ref) out.push(_parent(real(`${dirs.commonDir}/${ref}`)));
    return [...new Set(out)];
}

/**
 * The RELOGIN_KEYS whose value differs between the metadata of the
 * running copy and the checkout's. A reload copy's own UUID (it starts
 * with `reloadPrefix`) counts as `mainUuid`, the one it was copied from.
 */
export function reloginReasons(running, source, {mainUuid, reloadPrefix}) {
    const run = {...(running ?? {})};
    if (typeof run.uuid === 'string' && run.uuid.startsWith(reloadPrefix))
        run.uuid = mainUuid;
    const src = source ?? {};
    return RELOGIN_KEYS.filter(k =>
        JSON.stringify(run[k] ?? null) !== JSON.stringify(src[k] ?? null));
}

/**
 * What a HEAD read asks for: 'none' when it is unknown, the one the
 * running code was built from (`baseline`) or one already handled
 * (refused, or announced for a new login), 'relogin' when `reasons`
 * (reloginReasons) is not empty, 'reload' otherwise.
 */
export function autoReloadPlan({sha, baseline, handled, reasons}) {
    if (!sha || sha === baseline || handled?.has?.(sha)) return 'none';
    return reasons?.length ? 'relogin' : 'reload';
}

/**
 * Whether the preflight checks the syntax of `rel`, a path relative to
 * the extension's root: extension.js, prefs.js, or a .js file under
 * lib/, indicators/ or ui/. Any other file is left out, tools/ and the
 * root's other scripts among them: the gjs checker imports each file it
 * checks, and a program runs as soon as it is imported.
 */
export function isCheckedJs(rel) {
    if (!rel.endsWith('.js')) return false;
    const parts = rel.split('/');
    return parts.length === 1 ? CHECKED_ROOT.includes(rel)
        : CHECKED_DIRS.includes(parts[0]);
}

/**
 * The preflight of the checkout `srcDir`: {steps, skipped}. Each step is
 * {id, argv, timeoutMs}, run in order, the first failure stopping the
 * reload; `skipped` lists the ids left out for a missing program.
 *
 * - `syntax`: every file of `files` (absolute paths) loaded by
 *   `checker` (tools/check-syntax.js) under `gjs -m`, with no display
 *   variable, else `node --check` on each; skipped without both;
 * - `schemas`: `glib-compile-schemas --strict --dry-run` on schemas/;
 * - `tests`, with `runTests`: the node unit tests, from `srcDir`;
 *   skipped without node.
 *
 * `has(name)` tells whether a program is installed.
 */
export function preflightSteps({srcDir, files, checker, has, runTests}) {
    const steps = [];
    const skipped = [];
    if (has('gjs') && checker) {
        steps.push({id: 'syntax', timeoutMs: STEP_TIMEOUT_MS.syntax,
            argv: ['env', '-u', 'DISPLAY', '-u', 'WAYLAND_DISPLAY', 'gjs',
                '-m', checker, ...files]});
    } else if (has('node')) {
        steps.push({id: 'syntax', timeoutMs: STEP_TIMEOUT_MS.syntax,
            argv: ['sh', '-c', 'for f do node --check "$f" || exit 1; done',
                'sh', ...files]});
    } else {
        skipped.push('syntax');
    }
    if (has('glib-compile-schemas')) {
        steps.push({id: 'schemas', timeoutMs: STEP_TIMEOUT_MS.schemas,
            argv: ['glib-compile-schemas', '--strict', '--dry-run',
                `${srcDir}/schemas`]});
    } else {
        skipped.push('schemas');
    }
    if (runTests) {
        if (has('node')) {
            steps.push({id: 'tests', timeoutMs: STEP_TIMEOUT_MS.tests,
                argv: ['sh', '-c',
                    'cd "$1" && exec node --test test/unit/*.test.js',
                    'sh', srcDir]});
        } else {
            skipped.push('tests');
        }
    }
    return {steps, skipped};
}

/**
 * The journal text of a failed step: its id and exit code, or its time
 * limit, then the last non-empty lines of its error output (else of its
 * standard output), at most `maxLines` of them.
 */
export function stepFailure(step, result, maxLines = 6) {
    const head = result.timedOut
        ? `${step.id} timed out after ${Math.round(step.timeoutMs / 1000)} s`
        : `${step.id} failed (exit ${result.exit ?? '?'})`;
    const out = String(result.stderr || result.stdout || '').trim();
    if (!out) return head;
    const lines = out.split('\n').filter(l => l.trim() !== '')
        .slice(-maxLines);
    return `${head}: ${lines.join(' | ')}`;
}

/**
 * The temporary copies to remove from `names` (the extensions folder's
 * entries): those carrying `reloadPrefix`, but the ones of `keep`.
 * `mainUuid` is never one of them.
 */
export function staleReloadUuids(names, {reloadPrefix, mainUuid, keep = []}) {
    return names.filter(n => n.startsWith(reloadPrefix) && n !== mainUuid
        && !keep.includes(n));
}

/**
 * A new reload UUID at `ms` (Unix time in ms): `reloadPrefix` and the
 * seconds, then `@` and the host part of `mainUuid`; a second UUID
 * within the same second gets the next number.
 */
export function newReloadUuid({reloadPrefix, mainUuid, ms, taken = []}) {
    const host = mainUuid.split('@')[1];
    let ts = Math.floor(ms / 1000);
    let uuid = `${reloadPrefix}${ts}@${host}`;
    while (taken.includes(uuid)) uuid = `${reloadPrefix}${++ts}@${host}`;
    return uuid;
}

/**
 * The catalogs to compile from the names of po/ (`poNames`):
 * {lang, po, mo}, `po` relative to po/, `mo` relative to the copy's
 * root, named after the gettext `domain`. The template is left out.
 */
export function localeTargets(poNames, domain) {
    return poNames.filter(n => n.endsWith('.po')).sort().map(n => {
        const lang = n.slice(0, -3);
        return {lang, po: n,
            mo: `locale/${lang}/LC_MESSAGES/${domain}.mo`};
    });
}

/**
 * metadata.json `text` naming `uuid`: only the value of its "uuid" key
 * changes, the rest of the text is kept as written.
 */
export function withUuid(text, uuid) {
    return text.replace(/"uuid"\s*:\s*"[^"]+"/, `"uuid": "${uuid}"`);
}

/** The first 10 characters of a commit, as git shows it. */
export function shortSha(sha) {
    return String(sha ?? '').slice(0, 10);
}
