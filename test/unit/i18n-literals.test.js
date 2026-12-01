import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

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
