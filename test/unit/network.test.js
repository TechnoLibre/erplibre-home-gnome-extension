import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fake, makeSettings, settle} from './gjs-fake.js';
import {resetProgramNotices} from '../../lib/programs.js';
import {parseNmapOG, deriveCidrFromIpRoute, expandCidrV4Slash24,
    scanNmapGjs, scanNcGjs, isValidCidrV4} from '../../lib/network.js';

// After gjs-fake.js: the indicator imports gi:// modules statically.
const {indicatorDescriptor} = await import('../../indicators/network.js');

const nmapFx = readFileSync(
    new URL('../fixtures/nmap-oG.txt', import.meta.url), 'utf8');
const routeFx = readFileSync(
    new URL('../fixtures/ip-route.json', import.meta.url), 'utf8');

test('parseNmapOG extracts hosts with port 22 open', () => {
    const hosts = parseNmapOG(nmapFx);
    assert.deepEqual(hosts.map(h => h.ip).sort(),
        ['192.168.1.10', '192.168.1.42']);
});

test('parseNmapOG empty input', () => {
    assert.deepEqual(parseNmapOG(''), []);
});

test('deriveCidrFromIpRoute returns /24 of default-gateway iface', () => {
    assert.equal(deriveCidrFromIpRoute(routeFx), '192.168.1.0/24');
});

test('deriveCidrFromIpRoute returns null when no default route', () => {
    const noDefault = JSON.stringify(
        [{dst: '10.0.0.0/8', dev: 'eth0', prefsrc: '10.0.0.5'}]);
    assert.equal(deriveCidrFromIpRoute(noDefault), null);
});

test('expandCidrV4Slash24 returns 256 addresses', () => {
    const ips = expandCidrV4Slash24('192.168.1.0/24');
    assert.equal(ips.length, 256);
    assert.equal(ips[0], '192.168.1.0');
    assert.equal(ips[255], '192.168.1.255');
});

test('expandCidrV4Slash24 rejects non-/24', () => {
    assert.throws(() => expandCidrV4Slash24('10.0.0.0/16'), /only \/24/);
});

test('scanNmapGjs runs nmap -p22 --open -oG - on the range', async () => {
    fake.reset();
    fake.onSpawn = () => ({stdout: nmapFx});
    const {hosts, error} = await scanNmapGjs('192.168.1.0/24', null);
    assert.deepEqual(fake.spawned.map(s => s.argv),
        [['nmap', '-p22', '--open', '-oG', '-', '192.168.1.0/24']]);
    assert.equal(error, null);
    assert.deepEqual(hosts.map(h => h.ip).sort(),
        ['192.168.1.10', '192.168.1.42']);
});

test('scanNcGjs probes port 22 of each /24 address with nc', async () => {
    fake.reset();
    fake.onSpawn = argv => ({exit: argv[3] === '10.4.4.7' ? 0 : 1});
    const {hosts} = await scanNcGjs('10.4.4.0/24', null);
    assert.equal(fake.spawned.length, 256);
    assert.deepEqual(fake.spawned[0].argv,
        ['nc', '-z', '-w1', '10.4.4.0', '22']);
    assert.deepEqual(fake.spawned[255].argv,
        ['nc', '-z', '-w1', '10.4.4.255', '22']);
    assert.deepEqual(hosts.map(({ip, port22}) => ({ip, port22})),
        [{ip: '10.4.4.7', port22: true}]);
    assert.ok(Number.isInteger(hosts[0].latencyMs) &&
        hosts[0].latencyMs >= 0, 'the probe time is kept');
});

function networkIndicator(overrides = {}) {
    const settings = makeSettings({'network-cidrs': ['10.4.4.0/24'],
        ...overrides});
    return indicatorDescriptor.ctor({
        extension: {getSettings: () => settings}, openPrefs() {}});
}

function scanners() {
    return fake.spawned.map(s => s.argv[0])
        .filter(p => p === 'nmap' || p === 'nc')
        .filter((p, i, all) => all.indexOf(p) === i);
}

