import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PAYLOAD_MAX_BYTES, ENTRIES_MAX, parsePayload, payloadText,
    entryHeadline, formatTime} from '../../lib/probe-log.js';

const T0 = 1_700_000_000;

function probePayload(extra = {}) {
    return JSON.stringify({title: 'Tracker', state: 'broken',
        summary: 'No timer can be added.', entries: [
            {time: T0, severity: 'degraded', message: 'first',
                detail: 'line 1\nline 2'},
            {time: T0 + 60, severity: 'broken', message: 'second'},
        ], ...extra});
}

test('a probe payload comes out newest first, with its state', () => {
    const res = parsePayload(probePayload(), 'tracker_absent');
    assert.equal(res.ok, true);
    const v = res.value;
    assert.equal(v.probe_id, 'tracker_absent');
    assert.equal(v.title, 'Tracker');
    assert.equal(v.state, 'broken');
    assert.equal(v.summary, 'No timer can be added.');
    assert.deepEqual(v.entries.map(e => e.message), ['second', 'first']);
    assert.equal(v.entries[1].detail, 'line 1\nline 2');
    assert.equal(v.dropped, 0);
});

test('a refused payload says why', () => {
    assert.equal(parsePayload('{}', 'Bad Id').reason, 'bad_probe_id');
    assert.equal(parsePayload('{}', '').reason, 'bad_probe_id');
    assert.equal(parsePayload('{', 'p').reason, 'not_json');
    assert.equal(parsePayload('[]', 'p').reason, 'not_object');
    assert.equal(parsePayload('null', 'p').reason, 'not_object');
    assert.equal(parsePayload(42, 'p').reason, 'too_large');
    const big = JSON.stringify({title: 'x'.repeat(PAYLOAD_MAX_BYTES)});
    assert.equal(parsePayload(big, 'p').reason, 'too_large');
    // Bytes, not characters: 3 bytes each in UTF-8.
    const wide = JSON.stringify({title: '\u20ac'.repeat(
        Math.ceil(PAYLOAD_MAX_BYTES / 3))});
    assert.equal(parsePayload(wide, 'p').reason, 'too_large');
    // Longer than the cap in UTF-16 units: refused, at most the cap is walked.
    const long = 'a'.repeat(PAYLOAD_MAX_BYTES + 1);
    assert.equal(parsePayload(long, 'p').reason, 'too_large');
    // Exactly the cap in ASCII bytes still parses.
    const pad = PAYLOAD_MAX_BYTES - JSON.stringify({title: ''}).length;
    const fits = JSON.stringify({title: ' '.repeat(pad)});
    assert.equal(fits.length, PAYLOAD_MAX_BYTES);
    assert.equal(parsePayload(fits, 'p').ok, true);
});

test('fields are plain text: no control characters, capped', () => {
    const res = parsePayload(JSON.stringify({
        title: '<b>T</b>\u0007\nnext', state: 'on fire', entries: [
            {time: T0, severity: 'panic', message: 'm\r\nx\u001b[31m',
                detail: 'a\r\nb\tc\u0000'},
            {time: T0, message: 'y'.repeat(2000)},
        ]}), 'p');
    const v = res.value;
    assert.equal(v.title, '<b>T</b> next');
    assert.equal(v.state, 'unknown');
    assert.equal(v.entries[0].severity, 'info');
    assert.equal(v.entries[0].message, 'm x[31m');
    assert.equal(v.entries[0].detail, 'a\nb\tc');
    assert.equal(v.entries[1].message.length, 512);
});

test('invalid entries are dropped and counted', () => {
    const res = parsePayload(JSON.stringify({entries: [
        {time: 'yesterday', message: 'a'}, {time: -1, message: 'b'},
        {time: T0}, 'text', null, [], {time: T0, message: 'kept'},
    ]}), 'p');
    assert.deepEqual(res.value.entries.map(e => e.message), ['kept']);
    assert.equal(res.value.dropped, 6);
    assert.equal(res.value.title, 'p', 'the id stands for a missing title');
});

test('only the newest entries are kept beyond the cap', () => {
    const entries = Array.from({length: ENTRIES_MAX + 5},
        (_x, i) => ({time: T0 + i, message: `e${i}`}));
    const v = parsePayload(JSON.stringify({entries}), 'p').value;
    assert.equal(v.entries.length, ENTRIES_MAX);
    assert.equal(v.entries[0].message, `e${ENTRIES_MAX + 4}`);
    assert.equal(v.entries.at(-1).message, 'e5');
    assert.equal(v.dropped, 5);
});

test('the alert history carries the probe of each entry', () => {
    const v = parsePayload(JSON.stringify({entries: [
        {time: T0, severity: 'broken', message: 'down',
            probe_id: 'deck_service', probe_title: 'Deck service'},
        {time: T0 + 1, message: 'odd', probe_id: 'NOT VALID'},
    ]}), null).value;
    assert.equal(v.state, undefined);
    assert.equal(v.title, '');
    assert.deepEqual(v.entries.map(e => [e.probe_id, e.probe_title]),
        [['', ''], ['deck_service', 'Deck service']]);
    assert.ok(entryHeadline(v.entries[1]).includes('[Deck service]  down'));
});

test('the copied text holds every entry and its indented detail', () => {
    const v = parsePayload(probePayload(), 'p').value;
    const text = payloadText(v, {state: 'État : {state}'});
    assert.ok(text.startsWith('Tracker\nÉtat : broken\nNo timer'));
    assert.ok(text.includes(
        `${formatTime(T0 + 60)}  BROKEN  second\n`
        + `${formatTime(T0)}  DEGRADED  first\n    line 1\n    line 2\n`));
    const empty = parsePayload('{}', 'p').value;
    assert.ok(payloadText(empty).includes('No entries.'));
});

test('the state and severity words are translated, the values kept', () => {
    const v = parsePayload(probePayload(), 'p').value;
    const words = {broken: 'en panne', degraded: 'dégradé'};
    const text = payloadText(v, {state: 'État : {state}', words});
    assert.ok(text.startsWith('Tracker\nÉtat : en panne\n'));
    assert.ok(text.includes(`${formatTime(T0 + 60)}  EN PANNE  second\n`));
    assert.ok(text.includes(`${formatTime(T0)}  DÉGRADÉ  first\n`));
    assert.ok(entryHeadline(v.entries[1], words).includes('DÉGRADÉ'));
    assert.equal(v.state, 'broken');
    assert.deepEqual(v.entries.map(e => e.severity), ['broken', 'degraded']);
});

test('the dialog words of states and severities are in the catalogues', () => {
    const catalog = rel => readFileSync(new URL(`../../${rel}`,
        import.meta.url), 'utf8');
    const fr = catalog('po/fr.po');
    for (const id of ['ok', 'degraded', 'broken', 'unknown', 'info']) {
        assert.match(fr, new RegExp(`msgid "${id}"\\nmsgstr "[^"]+"`),
            `fr: ${id}`);
        for (const other of ['po/en.po', 'po/erplibre-home.pot'])
            assert.ok(catalog(other).includes(`msgid "${id}"`),
                `${other}: ${id}`);
    }
});

test('times read as local YYYY-MM-DD HH:MM:SS', () => {
    assert.match(formatTime(T0), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
});
