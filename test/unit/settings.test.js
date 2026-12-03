import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fake, makeSettings, schemaDefaults} from './gjs-fake.js';
import {parseList, serializeList, pushRecent, MAX_RECENT}
    from '../../lib/settings.js';
import {migrateLegacyJson, parseObject, runMigrationGjs,
    exportSettingsAsObj, importSettingsFromObj, SCHEMA_KEYS}
    from '../../lib/settings.js';
import {CURRENT_VERSION} from '../../lib/migrations.js';

test('parseList returns [] on bad JSON', () => {
    assert.deepEqual(parseList('not json'), []);
    assert.deepEqual(parseList(''), []);
    assert.deepEqual(parseList('null'), []);
});

test('parseList returns array on valid JSON array', () => {
    assert.deepEqual(parseList('[{"a":1}]'), [{a: 1}]);
});

test('parseList returns [] when JSON is not an array', () => {
    assert.deepEqual(parseList('{"x":1}'), []);
    assert.deepEqual(parseList('"string"'), []);
});

test('serializeList round-trips', () => {
    const data = [{a: 1}, {b: 'two'}];
    assert.deepEqual(parseList(serializeList(data)), data);
});

test('pushRecent prepends + dedupes + caps', () => {
    let r = [];
    for (let i = 0; i < MAX_RECENT + 3; i++) r = pushRecent(r, `/p${i}`);
    assert.equal(r.length, MAX_RECENT);
    assert.equal(r[0], `/p${MAX_RECENT + 2}`);
});

test('pushRecent moves duplicate to front', () => {
    const r = pushRecent(['/a', '/b', '/c'], '/b');
    assert.deepEqual(r, ['/b', '/a', '/c']);
});

test('migrateLegacyJson seeds paths from erplibre_path', () => {
    const legacy = {erplibre_path: '/home/user/erplibre'};
    const out = migrateLegacyJson(legacy, []);
    assert.equal(out.length, 1);
    assert.equal(out[0].path, '/home/user/erplibre');
    assert.equal(out[0].label, 'ERPLibre');
    assert.match(out[0].id, /^[0-9a-f]{8}-/);
});

test('migrateLegacyJson is no-op when paths already populated', () => {
    const existing = [{id: 'x', label: 'L', path: '/p'}];
    const out = migrateLegacyJson({erplibre_path: '/other'}, existing);
    assert.deepEqual(out, existing);
});

test('migrateLegacyJson handles missing erplibre_path', () => {
    assert.deepEqual(migrateLegacyJson({}, []), []);
});

test('migrateLegacyJson tolerates corrupted legacy', () => {
    assert.deepEqual(migrateLegacyJson(null, []), []);
    assert.deepEqual(migrateLegacyJson('garbage', []), []);
});

test('recent-paths keeps the 10 most recent paths', () => {
    assert.equal(MAX_RECENT, 10);
    let r = [];
    for (let i = 1; i <= 11; i++) r = pushRecent(r, `/p${i}`);
    assert.equal(r.length, 10);
    assert.equal(r[0], '/p11');
    assert.equal(r[9], '/p2');
});

test('parseObject reads a JSON object and nothing else', () => {
    assert.deepEqual(parseObject('{"pencil": "x-symbolic"}'),
        {pencil: 'x-symbolic'});
    for (const bad of ['', 'not json', 'null', '[]', '["a"]', '"s"', '3'])
        assert.deepEqual(parseObject(bad), {}, bad);
    assert.deepEqual(parseObject(undefined), {});
});

test('the default top-bar order', () => {
    assert.deepEqual(schemaDefaults().get('button-order').value,
        ['workspaces', 'summary', 'device', 'network', 'erplibre', 'media',
            'pencil', 'terminals', 'controller']);
});

test('the indicators are enabled by default, summary aside', () => {
    const keys = schemaDefaults();
    for (const id of ['controller', 'pencil', 'media', 'erplibre',
        'network', 'device', 'workspaces', 'terminals']) {
        assert.equal(keys.get(`enable-${id}`).type, 'b', id);
        assert.equal(keys.get(`enable-${id}`).value, true, id);
    }
});

