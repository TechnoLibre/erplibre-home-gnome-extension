import {test, beforeEach, after} from 'node:test';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fake, makeSettings, settle} from './gjs-fake.js';
import {parseLsusbVerbose} from '../../lib/usb.js';
import {resetProgramNotices} from '../../lib/programs.js';

// After gjs-fake.js: these modules import gi:// modules statically.
const {deckRecord} = await import('../../lib/usb-watch.js');
const {indicatorDescriptor} = await import('../../indicators/device.js');

const lsusbFx = readFileSync(
    new URL('../fixtures/lsusb-elgato.txt', import.meta.url), 'utf8');

beforeEach(() => {
    fake.reset();
    resetProgramNotices();
});

/** An InventoryService stand-in: its decks, its rescans. */
function inventory(decks = []) {
    const handlers = [];
    return {
        list: decks,
        rescans: 0,
        decks() { return this.list.map(d => ({...d})); },
        rescan() { this.rescans++; },
        statuses: () => [],
        pendingConfig: () => null,
        connect(signal, cb) { handlers.push(cb); return handlers.length; },
        disconnect() {},
        emit() { for (const cb of handlers) cb(); },
    };
}

/** The decks of the lsusb fixture, as the inventory records them. */
function fixtureDecks(text = lsusbFx) {
    return parseLsusbVerbose(text).map(d => deckRecord({usbPath: null,
        productId: d.product_id, serial: d.serial, product: d.product,
        manufacturer: d.manufacturer, bus: d.bus, device: d.device}));
}

function device(inv = inventory(), overrides = {}) {
    const settings = makeSettings(overrides);
    fake.settings = settings;
    return indicatorDescriptor.ctor({
        extension: {getSettings: () => settings, path: fake.root},
        openPrefs() {}, inventory: inv});
}

const texts = menu => menu.items.map(i => i.text);

function item(menu, label) {
    for (const it of menu.items) {
        if (it.text === label) return it;
        const found = it.menu ? item(it.menu, label) : null;
        if (found) return found;
    }
    return null;
}

test('with no deck a non-clickable line says so', () => {
    const ind = device();
    const first = ind.menu.items[0];
    assert.equal(first.text, '(no Stream Deck found)');
    assert.equal(first.params.reactive, false);
    assert.deepEqual(first.handlers, {});
});

test('two identical decks are told apart by their serial', () => {
    const [xl] = fixtureDecks();
    const twin = {...xl, serial: 'SN-INVENTED-2', device: '012'};
    const ind = device(inventory([xl, twin]));
    const rows = ind.menu.items.filter(i => i.text.startsWith('Stream Deck'));
    assert.deepEqual(rows.map(r => r.text), [
        'Stream Deck XL (AL01K1A12345)', 'Stream Deck XL (SN-INVENTED-2)']);
});

test('Re-scan USB rescans the decks; a changed inventory rebuilds the menu',
    () => {
        const inv = inventory();
        const ind = device(inv);
        item(ind.menu, '🔄 Re-scan USB').activate();
        assert.equal(inv.rescans, 1);
        inv.list = fixtureDecks();
        inv.emit();
        assert.ok(item(ind.menu, 'Stream Deck Mini (AL02K9B98765)'));
    });

test('the indicator holds no timer, whatever device-auto-refresh-sec says',
    () => {
        const inv = inventory();
        const ind = device(inv, {'device-auto-refresh-sec': 30});
        fake.settings.set_int('device-auto-refresh-sec', 10);
        assert.deepEqual(fake.timeouts.filter(t => !t.removed), [],
            'no timer at start nor on a change of the key');
        assert.equal(inv.rescans, 0, 'no scan of its own');
        item(ind.menu, '🔄 Re-scan USB').activate();
        assert.equal(inv.rescans, 1, 'Re-scan USB still asks for one');
    });

test('without the unit, Restart deck program kills the pidfile PID, '
    + 'relaunches in 500 ms',
    async () => {
        const dir = join(fake.env.XDG_CACHE_HOME, 'erplibre-home');
        mkdirSync(dir, {recursive: true});
        writeFileSync(join(dir, 'controller.pid'), '4321\n');
        const ind = device(inventory(fixtureDecks()));
        // The entry sits at the top level, its label set after creation.
        ind.menu.items.find(i => i.label?.text === 'Restart deck program')
            .activate();
        await settle();
        assert.deepEqual(fake.spawned.map(s => s.argv), [['kill', '4321']]);
        const relaunch = fake.timeouts.filter(t => t.ms === 500);
        assert.equal(relaunch.length, 1);
        assert.deepEqual(fake.notified, [], 'nothing relaunched yet');
        assert.equal(relaunch[0].fn(), false, 'once');
        // No .venv.streamdeck in this checkout: the relaunch says so.
        assert.equal(fake.notified.length, 1);
        assert.match(fake.notified[0][1], /not installed/);
    });

