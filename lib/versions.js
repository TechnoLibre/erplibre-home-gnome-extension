/**
 * The Versions submenu of the device indicator: the pure part.
 *
 * Parses the version each component states in its own files, formats a
 * version with its commit as `vX.Y.HASH` and builds the rows the submenu
 * shows, one `Name  value` line each. indicators/device.js reads the
 * files and the commits, without blocking the shell, and passes their
 * texts here.
 *
 * Pure: no gi:// import, so node --test loads this module as it is.
 */

import {_} from './i18n.js';

/** Length of the abbreviated commit, as `git rev-parse --short=7`. */
export const SHORT_SHA_LEN = 7;

/** The value of a version that cannot be read. */
export const UNKNOWN = '?';

// Paths relative to the ERPLibre checkout root.
export const DECK_INIT_REL =
    'script/stream_deck/deck/erplibre_streamdeck/__init__.py';
export const DECK_REPO_REL = 'script/stream_deck/deck';
export const EXTENSION_REPO_REL = 'script/gnome-extension/erplibre_home';
export const ERPLIBRE_VERSION_REL = '.erplibre-semver-version';
export const ODOO_VERSION_REL = '.odoo-version';

/**
 * The running deck program's record, relative to the user's state
 * directory ($XDG_STATE_HOME): written by the deck at each start and
 * reload, removed at its stop (the deck's CONTRACT.md, Files).
 */
export const DECK_RUNNING_REL = 'erplibre-home/deck_running.json';

/**
 * The deck program's package, named in the command line of every deck
 * process: `python <deck directory>/erplibre_streamdeck`, a hot reload's
 * exec included.
 */
export const DECK_PROGRAM_MARK = 'erplibre_streamdeck';

const SHA_RE = /^[0-9a-f]{7,64}$/;

function _trimmed(text) {
    const t = typeof text === 'string' ? text.trim() : '';
    return t === '' ? null : t;
}

/**
 * The `CONTRACT_VERSION = "X.Y"` of the deck package's __init__.py text,
 * or null when the text holds no such line at the start of a line.
 */
export function parseDeckVersion(text) {
    const m = /^CONTRACT_VERSION\s*=\s*["']([^"'\s]+)["']/m
        .exec(String(text ?? ''));
    return m ? m[1] : null;
}

/**
 * The deck's running record, `{"format": 1, "contract", "commit", "pid",
 * "started_at"}`, as {version, sha, pid}, or null for a text that does not
 * parse, of another format or without a positive integer pid. `version`
 * and `sha` are null when the record has none of the expected form; a
 * reader checks that `pid` runs before trusting the rest.
 */
export function parseDeckRunning(text) {
    let data;
    try {
        data = JSON.parse(String(text ?? ''));
    } catch (_e) {
        return null;
    }
    if (data === null || typeof data !== 'object' || data.format !== 1)
        return null;
    const pid = data.pid;
    if (!Number.isInteger(pid) || pid <= 0)
        return null;
    const version = typeof data.contract === 'string'
        ? _trimmed(data.contract) : null;
    const sha = typeof data.commit === 'string' && SHA_RE.test(data.commit)
        ? data.commit : null;
    return {version, sha, pid};
}

/**
 * Whether a /proc/<pid>/cmdline text, its arguments NUL-separated, is
 * a deck program's: one argument holds DECK_PROGRAM_MARK. False for
 * null (no such process).
 */
export function runsDeckProgram(cmdline) {
    if (typeof cmdline !== 'string')
        return false;
    return cmdline.split('\0').some(arg => arg.includes(DECK_PROGRAM_MARK));
}

/**
 * The deck program's name in the deck lock, whose text is `PID program
 * start` (the deck's deck_lock.py): its entry point erplibre_streamdeck
 * holds the lock as `tiler`, the controller as `controller`.
 */
export const DECK_LOCK_PROGRAM = 'tiler';

/**
 * The running deck as its lock tells it, for a deck program that writes
 * no running record (one before contract 1.11): {version: null, sha:
 * null, pid, recorded: false} when `holder` (parseLockHolder() of the
 * lock) names DECK_LOCK_PROGRAM and a numeric pid, and `cmdline`, that
 * pid's /proc/<pid>/cmdline, runs the deck program (runsDeckProgram());
 * null otherwise. The pid is a number, as in parseDeckRunning().
 */
export function deckRunningFromLock(holder, cmdline) {
    if (!holder || holder.program !== DECK_LOCK_PROGRAM ||
        !/^[1-9][0-9]*$/.test(String(holder.pid ?? '')))
        return null;
    if (!runsDeckProgram(cmdline))
        return null;
    return {version: null, sha: null, pid: Number(holder.pid),
        recorded: false};
}

/** The `**Contract version: X.Y**` of a CONTRACT.md text, or null. */
export function parseContractVersion(text) {
    const m = /\*\*Contract version:\s*([^*\s]+)\s*\*\*/
        .exec(String(text ?? ''));
    return m ? m[1] : null;
}

/**
 * The first line of a version file (`.erplibre-semver-version`,
 * `.odoo-version`), trimmed, or null for a missing or empty file.
 */
export function parseVersionFile(text) {
    return _trimmed(String(text ?? '').split('\n')[0]);
}

/** The X.Y.Z of `python --version` output (`Python 3.12.3`), or null. */
export function parsePythonVersion(text) {
    const m = /^Python\s+(\S+)/m.exec(String(text ?? ''));
    return m ? m[1] : null;
}