test('the catalogue, indicator, sync and migration defaults', () => {
    const keys = schemaDefaults();
    const expected = {
        'paths': ['s', '[]'],
        'instances': ['s', '[]'],
        'recent-paths': ['s', '[]'],
        'terminal-claude-cmd': ['s', 'claude --resume'],
        'erplibre-auto-detect': ['b', true],
        'erplibre-local-pattern': ['s', '~/erplibre*'],
        'network-cidrs': ['as', []],
        'network-ssh-user': ['s', ''],
        'network-use-nmap': ['b', true],
        'network-read-ssh-config': ['b', true],
        'network-auto-refresh-sec': ['i', 0],
        'network-open-scan-age-sec': ['i', 3600],
        'device-auto-refresh-sec': ['i', 0],
        'inventory-destinations': ['s', '[]'],
        'icon-overrides': ['s', '{}'],
        'enable-git-sync': ['b', false],
        'git-sync-path': ['s', ''],
        'schema-version': ['i', 1],
        'migration-done': ['b', false],
    };
    for (const [name, [type, value]] of Object.entries(expected))
        assert.deepEqual(keys.get(name), {type, value}, name);
});

test('panel-icon-spacing: 4 px by default, 0 to 12, kept per machine',
    () => {
        assert.deepEqual(schemaDefaults().get('panel-icon-spacing'),
            {type: 'i', value: 4});
        const xml = readFileSync(new URL(
            '../../schemas/org.gnome.shell.extensions.erplibre-home'
            + '.gschema.xml', import.meta.url), 'utf8');
        const key = /<key name="panel-icon-spacing"[\s\S]*?<\/key>/
            .exec(xml)[0];
        assert.match(key, /<range min="0" max="12"\/>/);
        // The room left in the top bar differs from one screen to the
        // next.
        assert.ok(!SCHEMA_KEYS.includes('panel-icon-spacing'));
    });

test('the terminal keys: defaults, kept out of the git sync', () => {
    const keys = schemaDefaults();
    assert.deepEqual(keys.get('terminal-app'), {type: 's', value: 'auto'});
    assert.deepEqual(keys.get('terminals-sort'),
        {type: 's', value: 'monitor'});
    // The terminal installed differs from one machine to the next.
    for (const k of ['terminal-app', 'terminals-sort'])
        assert.ok(!SCHEMA_KEYS.includes(k), k);
});

test('the terminal layouts stay on their machine', () => {
    // A layout names the screens by connector and the folders of this
    // machine: copied to another, it would open windows on screens and
    // in folders that are not there.
    const keys = schemaDefaults();
    for (const k of ['terminal-layouts', 'terminal-layout-autorestore']) {
        assert.deepEqual(keys.get(k), {type: 's', value: ''}, k);
        assert.ok(!SCHEMA_KEYS.includes(k), k);
    }
    const exported = exportSettingsAsObj(makeSettings({
        'terminal-layouts': '{"version": 1, "layouts": []}',
        'terminal-layout-autorestore': 'desk'}));
    assert.ok(!('terminal-layouts' in exported.settings));
    assert.ok(!('terminal-layout-autorestore' in exported.settings));
});

test('the inventory destinations stay out of the git sync', () => {
    // Each workstation enrolls on its own: a destination copied to another
    // machine would show there without its token.
    assert.ok(schemaDefaults().has('inventory-destinations'));
    assert.ok(!SCHEMA_KEYS.includes('inventory-destinations'));
    const exported = exportSettingsAsObj(makeSettings({
        'inventory-destinations': '[{"id":"d1"}]'}));
    assert.ok(!('inventory-destinations' in exported.settings));
});

function legacyFile() {
    const dir = join(fake.env.XDG_CONFIG_HOME, 'erplibre-home');
    mkdirSync(dir, {recursive: true});
    return join(dir, 'extension-settings.json');
}

test('the legacy file is migrated once, then kept as .bak', async () => {
    fake.reset();
    const settings = makeSettings();
    const legacy = legacyFile();
    writeFileSync(legacy, '{"erplibre_path": "/srv/erp"}');
    await runMigrationGjs(settings, () => {});
    assert.deepEqual(parseList(settings.get_string('paths'))
        .map(p => [p.label, p.path]), [['ERPLibre', '/srv/erp']]);
    assert.equal(settings.get_boolean('migration-done'), true);
    assert.equal(existsSync(legacy), false);
    assert.equal(readFileSync(`${legacy}.bak`, 'utf8'),
        '{"erplibre_path": "/srv/erp"}');

    // A second run reads nothing: a new legacy file stays where it is.
    settings.set_string('paths', '[]');
    writeFileSync(legacy, '{"erplibre_path": "/srv/other"}');
    await runMigrationGjs(settings, () => {});
    assert.equal(settings.get_string('paths'), '[]');
    assert.equal(existsSync(legacy), true);
});

