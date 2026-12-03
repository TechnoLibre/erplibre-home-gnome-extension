import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseDeckVersion, parseContractVersion, parseVersionFile,
    parsePythonVersion, repoHeadArgv, parseRepoHead, shortCommit,
    formatVersion, formatRow, versionRows, versionsText, UNKNOWN}
    from '../../lib/versions.js';

const SHA_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SHA_B = 'b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9';
const SHA_C = 'c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3';

test('parseDeckVersion reads CONTRACT_VERSION at the start of a line', () => {
    const init = '"""The deck.\n\nCONTRACT_VERSION is the version."""\n\n'
        + 'CONTRACT_VERSION = "1.9"\n';
    assert.equal(parseDeckVersion(init), '1.9');
    assert.equal(parseDeckVersion("CONTRACT_VERSION='2.0'"), '2.0');
    assert.equal(parseDeckVersion('# CONTRACT_VERSION = "1.0"'), null);
    assert.equal(parseDeckVersion(''), null);
    assert.equal(parseDeckVersion(null), null);
});

test('parseContractVersion reads the bold Contract version line', () => {
    assert.equal(parseContractVersion(
        '# Contract\n\n**Contract version: 1.13**\n'), '1.13');
    assert.equal(parseContractVersion('Contract version: 1.13'), null);
    assert.equal(parseContractVersion(null), null);
});

test('parseVersionFile keeps the first line, trimmed', () => {
    assert.equal(parseVersionFile('1.8.0\n'), '1.8.0');
    assert.equal(parseVersionFile('  18.0  \nextra'), '18.0');
    assert.equal(parseVersionFile('\n'), null);
    assert.equal(parseVersionFile(null), null);
});

test('parsePythonVersion reads python --version', () => {
    assert.equal(parsePythonVersion('Python 3.12.3\n'), '3.12.3');
    assert.equal(parsePythonVersion(''), null);
    assert.equal(parsePythonVersion(null), null);
});

test('parseRepoHead takes HEAD only at the top of a repository', () => {
    assert.deepEqual(repoHeadArgv('/opt/depot'),
        ['git', '-C', '/opt/depot', 'rev-parse', '--show-prefix', 'HEAD']);
    assert.equal(parseRepoHead(`\n${SHA_A}\n`), SHA_A);
    assert.equal(parseRepoHead(`script/stream_deck/\n${SHA_A}\n`), null,
        'a directory inside another repository has no commit of its own');
    assert.equal(parseRepoHead(null), null, 'git failed');
    assert.equal(parseRepoHead('\nnot-a-sha\n'), null);
});

test('formatVersion gives vX.Y.HASH, vX.Y without a commit, ? without '
    + 'a version', () => {
    assert.equal(shortCommit(` ${SHA_A}\n`), 'a1b2c3d');
    assert.equal(shortCommit('zz'), null);
    assert.equal(formatVersion('1.0.4', SHA_A), 'v1.0.4.a1b2c3d');
    assert.equal(formatVersion('1.9'), 'v1.9');
    assert.equal(formatVersion('1.9', 'garbage'), 'v1.9');
    assert.equal(formatVersion('v2.0', SHA_A), 'v2.0.a1b2c3d');
    assert.equal(formatVersion(null, SHA_A), UNKNOWN);
    assert.equal(formatVersion('  '), UNKNOWN);
});

test('versionRows lists each component in order', () => {
    const rows = versionRows({
        deck: {version: '1.9', sha: SHA_A},
        python: '3.12.3',
        extension: {version: '1.12', sha: SHA_B, checkoutVersion: null,
            checkoutSha: SHA_B},
        erplibre: {version: '1.8.0', sha: SHA_C},
        odoo: '18.0',
        shell: '48.0',
    });
    assert.deepEqual(rows.map(formatRow), [
        'Stream Deck program  v1.9.a1b2c3d',
        'Stream Deck Python  v3.12.3',
        'ERPLibre Home extension  v1.12.b0c1d2e',
        'ERPLibre  v1.8.0.c3c3c3c',
        'Odoo  v18.0',
        'GNOME Shell  v48.0',
    ]);
    assert.equal(versionsText(rows), rows.map(formatRow).join('\n'));
});

test('versionRows adds the checkout when its HEAD is not the loaded one',
    () => {
        const rows = versionRows({
            extension: {version: '1.12', sha: SHA_B, checkoutVersion: '1.13',
                checkoutSha: SHA_A},
        });
        assert.deepEqual(rows.map(formatRow), [
            'Stream Deck program  ?',
            'ERPLibre Home extension  v1.12.b0c1d2e',
            'Extension checkout  v1.13.a1b2c3d — not loaded: hot reload or log out',
            'ERPLibre  ?',
            'GNOME Shell  ?',
        ]);
    });

test('versionRows compares nothing when either commit is unknown', () => {
    for (const [sha, checkoutSha] of [[null, SHA_A], [SHA_B, null]]) {
        const rows = versionRows({extension: {version: '1.12', sha,
            checkoutVersion: '1.13', checkoutSha}});
        assert.ok(!rows.some(r => r.name === 'Extension checkout'));
    }
});
