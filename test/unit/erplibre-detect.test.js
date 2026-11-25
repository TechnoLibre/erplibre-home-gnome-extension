import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseEnvVarSh, deriveInstanceFromDir, expandHome,
    mergeLocalOverrides}
    from '../../lib/erplibre-detect.js';

const sample = readFileSync(
    new URL('../fixtures/env_var.sh.sample', import.meta.url), 'utf8');

test('parseEnvVarSh extracts ERPLIBRE_PORT_HTTP', () => {
    const env = parseEnvVarSh(sample);
    assert.equal(env.ERPLIBRE_PORT_HTTP, '8071');
    assert.equal(env.ERPLIBRE_PORT_LONGPOLLING, '8072');
    assert.equal(env.EL_LANG, 'fr');
});

test('parseEnvVarSh tolerates missing file content', () => {
    assert.deepEqual(parseEnvVarSh(''), {});
});

test('deriveInstanceFromDir builds canonical entry', () => {
    const inst = deriveInstanceFromDir('/home/x/erplibre01', sample);
    assert.equal(inst.type, 'local');
    assert.equal(inst.local_path, '/home/x/erplibre01');
    assert.equal(inst.port, 8071);
    assert.equal(inst.url, 'http://localhost:8071');
    assert.equal(inst.name, 'erplibre01');
});

test('deriveInstanceFromDir falls back to 8069 when no port', () => {
    const inst = deriveInstanceFromDir('/home/x/erplibre', '');
    assert.equal(inst.port, 8069);
    assert.equal(inst.url, 'http://localhost:8069');
});

test('expandHome resolves ~', () => {
    assert.equal(expandHome('~/foo', '/home/x'), '/home/x/foo');
    assert.equal(expandHome('/abs', '/home/x'), '/abs');
});

test('a local instance id is derived from its path, stable', () => {
    const a = deriveInstanceFromDir('/srv/erplibre01/', '');
    const b = deriveInstanceFromDir('/srv/erplibre01', sample);
    assert.equal(a.id, 'local:/srv/erplibre01');
    assert.equal(b.id, a.id);
    assert.notEqual(deriveInstanceFromDir('/srv/erplibre02', '').id, a.id);
});

test('mergeLocalOverrides keeps the saved KeePassXC config by path', () => {
    const detected = [deriveInstanceFromDir('/srv/erp1', sample),
        deriveInstanceFromDir('/srv/erp2', '')];
    const saved = [
        {id: 'local:/srv/erp1', type: 'local', local_path: '/srv/erp1/',
            name: 'Mine', url: 'http://localhost:8071',
            keepass_db: '/v/team.kdbx', keepass_entry: 'erp/admin',
            keepass_keyfile: '', keepass_yubikey_slot: 0,
            keepass_yubikey_serial: '', auto_login_method: 'xdotool'},
        {id: 'r1', type: 'remote', local_path: '/srv/erp2',
            keepass_db: '/v/other.kdbx', keepass_entry: 'x'},
    ];
    const merged = mergeLocalOverrides(detected, saved);
    assert.equal(merged.length, 2);
    assert.deepEqual(
        [merged[0].id, merged[0].type, merged[0].local_path, merged[0].name,
            merged[0].keepass_db, merged[0].keepass_entry,
            merged[0].auto_login_method],
        ['local:/srv/erp1', 'local', '/srv/erp1', 'Mine', '/v/team.kdbx',
            'erp/admin', 'xdotool']);
    // A remote entry never configures a local instance.
    assert.equal(merged[1].keepass_db, '');
    assert.deepEqual(mergeLocalOverrides(detected, []), detected);
});