test('Status opens a dialog with the deck\'s bus, device and serial', () => {
    const ind = device(inventory(fixtureDecks()));
    item(item(ind.menu, 'Stream Deck XL (AL01K1A12345)').menu, 'Status')
        .activate();
    assert.deepEqual(fake.notified, []);
    const dialog = fake.dialogs.at(-1);
    assert.equal(dialog.opened, true);
    assert.deepEqual(Object.fromEntries(dialog._rows), {
        Product: 'Stream Deck XL', Bus: '003', Device: '010',
        Vendor: 'Elgato', Serial: 'AL01K1A12345'});
});

test('Show details opens the whole lsusb -v output in a dialog',
    async () => {
        fake.programs = ['lsusb'];
        const long = `${lsusbFx}${'  extra line\n'.repeat(200)}`;
        fake.onSpawn = argv => (argv[0] === 'lsusb' ? {stdout: long} : {});
        const ind = device(inventory(fixtureDecks()));
        item(item(ind.menu, 'Stream Deck XL (AL01K1A12345)').menu,
            'Show details').activate();
        await settle();
        assert.deepEqual(fake.spawned.map(s => s.argv),
            [['lsusb', '-s', '003:010', '-v']]);
        assert.deepEqual(fake.notified, []);
        const dialog = fake.dialogs.at(-1);
        assert.equal(dialog.opened, true);
        assert.ok(long.length > 800);
        assert.equal(dialog._text, long);
    });

test('without lsusb, Show details asks once to install usbutils',
    async () => {
        const ind = device(inventory(fixtureDecks()));
        for (let i = 0; i < 2; i++) {
            item(item(ind.menu, 'Stream Deck XL (AL01K1A12345)').menu,
                'Show details').activate();
            await settle();
        }
        assert.deepEqual(fake.spawned, []);
        assert.equal(fake.dialogs.length, 0);
        assert.equal(fake.notified.length, 1);
        assert.match(fake.notified[0][1], /install usbutils/);
    });

// A checkout under fake.root: the extension at its usual place, the deck
// package, the version files; each repository top answers `head` to
// repoHeadArgv, any other directory fails as git does outside a repo.
function versionsCheckout({heads, loaded = null, odoo = true,
    contract = '1.13'}) {
    const root = fake.root;
    const ext = join(root, 'script/gnome-extension/erplibre_home');
    const pkg = join(root, 'script/stream_deck/deck/erplibre_streamdeck');
    mkdirSync(ext, {recursive: true});
    mkdirSync(pkg, {recursive: true});
    writeFileSync(join(pkg, '__init__.py'), 'CONTRACT_VERSION = "1.9"\n');
    writeFileSync(join(ext, 'CONTRACT.md'),
        `# Contract\n\n**Contract version: ${contract}**\n`);
    writeFileSync(join(root, '.erplibre-semver-version'), '1.8.0\n');
    if (odoo) writeFileSync(join(root, '.odoo-version'), '18.0\n');
    fake.onSpawn = argv => {
        if (argv[0] !== 'git') return {exit: 1};
        const sha = heads[argv[2]];
        return sha ? {stdout: `\n${sha}\n`} : {exit: 128};
    };
    const settings = makeSettings();
    fake.settings = settings;
    return indicatorDescriptor.ctor({
        extension: {getSettings: () => settings, path: ext,
            loadedCommit: () => loaded},
        openPrefs() {}, inventory: inventory()});
}

const SHA_DECK = 'd0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0';
const SHA_EXT = 'e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1';
const SHA_NEW = 'f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2';
const SHA_ROOT = 'a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3';

async function openVersions(ind) {
    ind.menu.emit('open-state-changed', true);
    await settle();
    return item(ind.menu, 'ℹ Versions').menu;
}

test('Versions sits just before Open prefs, read at each opening', async () => {
    const root = fake.root;
    const ind = versionsCheckout({loaded: SHA_EXT, heads: {
        [join(root, 'script/stream_deck/deck')]: SHA_DECK,
        [join(root, 'script/gnome-extension/erplibre_home')]: SHA_EXT,
        [root]: SHA_ROOT}});
    const top = texts(ind.menu);
    assert.equal(top.indexOf('ℹ Versions') + 1, top.indexOf('⚙ Open prefs'));
    assert.deepEqual(fake.spawned, [], 'nothing read before an opening');
    const sub = await openVersions(ind);
    assert.deepEqual(texts(sub), [
        'Stream Deck program  not running',
        'Stream Deck clone  v1.9.d0d0d0d',
        'ERPLibre Home extension  v1.15.e1e1e1e',
        'ERPLibre  v1.8.0.a3a3a3a',
        'Odoo  v18.0',
        'GNOME Shell  v48.0',
        'Copy all',
    ]);
    assert.ok(fake.spawned.every(s => s.argv[0] === 'git' &&
        s.argv.includes('--show-prefix')), 'only git rev-parse spawned');
    assert.deepEqual(fake.timeouts, [], 'no timer');
});