/**
 * argv that prints, for the directory `dir`, its path inside its git
 * repository, then the commit of HEAD: parseRepoHead reads it. Run with
 * `git -C`, a directory that is not a repository's top would otherwise
 * give the HEAD of the repository holding it, the ERPLibre checkout's
 * for a missing deck clone.
 */
export function repoHeadArgv(dir) {
    return ['git', '-C', dir, 'rev-parse', '--show-prefix', 'HEAD'];
}

/**
 * The commit of the output of repoHeadArgv, or null when that output is
 * missing (no repository, git absent) or names a directory below the
 * top of its repository.
 */
export function parseRepoHead(out) {
    if (typeof out !== 'string') return null;
    const [prefix, sha] = out.split('\n');
    if (prefix !== '') return null;
    const s = _trimmed(sha);
    return s !== null && SHA_RE.test(s) ? s : null;
}

/**
 * The first SHORT_SHA_LEN characters of the commit `sha` (the output of
 * `git rev-parse HEAD`, surrounding blanks allowed), or null when `sha`
 * is not a hexadecimal commit.
 */
export function shortCommit(sha) {
    const s = _trimmed(sha);
    return s !== null && SHA_RE.test(s) ? s.slice(0, SHORT_SHA_LEN) : null;
}

/**
 * `vX.Y.HASH` for `version` and the commit `sha`, `vX.Y` when the commit
 * is unknown, UNKNOWN when the version is. A version that already starts
 * with `v` keeps a single one.
 */
export function formatVersion(version, sha = null) {
    const v = _trimmed(version);
    if (v === null) return UNKNOWN;
    const base = v.startsWith('v') ? v : `v${v}`;
    const short = shortCommit(sha);
    return short === null ? base : `${base}.${short}`;
}

// True when the commits `loaded` and `onDisk` are both known and differ.
function _differs(loaded, onDisk) {
    return shortCommit(loaded) !== null && shortCommit(onDisk) !== null &&
        _trimmed(loaded) !== _trimmed(onDisk);
}

/** One line of the submenu: the name, two spaces, the value. */
export function formatRow({name, value}) {
    return `${name}  ${value}`;
}

/**
 * The rows of the submenu, `[{name, value}]`, from what was read:
 *
 * - `deck`: {running, version, sha}. `running` is {version, sha} of the
 *   Stream Deck program that runs, from its record (parseDeckRunning),
 *   or null when none runs; `version` and `sha` are the deck clone's on
 *   disk, its version from parseDeckVersion, its commit its HEAD. A deck
 *   that runs shows its own version, and a clone whose HEAD differs from
 *   the running commit adds a row that says it is not loaded; an unknown
 *   commit on either side adds none. Without a running deck, the deck
 *   row says so and the clone row gives the clone's version. A deck
 *   known only from its lock (deckRunningFromLock(), `recorded: false`)
 *   runs without saying its version: the deck row says so, and the clone
 *   row gives the clone's version, nothing being comparable;
 * - `python`: the version of the Stream Deck venv's python, or null:
 *   no row without it;
 * - `extension`: {version, sha, checkoutVersion, checkoutSha}, the
 *   running code's version and the commit it was loaded from, then the
 *   version and HEAD of its checkout now. A checkout whose HEAD differs
 *   from the loaded commit adds a row that says it is not loaded; an
 *   unknown commit on either side adds none, nothing being comparable;
 * - `erplibre`: {version, sha} of the ERPLibre checkout;
 * - `odoo`: the Odoo version, or null: no row without it, since an
 *   ERPLibre Home checkout without Odoo has no `.odoo-version`;
 * - `shell`: GNOME Shell's version.
 */
export function versionRows({deck = {}, python = null, extension = {},
    erplibre = {}, odoo = null, shell = null} = {}) {
    const rows = [];
    const running = deck.running ?? null;
    if (running === null || running.recorded === false) {
        rows.push({name: _('Stream Deck program'),
            value: running === null
                ? _('not running') : _('running, version not recorded')});
        rows.push({name: _('Stream Deck clone'),
            value: formatVersion(deck.version, deck.sha)});
    } else {
        rows.push({name: _('Stream Deck program'),
            value: formatVersion(running.version, running.sha)});
        if (_differs(running.sha, deck.sha)) {
            rows.push({name: _('Stream Deck clone'),
                value: `${formatVersion(deck.version,
                    deck.sha)} — ${_('not loaded: reload the deck')}`});
        }
    }
    if (_trimmed(python) !== null)
        rows.push({name: _('Stream Deck Python'),
            value: formatVersion(python)});
    rows.push({name: _('ERPLibre Home extension'),
        value: formatVersion(extension.version, extension.sha)});
    if (_differs(extension.sha, extension.checkoutSha)) {
        rows.push({name: _('Extension checkout'),
            value: `${formatVersion(extension.checkoutVersion,
                extension.checkoutSha)} — ${_('not loaded: hot reload or log out')}`});
    }
    rows.push({name: 'ERPLibre',
        value: formatVersion(erplibre.version, erplibre.sha)});
    if (_trimmed(odoo) !== null)
        rows.push({name: 'Odoo', value: formatVersion(odoo)});
    rows.push({name: 'GNOME Shell', value: formatVersion(shell)});
    return rows;
}

/** The text « Copy all » puts on the clipboard: one row per line. */
export function versionsText(rows) {
    return rows.map(formatRow).join('\n');
}