test('a corrupted legacy file is logged and leaves the defaults', async () => {
    fake.reset();
    const settings = makeSettings();
    writeFileSync(legacyFile(), '{"erplibre_path": ');
    const logged = [];
    await runMigrationGjs(settings, line => logged.push(line));
    assert.equal(logged.length, 1);
    assert.match(logged[0], /^\[ERPLibreHome\] migration: bad legacy JSON/);
    assert.equal(settings.get_string('paths'), '[]');
});

test('the export is {schema_version, settings: {key: value}}', () => {
    const settings = makeSettings({'schema-version': 2,
        'paths': '[{"path": "/a"}]', 'network-cidrs': ['10.0.0.0/24'],
        'enable-pencil': false});
    const out = exportSettingsAsObj(settings);
    assert.deepEqual(Object.keys(out).sort(), ['schema_version', 'settings']);
    assert.equal(out.schema_version, 2);
    assert.equal(out.settings['paths'], '[{"path": "/a"}]');
    assert.deepEqual(out.settings['network-cidrs'], ['10.0.0.0/24']);
    assert.equal(out.settings['enable-pencil'], false);
    assert.equal(out.settings['schema-version'], 2);
    assert.deepEqual(JSON.parse(JSON.stringify(out)), out);
});

test('the legacy migration never lowers schema-version', async () => {
    // runSchemaMigrations has already moved it to the current version at
    // enable: setting it back to 1 would rerun the v1 → v2 step.
    fake.reset();
    const settings = makeSettings({'schema-version': 2});
    await runMigrationGjs(settings, () => {});
    assert.equal(settings.get_int('schema-version'), 2);
    assert.equal(settings.get_boolean('migration-done'), true);
    const old = makeSettings({'schema-version': 0});
    await runMigrationGjs(old, () => {});
    assert.equal(old.get_int('schema-version'), 1);
});

// Kept on this machine: the inventory enrolment is per workstation, and
// the terminal installed, its windows, the room left in the top bar and
// the workspace layout differ from one machine to the next. The automatic
// hot reload acts on this machine's checkout and session.
const LOCAL_ONLY = ['inventory-destinations', 'inventory-pilot',
    'inventory-apply-request', 'terminal-app', 'panel-icon-spacing',
    'terminals-sort', 'terminal-layouts', 'terminal-layout-autorestore',
    'terminal-labels',
    'workspace-layout', 'workspace-grid-fixed', 'workspace-grid-rows',
    'workspace-grid-columns', 'workspace-colors', 'workspace-grid-show-line',
    'workspace-grid-show-column', 'workspace-grid-prefix-migrated',
    'keep-active-when-locked',
    'auto-reload-on-commit', 'auto-reload-run-tests', 'auto-reload-clean'];

test('SCHEMA_KEYS is every gschema key but the local ones', () => {
    const expected = [...schemaDefaults().keys()]
        .filter(k => !LOCAL_ONLY.includes(k)).sort();
    assert.deepEqual([...SCHEMA_KEYS].sort(), expected);
});

test('an import of the current version sets its keys', async () => {
    const settings = makeSettings({'schema-version': CURRENT_VERSION});
    const ok = await importSettingsFromObj(settings, {
        schema_version: CURRENT_VERSION,
        settings: {'schema-version': CURRENT_VERSION,
            'media-sort-mode': 'alpha', 'paths': '[{"path": "/a"}]'}});
    assert.equal(ok, true);
    assert.equal(settings.get_string('media-sort-mode'), 'alpha');
    assert.equal(settings.get_string('paths'), '[{"path": "/a"}]');
    assert.equal(settings.get_int('schema-version'), CURRENT_VERSION);
});

test('an older import is migrated to the current version', async () => {
    const settings = makeSettings({'schema-version': CURRENT_VERSION});
    const ok = await importSettingsFromObj(settings, {
        schema_version: 1,
        settings: {'schema-version': 1, 'films': '[{"id": "f1"}]',
            'media': '[]', 'enable-film': false}});
    assert.equal(ok, true);
    assert.equal(settings.get_int('schema-version'), CURRENT_VERSION);
    assert.deepEqual(JSON.parse(settings.get_string('media')),
        [{kind: 'video', id: 'f1'}]);
    assert.equal(settings.get_boolean('enable-media'), false);
});

test('a newer or unversioned import is refused, nothing set', async () => {
    for (const version of [CURRENT_VERSION + 1, undefined, '2', 0]) {
        const settings = makeSettings({'schema-version': CURRENT_VERSION});
        const ok = await importSettingsFromObj(settings, {
            schema_version: version,
            settings: {'paths': '[{"path": "/new"}]'}});
        assert.equal(ok, false, String(version));
        assert.equal(settings.get_string('paths'), '[]', String(version));
    }
});
