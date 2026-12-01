// lib/terminal-probe.js on an in-memory `io`: the shells of each terminal
// process, their memory, and the DRM topology.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fake} from './gjs-fake.js';
import {isSameProcess, makeGioIo, mapLimit, namePciCards, probeDrm,
    probeTerminals, scanProcesses} from '../../lib/terminal-probe.js';
import {MiB, SCOPE, edid, memoryIo, stat, terminalFiles}
    from './terminal-fixtures.js';
import {mkdirSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

test('mapLimit keeps the input order', async () => {
    const out = await mapLimit([3, 1, 2], 2, async x => x * 10);
    assert.deepEqual(out, [30, 10, 20]);
    assert.deepEqual(await mapLimit([], 4, async x => x), []);
});

test('scanProcesses reads every numeric /proc entry', async () => {
    const {files, links} = terminalFiles();
    const table = await scanProcesses(memoryIo(files, links));
    assert.deepEqual([...table.keys()].sort((a, b) => a - b),
        [400, 410, 501, 502, 600, 601, 720]);
});

test('each terminal process lists its shells with their memory',
    async () => {
        const {files, links} = terminalFiles();
        const apps = await probeTerminals({uiPids: [400, 600, 400, 999],
            io: memoryIo(files, links)});
        // RssAnon of the terminal plus its agent (165 + 5 MiB); VmRSS,
        // shared file pages included, is not read.
        assert.deepEqual(apps.map(a => [a.pid, a.comm, a.agents, a.anonBytes]),
            [[400, 'ptyxis', [410], 170 * MiB], [600, 'kgx', [], 90 * MiB]]);
        const [a, b] = apps[0].tabs;
        // The cache is memory.stat's `file`, its `shmem` already inside.
        assert.deepEqual(a, {pid: 501, ppid: 410, comm: 'bash', start: 1000,
            cwd: '/home/u/proj', fg: {idle: true, comm: null}, scope: SCOPE,
            mem: {bytes: 40 * MiB, cacheBytes: 4 * MiB, approx: false,
                source: 'cgroup'}});
        // Out of a per-tab scope: RssAnon of the shell and of vim, approximate.
        assert.deepEqual(b.mem, {bytes: 16 * MiB, cacheBytes: null,
            approx: true, source: 'proctree'});
        assert.deepEqual(b.fg, {idle: false, comm: 'vim'});
        assert.equal(b.scope, null);
        assert.equal(b.cwd, null);
        // No status readable at all: memory unknown.
        assert.equal(apps[1].tabs[0].mem, null);
        assert.equal(apps[1].tabs[0].cwd, '/tmp');
    });

test('a pid reused by another process fails isSameProcess', async () => {
    const io = memoryIo({'/proc/501/stat': stat(501, 'bash', 410, 501, 501)});
    assert.equal(await isSameProcess(io, 501, {comm: 'bash', ppid: 410}),
        true);
    assert.equal(await isSameProcess(io, 501, {comm: 'bash', ppid: 1}), false);
    assert.equal(await isSameProcess(io, 501, {comm: 'sh', ppid: 410}), false);
    assert.equal(await isSameProcess(io, 777, {comm: 'bash'}), false);
});

test('a new shell reusing the pid differs by its start time', async () => {
    // Same comm, same parent: only the start time tells them apart.
    const io = memoryIo({'/proc/501/stat':
        stat(501, 'bash', 410, 501, 501, 2000)});
    assert.equal(await isSameProcess(io, 501,
        {comm: 'bash', ppid: 410, start: 1000}), false);
    assert.equal(await isSameProcess(io, 501,
        {comm: 'bash', ppid: 410, start: 2000}), true);
});

function drmFiles() {
    const root = '/sys/class/drm';
    return {
        [`${root}/version`]: 'drm 1.1.0',
        [`${root}/card0/device/uevent`]:
            'DRIVER=exgpu\nPCI_ID=ABCD:0100\nPCI_SLOT_NAME=0000:00:02.0\n',
        [`${root}/card0-eDP-1/status`]: 'connected\n',
        [`${root}/card0-eDP-1/enabled`]: 'enabled\n',
        [`${root}/card0-eDP-1/edid`]: edid({vendor: 'TST', product: 1}),
        [`${root}/card0-DP-1/status`]: 'disconnected\n',
        [`${root}/card0-DP-1/enabled`]: 'disabled\n',
        [`${root}/card3/device/uevent`]: 'DRIVER=exusb\n',
        [`${root}/card3-DVI-I-1/status`]: 'connected\n',
        [`${root}/card3-DVI-I-1/enabled`]: 'enabled\n',
    };
}

test('probeDrm lists connectors, their EDID and their cards', async () => {
    const io = memoryIo(drmFiles());
    const {connectors, cards} = await probeDrm(io);
    const byName = Object.fromEntries(connectors.map(c =>
        [`${c.card}-${c.kernelConn}`, c]));
    assert.deepEqual(Object.keys(byName).sort(),
        ['card0-DP-1', 'card0-eDP-1', 'card3-DVI-I-1']);
    assert.equal(byName['card0-eDP-1'].edid.vendor, 'TST');
    assert.equal(byName['card0-DP-1'].edid, null);
    assert.equal(byName['card3-DVI-I-1'].edid, null);
    // A disconnected connector's EDID is not read.
    assert.ok(!io.calls.some(([, p]) => p.endsWith('card0-DP-1/edid')));
    assert.deepEqual(cards.card0, {card: 'card0', driver: 'exgpu',
        slot: '0000:00:02.0', pciId: {vendor: 'abcd', device: '0100'}});
    assert.deepEqual(cards.card3, {card: 'card3', driver: 'exusb', slot: null,
        pciId: null});
});

test('pci.ids is read once, then the cache answers', async () => {
    const cards = () => ({card0: {card: 'card0',
        pciId: {vendor: 'abcd', device: '0100'}}, card3: {card: 'card3'}});
    const io = memoryIo({'/ids': 'abcd  Example Graphics Inc.\n'
        + '\t0100  Example GPU 100\n'});
    const cache = new Map();
    const first = await namePciCards(io, cards(), cache, ['/missing', '/ids']);
    assert.equal(first.card0.deviceName, 'Example GPU 100');
    assert.equal(first.card0.vendorName, 'Example Graphics Inc.');
    assert.equal(first.card3.deviceName, undefined);
    const reads = io.calls.length;
    const again = await namePciCards(io, cards(), cache, ['/ids']);
    assert.equal(again.card0.deviceName, 'Example GPU 100');
    assert.equal(io.calls.length, reads);
});

test('the Gio io reads text, bytes, directories and links', async () => {
    fake.reset();
    const {default: Gio} = await import('gi://Gio');
    const dir = join(fake.root, 'probe');
    mkdirSync(dir);
    writeFileSync(join(dir, 'a'), 'hello');
    symlinkSync('/some/target', join(dir, 'l'));
    const io = makeGioIo(Gio, null);
    assert.equal(await io.readText(join(dir, 'a')), 'hello');
    assert.deepEqual([...await io.readBytes(join(dir, 'a'))],
        [...Buffer.from('hello')]);
    assert.equal(await io.readText(join(dir, 'missing')), null);
    assert.deepEqual((await io.listDir(dir)).sort(), ['a', 'l']);
    assert.equal(await io.listDir(join(dir, 'missing')), null);
    assert.equal(await io.readLink(join(dir, 'l')), '/some/target');
    assert.equal(await io.readLink(join(dir, 'a')), null);
});
