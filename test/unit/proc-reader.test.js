// lib/proc-reader.js: the parsers of /proc and cgroup v2 texts, on
// invented fixtures shaped like the kernel's.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {childrenOf, descendantsOf, foregroundOf, parseCgroupV2,
    parseMemoryStat, parseStat, parseStatusAnon,
    processTable, scopeKind, shellsOf} from '../../lib/proc-reader.js';

import {stat} from './terminal-fixtures.js';

test('parseStat reads the fields after the last parenthesis', () => {
    assert.deepEqual(parseStat(stat(501, 'bash', 400, 501, 777)),
        {pid: 501, comm: 'bash', state: 'S', ppid: 400, pgrp: 501,
            tpgid: 777, start: 1000});
    assert.equal(parseStat(stat(7, 'sh', 1, 7, -1, 98765)).start, 98765);
    // A line that stops before field 22 has no start time.
    assert.equal(parseStat('7 (sh) S 1 7 7 0 -1').start, null);
});

test('a comm holding spaces and parentheses stays whole', () => {
    const st = parseStat(stat(9, 'a) b (c)', 1, 9, -1));
    assert.equal(st.comm, 'a) b (c)');
    assert.equal(st.ppid, 1);
    assert.equal(st.tpgid, -1);
});

test('parseStat refuses what is not a stat line', () => {
    for (const bad of ['', 'garbage', '12 no parens', null, undefined])
        assert.equal(parseStat(bad), null, String(bad));
});

test('RssAnon in KiB, VmRSS ignored, null without it', () => {
    assert.equal(parseStatusAnon('Name:\tbash\nVmRSS:\t    9000 kB\n'
        + 'RssAnon:\t    5120 kB\nRssFile:\t    3880 kB\n'), 5120);
    assert.equal(parseStatusAnon('Name:\tbash\nVmRSS:\t    9000 kB\n'),
        null);
    assert.equal(parseStatusAnon('Name:\tkthreadd\n'), null);
    assert.equal(parseStatusAnon(null), null);
});

test('the cgroup v2 path skips the v1 lines of a hybrid host', () => {
    const text = '12:memory:/user.slice\n1:name=systemd:/x\n'
        + '0::/user.slice/app.slice/ptyxis-spawn-0a1b-2c3d.scope\n';
    assert.equal(parseCgroupV2(text),
        '/user.slice/app.slice/ptyxis-spawn-0a1b-2c3d.scope');
    assert.equal(parseCgroupV2('3:cpu:/x\n'), null);
    assert.equal(parseCgroupV2(null), null);
});

test('memory.stat gives anon and file in bytes, shmem inside file', () => {
    // The kernel's `shmem` is a part of `file`, never added to it.
    const text = 'anon 50331648\nfile 1073741824\nkernel 1200\nshmem 4096\n';
    assert.deepEqual(parseMemoryStat(text),
        {anon: 50331648, file: 1073741824});
    assert.deepEqual(parseMemoryStat('anon 10\n'), {anon: 10, file: 0});
    assert.equal(parseMemoryStat('file 10\n'), null);
});

test('only a per-tab scope is a tab scope', () => {
    assert.equal(scopeKind('/a/app.slice/ptyxis-spawn-0a1b-2c3d.scope'),
        'ptyxis');
    assert.equal(scopeKind('/a/app.slice/vte-spawn-0a1b-2c3d.scope'), 'vte');
    for (const other of ['/a/app.slice/app-gnome-x.scope',
        '/a/session.slice/dbus.service', '', null])
        assert.equal(scopeKind(other), null, String(other));
});

// A ptyxis process 400 with its agent 410 and two shells; a terminal
// process 600 with its shell as direct child, running `make` (700).
const table = processTable([
    stat(400, 'ptyxis', 1, 400, -1),
    stat(410, 'ptyxis-agent', 400, 400, -1),
    stat(501, 'bash', 410, 501, 501),
    stat(502, 'zsh', 410, 502, 720),
    stat(720, 'vim', 502, 720, 720),
    stat(600, 'gnome-terminal-', 1, 600, -1),
    stat(601, 'bash', 600, 601, 700),
    stat(700, 'make', 601, 700, 700),
    stat(701, 'cc1', 700, 700, 700),
    'not a stat line',
]);

test('processTable skips unreadable texts', () => {
    assert.equal(table.size, 9);
});

test('children and descendants', () => {
    assert.deepEqual(childrenOf(table, 410), [501, 502]);
    assert.deepEqual(descendantsOf(table, 601), [601, 700, 701]);
});

test('a ppid loop does not hang descendantsOf', () => {
    const loop = processTable([stat(5, 'a', 6, 5, -1), stat(6, 'b', 5, 6, -1)]);
    assert.deepEqual(descendantsOf(loop, 5), [5, 6]);
});

test('ptyxis shells are the children of its agent', () => {
    assert.deepEqual(shellsOf(table, 400), {agents: [410], shells: [501, 502]});
});

test('other terminals are the parent of their shells', () => {
    assert.deepEqual(shellsOf(table, 600), {agents: [], shells: [601]});
});

test('the foreground of a shell: idle, a command, or unknown', () => {
    assert.deepEqual(foregroundOf(table, 501), {idle: true, comm: null});
    assert.deepEqual(foregroundOf(table, 502), {idle: false, comm: 'vim'});
    assert.deepEqual(foregroundOf(table, 601), {idle: false, comm: 'make'});
    const gone = processTable([stat(9, 'bash', 1, 9, 12)]);
    assert.deepEqual(foregroundOf(gone, 9), {idle: false, comm: null});
    assert.equal(foregroundOf(table, 400), null);
    assert.equal(foregroundOf(table, 12345), null);
});