test('a Versions row copies its line, Copy all every line', async () => {
    const root = fake.root;
    const ind = versionsCheckout({odoo: false, loaded: SHA_EXT, heads: {
        [join(root, 'script/gnome-extension/erplibre_home')]: SHA_EXT}});
    const sub = await openVersions(ind);
    assert.deepEqual(texts(sub), [
        'Stream Deck program  not running',
        'Stream Deck clone  v1.9',
        'ERPLibre Home extension  v1.15.e1e1e1e',
        'ERPLibre  v1.8.0',
        'GNOME Shell  v48.0',
        'Copy all',
    ], 'no commit without a repository, no Odoo without .odoo-version');
    item(sub, 'ERPLibre  v1.8.0').activate();
    item(sub, 'Copy all').activate();
    assert.deepEqual(fake.clipboard, ['ERPLibre  v1.8.0',
        texts(sub).slice(0, -1).join('\n')]);
});

test('a checkout moved past the loaded commit is shown as not loaded',
    async () => {
        const root = fake.root;
        const ind = versionsCheckout({loaded: SHA_EXT, heads: {
            [join(root, 'script/gnome-extension/erplibre_home')]: SHA_NEW}});
        const sub = await openVersions(ind);
        assert.ok(texts(sub).includes(
            'Extension checkout  v1.13.f2f2f2f — not loaded: hot reload or log out'));
        assert.ok(texts(sub).includes(
            'ERPLibre Home extension  v1.15.e1e1e1e'));
    });

// The deck program's record in the state directory, as the deck writes
// it at its start; `pid` defaults to a live process whose command line
// names the deck package (deckLikeProcess).
function deckRunning(record) {
    const dir = join(fake.env.XDG_STATE_HOME, 'erplibre-home');
    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, 'deck_running.json'), JSON.stringify({
        format: 1, contract: '1.9', commit: SHA_DECK, pid: deckProcess.pid,
        started_at: 1700000000.5, ...record}));
}

// A live process whose /proc/<pid>/cmdline holds `erplibre_streamdeck`,
// as a deck program's does; killed when the file's tests end.
const deckProcess = spawn(process.execPath,
    ['-e', 'setInterval(() => {}, 1000)', 'erplibre_streamdeck'],
    {stdio: 'ignore'});
after(() => deckProcess.kill());

test('the deck row gives the running deck, the clone when it differs',
    async () => {
        const root = fake.root;
        const heads = {[join(root, 'script/stream_deck/deck')]: SHA_DECK};
        deckRunning({});
        let sub = await openVersions(versionsCheckout({heads}));
        assert.deepEqual(texts(sub).slice(0, 2), [
            'Stream Deck program  v1.9.d0d0d0d',
            'ERPLibre Home extension  v1.15',
        ], 'the clone runs: one row');
        deckRunning({contract: '1.8', commit: SHA_NEW});
        sub = await openVersions(versionsCheckout({heads}));
        assert.deepEqual(texts(sub).slice(0, 2), [
            'Stream Deck program  v1.8.f2f2f2f',
            'Stream Deck clone  v1.9.d0d0d0d — not loaded: reload the deck',
        ]);
    });

test('a deck record whose pid is gone reads as not running', async () => {
    const root = fake.root;
    // Above any pid_max Linux allows: /proc has no such entry.
    deckRunning({pid: 999999999});
    const sub = await openVersions(versionsCheckout({heads: {
        [join(root, 'script/stream_deck/deck')]: SHA_DECK}}));
    assert.deepEqual(texts(sub).slice(0, 2), [
        'Stream Deck program  not running',
        'Stream Deck clone  v1.9.d0d0d0d',
    ]);
});

test('a deck record whose pid runs another program reads as not running',
    async () => {
        const root = fake.root;
        // The test runner itself: alive, its command line names no deck.
        deckRunning({pid: process.pid});
        const sub = await openVersions(versionsCheckout({heads: {
            [join(root, 'script/stream_deck/deck')]: SHA_DECK}}));
        assert.deepEqual(texts(sub).slice(0, 2), [
            'Stream Deck program  not running',
            'Stream Deck clone  v1.9.d0d0d0d',
        ]);
    });

test('a rebuild under an open menu keeps the Versions rows', async () => {
    const inv = inventory();
    const ind = versionsCheckout({heads: {}});
    ind._inventory = inv;
    await openVersions(ind);
    const before = texts(item(ind.menu, 'ℹ Versions').menu);
    ind._shown = null;
    ind._refresh();
    assert.deepEqual(texts(item(ind.menu, 'ℹ Versions').menu), before);
    assert.equal(before.at(-1), 'Copy all');
});
