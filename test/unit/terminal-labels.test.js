// lib/terminal-labels.js: the stored names and colours of terminal
// windows, how they find their window again, and the list the Stream Deck
// reads.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LABELS_VERSION, MAX_LABEL_ENTRIES, MAX_LABEL_NAME, cleanName,
    parseLabels, resolveLabels, serializeLabels, terminalLabel,
    terminalsList, withLabel} from '../../lib/terminal-labels.js';

const rec = (over = {}) => ({id: 7, app: 'ptyxis', pid: 400,
    title: 'demo: ~/src', workspace: 0, monitorIndex: 0, ...over});

const entry = (over = {}) => ({seq: 7, app: 'ptyxis', pid: 400,
    title: 'demo: ~/src', name: 'Build', color: '#62a0ea', ...over});

test('a store round-trips and drops what is not an entry', () => {
    const text = serializeLabels([entry(), entry({seq: 8, name: '',
        color: ''})]);
    assert.deepEqual(JSON.parse(text).version, LABELS_VERSION);
    const back = parseLabels(text);
    assert.deepEqual(back, {entries: [entry()], newer: false,
        broken: false});
    const raw = JSON.stringify({version: 1, entries: [
        entry({color: '#ABC'}), {seq: '1', app: 'kgx', pid: 1, name: 'x'},
        {seq: 1, app: '', pid: 1, name: 'x'}, null, 'x']});
    assert.deepEqual(parseLabels(raw).entries,
        [entry({color: '#aabbcc'})]);
});

test('empty, broken and newer stores read as empty', () => {
    assert.deepEqual(parseLabels(''), {entries: [], newer: false,
        broken: false});
    for (const text of ['{', '[]', '{"version": 1}', '{"version": 0}'])
        assert.equal(parseLabels(text).broken, true, text);
    const newer = parseLabels('{"version": 2, "entries": [{}]}');
    assert.deepEqual(newer, {entries: [], newer: true, broken: false});
});

test('names are trimmed, cut and kept free of control characters', () => {
    assert.equal(cleanName('  Logs\n tail '), 'Logs  tail');
    assert.equal(cleanName(7), '');
    assert.equal(cleanName('é'.repeat(80)).length, MAX_LABEL_NAME);
});

test('an entry matches its window by seq, app and pid', () => {
    const res = resolveLabels([entry()], [rec(), rec({id: 9})]);
    assert.deepEqual([...res.labels], [[7, {name: 'Build',
        color: '#62a0ea'}]]);
    assert.equal(res.changed, false);
    assert.deepEqual(res.entries, [entry()]);
});

test('a matched entry follows its window title, so a restart finds it',
    () => {
        const seen = resolveLabels([entry()],
            [rec({title: 'demo: ~/src/app'})]);
        assert.equal(seen.changed, true);
        assert.equal(seen.entries[0].title, 'demo: ~/src/app');
        const again = resolveLabels(seen.entries,
            [rec({title: 'demo: ~/src/app'})]);
        assert.equal(again.changed, false);
        const restarted = resolveLabels(seen.entries,
            [rec({id: 30, title: 'demo: ~/src/app'})]);
        assert.deepEqual(restarted.labels.get(30), {name: 'Build',
            color: '#62a0ea'});
        assert.equal(restarted.entries[0].seq, 30);
    });

test('after a Shell restart the exact title finds the window again',
    () => {
        const res = resolveLabels([entry({seq: 3})],
            [rec({id: 21}), rec({id: 22, title: 'other'})]);
        assert.deepEqual(res.labels.get(21), {name: 'Build',
            color: '#62a0ea'});
        assert.equal(res.changed, true);
        assert.equal(res.entries[0].seq, 21);
    });

test('two windows of one process with the same title stay unnamed',
    () => {
        const res = resolveLabels([entry({seq: 3})],
            [rec({id: 21}), rec({id: 22})]);
        assert.equal(res.labels.size, 0);
        assert.equal(res.entries[0].seq, 3);
        assert.equal(res.changed, false);
    });

test('the pid alone never matches: one process serves every window',
    () => {
        const res = resolveLabels([entry({seq: 3, title: 'gone'})],
            [rec({id: 21})]);
        assert.equal(res.labels.size, 0);
    });

test('an entry whose process has no window left is pruned', () => {
    const res = resolveLabels([entry({pid: 999}), entry()], [rec()]);
    assert.equal(res.changed, true);
    assert.deepEqual(res.entries, [entry()]);
    assert.deepEqual(resolveLabels([entry()], []).entries, []);
});

test('withLabel adds, updates and removes an entry', () => {
    let list = withLabel([], rec(), {name: ' Build '});
    assert.deepEqual(list, [entry({color: ''})]);
    list = withLabel(list, rec({title: 'new title'}), {color: '#F66151'});
    assert.deepEqual(list, [entry({title: 'new title',
        color: '#f66151'})]);
    list = withLabel(list, rec(), {name: ''});
    assert.deepEqual(list.map(e => [e.name, e.color]), [['', '#f66151']]);
    assert.deepEqual(withLabel(list, rec(), {color: ''}), []);
});

test('the store keeps the entries written last', () => {
    let list = [];
    for (let i = 0; i < MAX_LABEL_ENTRIES + 3; i++)
        list = withLabel(list, rec({id: i}), {name: `T${i}`});
    assert.equal(list.length, MAX_LABEL_ENTRIES);
    assert.equal(list[0].name, 'T3');
});

test('a window shows its name, else its title, else its terminal', () => {
    assert.equal(terminalLabel(rec(), {name: 'Build'}), 'Build');
    assert.equal(terminalLabel(rec(), null), 'demo: ~/src');
    assert.equal(terminalLabel(rec({title: '', app: 'kgx'}), null),
        'Console');
});

test('the list is sorted by workspace, then id, never by focus', () => {
    const palette = [{name: 'Blue', color: '#62a0ea', extra: 1}];
    const out = terminalsList([
        rec({id: 9, workspace: 1, focused: true}),
        rec({id: 4, workspace: null, app: 'kgx', title: ''}),
        rec({id: 12, workspace: 0}),
        rec({id: 7, workspace: 0, monitorIndex: 1}),
    ], new Map([[7, {name: 'Build', color: '#62a0ea'}]]), palette);
    assert.deepEqual(out.palette, [{name: 'Blue', color: '#62a0ea'}]);
    assert.deepEqual(out.terminals.map(t => t.id), ['7', '12', '9', '4']);
    assert.deepEqual(out.terminals[0], {id: '7', app: 'ptyxis',
        app_name: 'Ptyxis', title: 'demo: ~/src', name: 'Build',
        label: 'Build', color: '#62a0ea', workspace: 0, monitor: 1,
        focused: false});
    assert.equal(out.terminals[2].focused, true);
    assert.deepEqual([out.terminals[3].label, out.terminals[3].workspace],
        ['Console', null]);
});
