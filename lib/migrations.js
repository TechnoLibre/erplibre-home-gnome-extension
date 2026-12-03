/**
 * Schema migration runner.
 *
 * Each entry in MIGRATIONS upgrades the user's stored data from
 * `from` to `from + 1`. The runner reads `schema-version` from the
 * Gio.Settings, applies any matching upgrade in order, and writes
 * the new version back. A failing migration leaves the version
 * untouched so the next launch retries.
 *
 * Pure logic is exported so node tests can drive each migration
 * with a mock settings object.
 *
 * A migration of keys kept on one machine (out of SCHEMA_KEYS, never
 * exported nor synced) does not bump `schema-version`, which travels with
 * the exported settings: it would make every export unreadable by an
 * older extension and rerun on each import of an older export. Such a
 * migration is guarded by its own local key instead (migrateGridPrefix).
 */

import {GRID_FIXED_KEY, GRID_SHOW_COLUMN_KEY, GRID_SHOW_LINE_KEY}
    from './workspace-layout.js';

export const CURRENT_VERSION = 2;

/** Local key set once migrateGridPrefix has run on this machine. */
export const GRID_PREFIX_MIGRATED_KEY = 'workspace-grid-prefix-migrated';

/**
 * Keeps the column prefix of a grid with fixed columns, once per machine.
 *
 * `workspace-grid-show-line` used to prefix the line along the fixed
 * side: the column (« C2 ») when `workspace-grid-fixed` is `columns`. It
 * now always prefixes the row, and `workspace-grid-show-column` the
 * column. With fixed columns, the line switch on and the column switch
 * off, the old setting asked for the column: the column switch is turned
 * on and the line switch off, so the label keeps « C2 ». Any other
 * combination already reads the same under both meanings, or was chosen
 * under the new one (the column switch exists only with it), and is left
 * as it is. Sets GRID_PREFIX_MIGRATED_KEY in every case, so a later
 * choice of the line switch with fixed columns is never undone.
 * Returns whether the switches were changed.
 */
export function migrateGridPrefix(settings) {
    if (settings.get_boolean(GRID_PREFIX_MIGRATED_KEY)) return false;
    const changed = settings.get_string(GRID_FIXED_KEY) === 'columns'
        && settings.get_boolean(GRID_SHOW_LINE_KEY)
        && !settings.get_boolean(GRID_SHOW_COLUMN_KEY);
    if (changed) {
        settings.set_boolean(GRID_SHOW_COLUMN_KEY, true);
        settings.set_boolean(GRID_SHOW_LINE_KEY, false);
    }
    settings.set_boolean(GRID_PREFIX_MIGRATED_KEY, true);
    return changed;
}

/**
 * v1 → v2: rename `film` indicator data to `media`.
 *
 * - Copies the `films` GSetting (JSON array) into `media`,
 *   tagging every existing entry with `kind: 'video'` so the new
 *   sectioned dropdown still surfaces them under the Videos header.
 * - Mirrors the toggle: `enable-film` → `enable-media`.
 * - Leaves the legacy keys in place. Removing a key from the schema
 *   would lose the user's data on a downgrade; keeping it costs
 *   only the storage of the original strings.
 */
export function migrateFilmToMedia(settings) {
    const filmsRaw = settings.get_string('films');
    let mediaRaw = settings.get_string('media');
    // Don't clobber a hand-edited new-key value.
    if (mediaRaw && mediaRaw !== '[]') return;

    let films;
    try { films = JSON.parse(filmsRaw || '[]'); }
    catch (_e) { films = []; }
    if (!Array.isArray(films)) films = [];

    const tagged = films.map(e => ({
        kind: 'video',
        ...e,
        // If the entry already has a kind keep it; otherwise kind:
        // 'video' from the spread above wins.
    }));
    settings.set_string('media', JSON.stringify(tagged));

    // Mirror the toggle: only override the new key when the user has
    // explicitly disabled the old one (the new default is true).
    if (!settings.get_boolean('enable-film')) {
        settings.set_boolean('enable-media', false);
    }
}

const MIGRATIONS = [
    {from: 1, fn: migrateFilmToMedia},
];

/**
 * Apply pending migrations. Synchronous so callers (notably
 * `enable()` in extension.js) can rely on the data being upgraded
 * before the indicator descriptors look up their per-id GSettings.
 */
export function runSchemaMigrations(settings, log = (_m) => {}) {
    let v = settings.get_int('schema-version');
    while (v < CURRENT_VERSION) {
        const m = MIGRATIONS.find(x => x.from === v);
        if (!m) {
            log(`no migration for version ${v} → ${v + 1}; stop`);
            return v;
        }
        try {
            m.fn(settings);
        } catch (e) {
            log(`migration ${v} → ${v + 1} failed: ${e.message || e}`);
            return v;
        }
        v += 1;
        settings.set_int('schema-version', v);
        log(`migrated to version ${v}`);
    }
    return v;
}