test('the scan uses nmap when enabled and on PATH, else nc', async () => {
    const cases = [
        [true, ['nmap'], ['nmap']],
        [true, ['nc'], ['nc']],
        [false, ['nmap', 'nc'], ['nc']],
    ];
    for (const [useNmap, programs, expected] of cases) {
        fake.reset();
        fake.programs = programs;
        const ind = networkIndicator({'network-use-nmap': useNmap});
        await ind._startScan();
        assert.deepEqual(scanners(), expected, `${useNmap} ${programs}`);
    }
});

/** The item labelled `label` in `menu`, searched through sub-menus. */
function item(menu, label) {
    for (const it of menu.items) {
        if (it.text === label) return it;
        const found = it.menu ? item(it.menu, label) : null;
        if (found) return found;
    }
    return null;
}

function sshCommands() {
    return fake.spawned.filter(s => s.argv[0] === 'gnome-terminal')
        .map(s => s.argv);
}

const terminal = command => ['gnome-terminal',
    `--working-directory=${fake.env.HOME}`, '--', 'bash', '-lc',
    `${command}; exec bash`];

test('SSH terminal on a configured host runs ssh <alias>', async () => {
    fake.reset();
    fake.programs = ['gnome-terminal'];
    mkdirSync(join(fake.env.HOME, '.ssh'));
    writeFileSync(join(fake.env.HOME, '.ssh', 'config'),
        'Host gw\n    HostName 10.4.4.1\n    User admin\n');
    const ind = networkIndicator();
    item(item(ind.menu, 'gw').menu, 'SSH terminal').activate();
    await settle();
    assert.deepEqual(sshCommands(), [terminal('ssh gw')]);
});

test('the SSH terminal is the terminal-app of the settings', async () => {
    fake.reset();
    fake.programs = ['gnome-terminal', 'ptyxis'];
    mkdirSync(join(fake.env.HOME, '.ssh'));
    writeFileSync(join(fake.env.HOME, '.ssh', 'config'),
        'Host gw\n    HostName 10.4.4.1\n');
    const ind = networkIndicator({'terminal-app': 'ptyxis'});
    item(item(ind.menu, 'gw').menu, 'SSH terminal').activate();
    await settle();
    assert.deepEqual(fake.spawned.map(s => s.argv), [['ptyxis',
        '--new-window', `--working-directory=${fake.env.HOME}`, '--', 'bash',
        '-lc', 'ssh gw; exec bash']]);
});

async function scannedIndicator(overrides) {
    fake.reset();
    fake.programs = ['gnome-terminal', 'nmap'];
    fake.onSpawn = argv => (argv[0] === 'nmap'
        ? {stdout: 'Host: 10.4.4.9 ()\tPorts: 22/open/tcp//ssh///\n'}
        : {});
    const ind = networkIndicator(overrides);
    await ind._startScan();
    item(item(ind.menu, '10.4.4.9 (10.4.4.9)').menu, 'SSH terminal')
        .activate();
    await settle();
    return sshCommands();
}

test('SSH terminal on a scanned host runs ssh <user>@<ip>', async () => {
    assert.deepEqual(await scannedIndicator({'network-ssh-user': 'ops'}),
        [terminal('ssh ops@10.4.4.9')]);
});

test('without network-ssh-user the scanned host gets $USER', async () => {
    assert.deepEqual(await scannedIndicator({'network-ssh-user': ''}),
        [terminal('ssh deckuser@10.4.4.9')]);
});

// ------------------------------------------ indicator: menu and scans

const sshFx = readFileSync(
    new URL('../fixtures/ssh-config.txt', import.meta.url), 'utf8');

function withSshConfig(text = sshFx) {
    mkdirSync(join(fake.env.HOME, '.ssh'), {recursive: true});
    writeFileSync(join(fake.env.HOME, '.ssh', 'config'), text);
}

const texts = menu => menu.items.map(i => i.text);

/** nmap answers `hosts` (one 22/open line each) for every range. */
function nmapAnswers(hosts, extra = {}) {
    fake.programs = ['gnome-terminal', 'nmap'];
    fake.onSpawn = argv => (argv[0] === 'nmap' ? {...extra, stdout: hosts
        .map(ip => `Host: ${ip} ()\tPorts: 22/open/tcp//ssh///\n`).join('')}
        : {});
}

