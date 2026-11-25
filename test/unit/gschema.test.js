import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';

const DIR = new URL('../../schemas/', import.meta.url);

/** Every key of every gschema: {file, name, summary}. */
function schemaKeys() {
    const out = [];
    for (const file of readdirSync(DIR).filter(f => f.endsWith('.gschema.xml'))) {
        const xml = readFileSync(new URL(file, DIR), 'utf8');
        const re = /<key\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/key>/g;
        for (const [, name, body] of xml.matchAll(re)) {
            const summary = /<summary>([\s\S]*?)<\/summary>/.exec(body)?.[1]
                ?? '';
            out.push({file, name, summary});
        }
    }
    return out;
}

test('no gschema key holds an SSH password, key or secret', () => {
    // GSettings is plain dconf, readable by every process of the session
    // and copied by the git sync: an SSH credential has no place there.
    const keys = schemaKeys();
    assert.ok(keys.length > 0, 'the schemas declare keys');
    const secret = /pass(word|phrase)?|secret|private|identity|\bkey\b|key-?file|token/i;
    const ssh = keys.filter(k => /ssh/i.test(`${k.name} ${k.summary}`));
    assert.ok(ssh.length > 0, 'the SSH keys are found');
    for (const k of ssh) {
        assert.doesNotMatch(k.name, secret, `${k.file}: ${k.name}`);
        assert.doesNotMatch(k.summary, secret, `${k.file}: ${k.name}`);
    }
});
