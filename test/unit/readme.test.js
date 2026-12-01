import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {schemaDefaults} from './gjs-fake.js';

const README = readFileSync(new URL('../../README.base.md', import.meta.url),
    'utf8');

/** The text of the section under `heading`, up to the next ## heading. */
function section(heading) {
    const start = README.indexOf(`\n## ${heading}\n`);
    assert.ok(start >= 0, heading);
    const end = README.indexOf('\n## ', start + heading.length + 4);
    return README.slice(start, end < 0 ? undefined : end);
}

test('the README lists every GSettings key, in English and French', () => {
    for (const heading of ['GSettings keys', 'Clés GSettings']) {
        const text = section(heading);
        const missing = [...schemaDefaults().keys()]
            .filter(k => !text.includes(`\`${k}\``));
        assert.deepEqual(missing, [], heading);
    }
});

test('the README calls an indicator method with gdbus', () => {
    for (const heading of ['D-Bus']) {
        const text = README.split('\n## D-Bus\n').slice(1)
            .map(part => part.split('\n## ')[0]);
        assert.equal(text.length, 2, 'English and French');
        for (const t of text)
            assert.match(t, /gdbus call --session --dest org\.gnome\.Shell[\s\S]*\.ListPaths/, heading);
    }
});
