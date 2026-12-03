import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';

// Product names stay as they are in every language.
const NAMES = new Set(['ERPLibre', 'Stream Deck', 'ERPLibre Home']);

const FILES = ['indicators/erplibre.js', 'indicators/media.js',
    'indicators/network.js', 'indicators/device.js'];

// A string literal: '…', "…" or a template without ${…}.
const LIT = String.raw`(?:'([^'\\]*)'|"([^"\\]*)"|` + '`([^`$\\\\]*)`)';

// Where a literal reaches the user: a menu item, a notification body, a
// widget's label, title or text, a tooltip label, a fallback after ||.
const PLACES = [
    new RegExp(String.raw`Popup(?:Sub)?Menu(?:MenuItem|Item)\(\s*${LIT}`, 'g'),
    new RegExp(String.raw`(?:_notify|Main\.notify)\([^,()]+,\s*${LIT}`, 'g'),
    new RegExp(String.raw`\b(?:label|title|text|hint_text|subtitle):\s*${LIT}`,
        'g'),
    new RegExp(String.raw`\)\s*\|\|\s*${LIT}`, 'g'),
];

test('the indicators wrap every user-facing string in _()', () => {
    const bare = [];
    for (const file of FILES) {
        const src = readFileSync(new URL(`../../${file}`, import.meta.url),
            'utf8');
        for (const re of PLACES) {
            for (const m of src.matchAll(re)) {
                const value = m[1] ?? m[2] ?? m[3];
                if (!/[A-Za-z]{2}/.test(value) || NAMES.has(value)) continue;
                const line = src.slice(0, m.index).split('\n').length;
                bare.push(`${file}:${line} ${JSON.stringify(value)}`);
            }
        }
    }
    assert.deepEqual(bare, []);
});

// ngettext('singular', 'plural', …) in the indicators and the libraries.
const PLURAL = /\bngettext\(\s*'([^'\\]*)',\s*'([^'\\]*)'/g;

function sources() {
    const out = [];
    for (const dir of ['indicators', 'lib']) {
        const url = new URL(`../../${dir}/`, import.meta.url);
        for (const name of readdirSync(url).filter(n => n.endsWith('.js')))
            out.push([`${dir}/${name}`,
                readFileSync(new URL(name, url), 'utf8')]);
    }
    return out;
}

test('every ngettext pair is a plural entry of the .pot and both .po', () => {
    const po = f => readFileSync(new URL(`../../po/${f}`, import.meta.url),
        'utf8');
    const [pot, en, fr] = ['erplibre-home.pot', 'en.po', 'fr.po'].map(po);
    // Both languages give the singular for 0 and 1: « 0 deck ».
    assert.match(en, /"Plural-Forms: nplurals=2; plural=\(n > 1\);\\n"/);
    assert.match(fr, /"Plural-Forms: nplurals=2; plural=\(n > 1\);\\n"/);
    const pairs = [];
    for (const [file, src] of sources())
        for (const m of src.matchAll(PLURAL)) pairs.push([file, m[1], m[2]]);
    assert.ok(pairs.length >= 8, `${pairs.length} pairs found`);
    const missing = [];
    for (const [file, one, many] of pairs) {
        const head = `msgid "${one}"\nmsgid_plural "${many}"\n`;
        if (!pot.includes(`${head}msgstr[0] ""\nmsgstr[1] ""`)
            || !en.includes(`${head}msgstr[0] "${one}"\nmsgstr[1] "${many}"`)
            || !new RegExp(`${head}msgstr\\[0\\] "[^"]+"\\n`
                + 'msgstr\\[1\\] "[^"]+"').test(fr))
            missing.push(`${file} ${one}/${many}`);
    }
    assert.deepEqual(missing, []);
});
