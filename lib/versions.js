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

/** One line of the submenu: the name, two spaces, the value. */
export function formatRow({name, value}) {
    return `${name}  ${value}`;
}

/**
 * The rows of the submenu, `[{name, value}]`, from what was read:
 *
 * - `deck`: {version, sha} of the Stream Deck program as its clone holds
 *   it on disk, which a running deck started earlier may predate: its
 *   version from parseDeckVersion, its commit the deck clone's HEAD;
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
    const rows = [
        {name: _('Stream Deck program'),
            value: formatVersion(deck.version, deck.sha)},
    ];
    if (_trimmed(python) !== null)
        rows.push({name: _('Stream Deck Python'),
            value: formatVersion(python)});
    rows.push({name: _('ERPLibre Home extension'),
        value: formatVersion(extension.version, extension.sha)});
    const loaded = shortCommit(extension.sha);
    const checkout = shortCommit(extension.checkoutSha);
    if (loaded !== null && checkout !== null &&
        _trimmed(extension.sha) !== _trimmed(extension.checkoutSha)) {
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