test('wildcard Host stanzas are left out of Configured', () => {
    fake.reset();
    withSshConfig();
    const ind = networkIndicator();
    assert.ok(texts(ind.menu).includes('— Configured (2) —'));
    assert.ok(item(ind.menu, 'gateway'));
    assert.ok(item(ind.menu, 'dev-1'));
    assert.equal(item(ind.menu, 'dev-*'), null);
    assert.equal(item(ind.menu, '*'), null);
});

test('Configured shows only with network-read-ssh-config on', () => {
    fake.reset();
    withSshConfig();
    const ind = networkIndicator({'network-read-ssh-config': false});
    assert.ok(!texts(ind.menu).some(t => t.startsWith('— Configured')));
    assert.equal(item(ind.menu, 'gateway'), null);
    ind._settings.set_boolean('network-read-ssh-config', true);
    assert.ok(texts(ind.menu).includes('— Configured (2) —'));
});

test('Copy hostname and Copy IP copy the name and the address',
    async () => {
        fake.reset();
        withSshConfig();
        nmapAnswers(['10.4.4.9']);
        const ind = networkIndicator();
        item(item(ind.menu, 'gateway').menu, 'Copy hostname').activate();
        await ind._startScan();
        item(item(ind.menu, '10.4.4.9 (10.4.4.9)').menu, 'Copy IP')
            .activate();
        assert.deepEqual(fake.clipboard, ['192.168.1.1', '10.4.4.9']);
    });

test('Open Files opens sftp://alias, or sftp://user@ip once scanned',
    async () => {
        for (const [user, expected] of [['ops', 'ops'], ['', 'deckuser']]) {
            fake.reset();
            withSshConfig();
            nmapAnswers(['10.4.4.9']);
            const ind = networkIndicator({'network-ssh-user': user});
            await ind._startScan();
            item(item(ind.menu, 'gateway').menu, 'Open Files (sftp://)')
                .activate();
            item(item(ind.menu, '10.4.4.9 (10.4.4.9)').menu,
                'Open Files (sftp://)').activate();
            await settle();
            assert.deepEqual(fake.spawned.map(s => s.argv)
                .filter(a => a[0] === 'xdg-open'),
            [['xdg-open', 'sftp://gateway'],
                ['xdg-open', `sftp://${expected}@10.4.4.9`]], user);
        }
    });

test('Show details opens a dialog: hostname, latency, ports', async () => {
    fake.reset();
    fake.onSpawn = argv => {
        if (argv[0] === 'nc') return {exit: argv[3] === '10.4.4.7' ? 0 : 1};
        if (argv[0] === '__sync__' && argv[1] === 'getent hosts 10.4.4.7')
            return {stdout: '10.4.4.7       box.lan\n'};
        return {};
    };
    fake.programs = ['nc'];
    const ind = networkIndicator({'network-use-nmap': false});
    await ind._startScan();
    item(item(ind.menu, 'box.lan (10.4.4.7)').menu, 'Show details')
        .activate();
    assert.deepEqual(fake.notified, []);
    const dialog = fake.dialogs.at(-1);
    assert.equal(dialog.opened, true);
    const rows = Object.fromEntries(dialog._rows);
    assert.equal(rows.Hostname, 'box.lan');
    assert.equal(rows.IP, '10.4.4.7');
    assert.match(rows.Latency, /^\d+ ms$/);
    assert.equal(rows.Ports, '22/tcp open');
    dialog.buttons[0].action();
    assert.equal(dialog.closed, true);

    // A configured host shows its fields the same way.
    withSshConfig();
    ind._rebuildMenu();
    item(item(ind.menu, 'dev-1').menu, 'Show details').activate();
    assert.deepEqual(fake.dialogs.at(-1)._rows, [['HostName', '10.0.0.10'],
        ['Port', '2222'], ['IdentityFile', '~/.ssh/id_dev1']]);
    assert.deepEqual(fake.notified, []);
});

test('every range of network-cidrs is scanned', async () => {
    fake.reset();
    nmapAnswers([]);
    fake.onSpawn = argv => (argv[0] === 'nmap'
        ? {stdout: `Host: ${argv[5].replace('0/24', '9')} ()\t`
            + 'Ports: 22/open/tcp//ssh///\n'} : {});
    const ind = networkIndicator(
        {'network-cidrs': ['10.4.4.0/24', '10.5.5.0/24']});
    await ind._startScan();
    assert.deepEqual(fake.spawned.filter(s => s.argv[0] === 'nmap')
        .map(s => s.argv.at(-1)), ['10.4.4.0/24', '10.5.5.0/24']);
    assert.ok(item(ind.menu, '10.4.4.9 (10.4.4.9)'));
    assert.ok(item(ind.menu, '10.5.5.9 (10.5.5.9)'));
    assert.match(ind.menu.items[0].text,
        /^Subnet: 10\.4\.4\.0\/24, 10\.5\.5\.0\/24 · last scan /);
});

/** The nmap runs so far: one per range scanned. */
function nmapRuns() {
    return fake.spawned.filter(s => s.argv[0] === 'nmap').length;
}

/** Opens the menu of `ind` and lets the scan it may start finish. */
async function openMenu(ind) {
    ind.menu.emit('open-state-changed', true);
    await settle();
}

/** Moves the end of the last scan of `ind` `sec` seconds back. */
function ageLastScan(ind, sec) {
    ind._scanResult.lastScan -= sec * 1000;
}

test('the first opening of the menu starts a scan', async () => {
    fake.reset();
    nmapAnswers(['10.4.4.9']);
    const ind = networkIndicator();
    ind.menu.emit('open-state-changed', false);
    assert.deepEqual(scanners(), []);
    await openMenu(ind);
    assert.deepEqual(scanners(), ['nmap']);
    assert.ok(item(ind.menu, '10.4.4.9 (10.4.4.9)'));
});

test('an opening within the hour starts no scan and keeps the results',
    async () => {
        fake.reset();
        nmapAnswers(['10.4.4.9']);
        const ind = networkIndicator();
        await openMenu(ind);
        ageLastScan(ind, 3599);
        await openMenu(ind);
        assert.equal(nmapRuns(), 1);
        assert.ok(item(ind.menu, '10.4.4.9 (10.4.4.9)'));
        assert.match(ind.menu.items[0].text,
            /^Subnet: 10\.4\.4\.0\/24 · last scan /,
            'the header keeps the subnet and the time of the last scan');
        assert.equal(ind.menu.items[1].text, '🔄 Refresh scan');
    });

test('an opening within the hour shows a Host added to ~/.ssh/config',
    async () => {
        fake.reset();
        nmapAnswers(['10.4.4.9']);
        withSshConfig('Host gw\n    HostName 10.4.4.1\n');
        const ind = networkIndicator();
        await openMenu(ind);
        assert.ok(texts(ind.menu).includes('— Configured (1) —'));
        withSshConfig('Host gw\n    HostName 10.4.4.1\n'
            + 'Host db\n    HostName 10.4.4.2\n');
        ageLastScan(ind, 60);
        await openMenu(ind);
        assert.equal(nmapRuns(), 1, 'no second scan within the hour');
        assert.ok(texts(ind.menu).includes('— Configured (2) —'));
        assert.ok(item(ind.menu, '10.4.4.9 (10.4.4.9)'),
            'the kept scan results stay');
    });

test('an opening an hour after the last scan starts one', async () => {
    fake.reset();
    nmapAnswers(['10.4.4.9']);
    const ind = networkIndicator();
    await openMenu(ind);
    ageLastScan(ind, 3600);
    await openMenu(ind);
    assert.equal(nmapRuns(), 2);
});

test('network-open-scan-age-sec bounds the age; 0 scans on every open',
    async () => {
        fake.reset();
        nmapAnswers([]);
        const ind = networkIndicator({'network-open-scan-age-sec': 60});
        await openMenu(ind);
        ageLastScan(ind, 60);
        await openMenu(ind);
        assert.equal(nmapRuns(), 2);
        ind._settings.set_int('network-open-scan-age-sec', 0);
        await openMenu(ind);
        assert.equal(nmapRuns(), 3);
    });

test('Refresh scan scans even within the hour', async () => {
    fake.reset();
    nmapAnswers(['10.4.4.9']);
    const ind = networkIndicator();
    await openMenu(ind);
    item(ind.menu, '🔄 Refresh scan').activate();
    await settle();
    assert.equal(nmapRuns(), 2);
});

test('after a scan that found no network, an opening tries again',
    async () => {
        fake.reset();
        fake.programs = ['nmap'];
        let route = '[]';
        fake.onSpawn = argv => (argv[0] === '__sync__' &&
            argv[1] === 'ip -4 -j route' ? {stdout: route} : {});
        const ind = networkIndicator({'network-cidrs': []});
        await openMenu(ind);
        assert.equal(ind.menu.items[0].text, '(no network detected)');
        route = routeFx;
        await openMenu(ind);
        assert.equal(nmapRuns(), 1);
        assert.match(ind.menu.items[0].text, /^Subnet: 192\.168\.1\.0\/24/);
    });

test('an opening during a scan starts no second one', async () => {
    fake.reset();
    nmapAnswers(['10.4.4.9'], {hang: true});
    const ind = networkIndicator();
    await openMenu(ind);
    await openMenu(ind);
    item(ind.menu, '🔄 Scanning…').activate();
    await settle();
    assert.equal(nmapRuns(), 1);
    ind.destroy();
});

test('the header shows the subnet, the last scan and the scanning state',
    async () => {
        fake.reset();
        nmapAnswers(['10.4.4.9'], {hang: true});
        const ind = networkIndicator();
        assert.equal(ind.menu.items[0].text,
            'Subnet: ? · last scan never');
        assert.equal(ind.menu.items[1].text, '🔄 Refresh scan');
        const scan = ind._startScan();
        await settle();
        assert.equal(ind.menu.items[1].text, '🔄 Scanning…');
        ind._cancellable.cancel();
        await scan;
        assert.equal(ind.menu.items[1].text, '🔄 Refresh scan');
        fake.onSpawn = argv => (argv[0] === 'nmap' ? {stdout: ''} : {});
        await ind._startScan();
        assert.match(ind.menu.items[0].text,
            /^Subnet: 10\.4\.4\.0\/24 · last scan \S/);
        assert.doesNotMatch(ind.menu.items[0].text, /never/);
    });

test('network-auto-refresh-sec registers a timer that rescans', async () => {
    fake.reset();
    nmapAnswers([]);
    const ind = networkIndicator();
    assert.deepEqual(fake.timeouts.filter(t => !t.removed && t.ms === 60000),
        []);
    ind._settings.set_int('network-auto-refresh-sec', 60);
    const timer = fake.timeouts.find(t => !t.removed && t.ms === 60000);
    assert.ok(timer, 'a 60 s timer');
    assert.equal(timer.fn(), true, 'it repeats');
    await settle();
    assert.deepEqual(scanners(), ['nmap']);
    ind._settings.set_int('network-auto-refresh-sec', 0);
    assert.equal(timer.removed, true);
});

test('one scan at a time; destroy cancels the running one', async () => {
    fake.reset();
    nmapAnswers(['10.4.4.9'], {hang: true});
    const ind = networkIndicator();
    const scan = ind._startScan();
    await settle();
    await ind._startScan();
    await settle();
    assert.equal(fake.spawned.filter(s => s.argv[0] === 'nmap').length, 1);
    ind.destroy();
    await scan;
    assert.equal(fake.spawned.find(s => s.argv[0] === 'nmap').killed, true);
    assert.equal(ind.destroyed, true);
});

test('with no network the menu says so, without a notification',
    async () => {
        fake.reset();
        fake.programs = ['nmap'];
        fake.onSpawn = argv => (argv[0] === '__sync__' &&
            argv[1] === 'ip -4 -j route' ? {stdout: '[]'} : {});
        const ind = networkIndicator({'network-cidrs': []});
        await ind._startScan();
        assert.deepEqual(fake.notified, []);
        assert.equal(ind.menu.items[0].text, '(no network detected)');
        assert.deepEqual(scanners(), []);

        fake.onSpawn = argv => (argv[0] === '__sync__' &&
            argv[1] === 'ip -4 -j route' ? {stdout: routeFx} : {});
        await ind._startScan();
        assert.match(ind.menu.items[0].text, /^Subnet: 192\.168\.1\.0\/24 · /);
    });

test('a scan longer than 30 s is killed, notified, its hosts kept',
    async () => {
        fake.reset();
        nmapAnswers(['10.4.4.9'], {hang: true});
        const ind = networkIndicator();
        const scan = ind._startScan();
        await settle();
        const limit = fake.timeouts.find(t => t.ms === 30000);
        assert.ok(limit, 'a 30 s limit is set');
        limit.fn();
        await scan;
        assert.equal(fake.spawned.find(s => s.argv[0] === 'nmap').killed,
            true);
        assert.equal(fake.notified.length, 1);
        assert.match(fake.notified[0][1], /10\.4\.4\.0\/24.*30 s/);
        assert.ok(item(ind.menu, '10.4.4.9 (10.4.4.9)'), 'partial result');
    });

test('a finished scan removes its 30 s limit', async () => {
    fake.reset();
    const {hosts} = await scanNmapGjs('10.4.4.0/24', null);
    assert.deepEqual(hosts, []);
    assert.deepEqual(fake.timeouts.map(t => [t.ms, t.removed]),
        [[30000, true]]);
});

test('isValidCidrV4 accepts a.b.c.d/n only', () => {
    for (const ok of ['10.0.0.0/24', '192.168.1.0/16', '0.0.0.0/0',
        '10.1.2.3/32'])
        assert.equal(isValidCidrV4(ok), true, ok);
    for (const bad of ['', '10.0.0.0', '10.0.0.0/33', '256.0.0.0/24',
        '10.0.0/24', 'fe80::/64', '10.0.0.0/24; rm -rf ~', ' 10.0.0.0/24'])
        assert.equal(isValidCidrV4(bad), false, bad);
});

test('an invalid range is skipped with a notification', async () => {
    for (const useNmap of [true, false]) {
        fake.reset();
        fake.programs = ['nmap', 'nc'];
        fake.onSpawn = argv => (argv[0] === 'nc' ? {exit: 1} : {});
        const ind = networkIndicator({'network-use-nmap': useNmap,
            'network-cidrs': ['10.4.4.0/33', '10.5.5.0/24']});
        await ind._startScan();
        const ranges = fake.spawned.filter(s => s.argv[0] === 'nmap')
            .map(s => s.argv.at(-1));
        assert.deepEqual(ranges, useNmap ? ['10.5.5.0/24'] : [],
            String(useNmap));
        if (!useNmap) {
            assert.equal(fake.spawned.filter(s => s.argv[0] === 'nc')
                .length, 256);
        }
        assert.deepEqual(fake.notified.map(n => n[1]),
            ['Invalid range 10.4.4.0/33: skipped'], String(useNmap));
        assert.match(ind.menu.items[0].text, /^Subnet: 10\.5\.5\.0\/24 · /);
    }
});

test('without a terminal SSH terminal notifies', async () => {
    fake.reset();
    withSshConfig();
    const ind = networkIndicator();
    item(item(ind.menu, 'gateway').menu, 'SSH terminal').activate();
    await settle();
    assert.deepEqual(fake.spawned.filter(s => s.argv[0] !== '__sync__'), []);
    assert.equal(fake.notified.length, 1);
    assert.match(fake.notified[0][1], /No terminal found/);
});

test('without nmap nor nc the scan notifies once and runs nothing',
    async () => {
        fake.reset();
        resetProgramNotices();
        const ind = networkIndicator();
        await ind._startScan();
        await ind._startScan();
        assert.deepEqual(scanners(), []);
        assert.equal(fake.notified.length, 1);
        assert.match(fake.notified[0][1], /Neither nmap nor nc/);
    });
