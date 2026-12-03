// The device indicator's deck program entries on the fakes of gjs-fake.js:
// start or restart, hot reload of the deck code and of the extension.
import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fake, makeSettings, settle} from './gjs-fake.js';
import {DECK_UNIT, deckUnitPath, deckLockPath, reloadDeckArgv, deckMainArgv,
    catchesSighup, deckReloadPlan, deckMenuEntries, restartDeckArgv,
    deckJournalArgv, deckReloadOutcome, deckReloadNotice,
    DECK_RELOAD_READ_AT_MS} from '../../lib/deck-service.js';

const {setNgettext} = await import('../../lib/i18n.js');
// After gjs-fake.js: the indicator imports gi:// modules statically.
const {DeviceIndicator} = await import('../../indicators/device.js');
const {ControllerIndicator} = await import('../../indicators/controller.js');

beforeEach(() => fake.reset());

const DECK = {serial: 'SN-INVENTED-A', product: 'Stream Deck +',
    bus: '001', device: '002', vendor_name: 'Elgato'};

const HUP_ARGV = ['systemctl', '--user', 'kill', '--kill-who=main', '-s',
    'HUP', DECK_UNIT];
const RESTART_ARGV = ['systemctl', '--user', 'restart', DECK_UNIT];

// SigCgt of a process that catches SIGHUP (bit 0) and of one that does not.
const STATUS_HUP = 'Name:\tpython3\nSigIgn:\t0000000001001000\n' +
    'SigCgt:\t0000000180004003\n';
const STATUS_NO_HUP = 'Name:\tpython3\nSigIgn:\t0000000001001000\n' +
    'SigCgt:\t0000000180004002\n';

function inventory(decks) {
    return {decks: () => decks, statuses: () => [], connect: () => 1,
        disconnect() {}, rescan() {}};
}

function writeFile(p, text) {
    fs.mkdirSync(path.dirname(p), {recursive: true});
    fs.writeFileSync(p, text);
}

function installUnit() {
    writeFile(deckUnitPath(fake.env.XDG_CONFIG_HOME), '[Service]\n');
}

/**
 * The indicator over `decks`; `hotReload` is what the extension's
 * HotReload returns, its calls counted in `ext.reloads`.
 */
function indicator({decks = [], hotReload = 'reload@x'} = {}) {
    fake.settings = makeSettings();
    const ext = {reloads: 0, getSettings: () => fake.settings,
        path: fake.root,
        HotReload() { this.reloads++; return hotReload; }};
    const ind = new DeviceIndicator({extension: ext,
        inventory: inventory(decks), procDir: `${fake.root}/proc`});
    return {ind, ext};
}

/** The unit's show output: running with MainPID 4321, or `state`. */
function answerShow({state = 'active', pid = '4321'} = {}) {
    fake.onSpawn = argv => argv.includes('show')
        ? {stdout: `ActiveState=${state}\nSubState=running\nMainPID=${pid}\n`}
        : {};
}

/**
 * The unit running with MainPID 4321, and its journal since the signal:
 * `journal[i]` answers the i-th journal read, the last one those after.
 * null fails the command.
 */
function answerReload(journal) {
    let reads = 0;
    fake.onSpawn = argv => {
        if (argv.includes('show'))
            return {stdout: 'ActiveState=active\nSubState=running\n' +
                'MainPID=4321\n'};
        if (argv[0] === 'journalctl') {
            const text = journal[Math.min(reads++, journal.length - 1)];
            return text === null ? {exit: 1} : {stdout: text};
        }
        return {};
    };
}

/** The indicator's waits, resolved at once and recorded in `waits`. */
function instantWaits(ind) {
    const waits = [];
    ind._settle = ms => {
        waits.push(ms);
        return Promise.resolve();
    };
    return waits;
}

const journalReads = () => spawnedArgv().filter(a => a[0] === 'journalctl');

const item = (ind, text) => ind.menu.items.find(i =>
    (i.label?.text ?? i.text) === text);
const spawnedArgv = () => fake.spawned.map(r => r.argv);

// ---------------------------------------------------------------- pure

test('the deck code reload signals the unit main process with SIGHUP', () => {
    assert.deepEqual(reloadDeckArgv({unitExists: true}), HUP_ARGV);
    assert.equal(reloadDeckArgv({unitExists: false}), null);
    assert.deepEqual(deckMainArgv(), ['systemctl', '--user', 'show',
        '-p', 'ActiveState', '-p', 'SubState', '-p', 'MainPID', DECK_UNIT]);
});

test('the journal read starts at the signal, to the microsecond', () => {
    assert.deepEqual(deckJournalArgv(1700000000000042), ['journalctl',
        '--user', '-u', DECK_UNIT, '--since=@1700000000.000042', '-o', 'cat',
        '--no-pager', '-q']);
    assert.equal(deckJournalArgv(undefined)[4], '--since=@0.000000');
});

test('the reload outcome is the last answer the program journaled', () => {
    const P = '[erplibre-home] ';
    assert.equal(deckReloadOutcome(''), null);
    assert.equal(deckReloadOutcome(null), null);
    assert.equal(deckReloadOutcome(`${P}keymap: layout x, 8 keys named\n`),
        null);
    assert.deepEqual(deckReloadOutcome(
        `${P}SIGHUP: hot reload refused, old code kept: app.py: SyntaxError\n`),
    {kind: 'refused', problem: 'app.py: SyntaxError'});
    assert.deepEqual(deckReloadOutcome(
        `${P}SIGHUP: same files as the refused reload, old code kept\n`),
    {kind: 'refused', problem: null});
    assert.deepEqual(deckReloadOutcome(`${P}SIGHUP, reloading\n`),
        {kind: 'reloaded'});
    assert.deepEqual(deckReloadOutcome(`${P}SIGHUP, reloading\n` +
        'Traceback (most recent call last):\n' +
        `${P}start after a hot reload failed: deck dark, waiting\n`),
    {kind: 'start-failed'});
    // A reload by the program's own watcher is no answer to the signal.
    assert.equal(deckReloadOutcome(
        `${P}source changed: app.py, reloading\n`), null);
});

test('each reload outcome has its notice', () => {
    assert.equal(deckReloadNotice({kind: 'reloaded'}), 'Deck code reloaded');
    assert.equal(deckReloadNotice({kind: 'refused', problem: 'boom'}),
        'Hot reload refused, old code kept: boom');
    assert.match(deckReloadNotice({kind: 'refused', problem: null}),
        /files unchanged since the last refusal/);
    assert.match(deckReloadNotice({kind: 'start-failed'}),
        /failed to start/);
    assert.match(deckReloadNotice(null), /No answer from the deck program/);
});

test('SIGHUP is caught when bit 0 of SigCgt is set', () => {
    assert.equal(catchesSighup(STATUS_HUP), true);
    assert.equal(catchesSighup(STATUS_NO_HUP), false);
    assert.equal(catchesSighup('SigCgt:\t1\n'), true);
    assert.equal(catchesSighup(''), null);
    assert.equal(catchesSighup(null), null);
    assert.equal(catchesSighup('SigCgt:\tzz\n'), null);
});

test('the reload plan signals only a program that catches SIGHUP', () => {
    const props = {ActiveState: 'active', SubState: 'running',
        MainPID: '4321'};
    assert.deepEqual(deckReloadPlan({props, statusText: STATUS_HUP}),
        {kind: 'signal'});
    // Without a handler the signal kills it, and Restart=on-failure does
    // not bring back a program ended by SIGHUP.
    assert.deepEqual(deckReloadPlan({props, statusText: STATUS_NO_HUP}),
        {kind: 'restart'});
    assert.deepEqual(deckReloadPlan({props, statusText: ''}),
        {kind: 'restart'});
    // The controller catches SIGHUP and does not reload.
    assert.deepEqual(deckReloadPlan({props, statusText: STATUS_HUP,
        holder: {pid: '4321', program: 'controller'}}), {kind: 'restart'});
    assert.deepEqual(deckReloadPlan({props, statusText: STATUS_HUP,
        holder: {pid: '99', program: 'controller'}}), {kind: 'signal'});
    assert.deepEqual(deckReloadPlan({props, statusText: STATUS_HUP,
        holder: {pid: '4321', program: 'tiler'}}), {kind: 'signal'});
    for (const other of [{ActiveState: 'inactive', MainPID: '0'},
        {ActiveState: 'active', MainPID: '0'},
        {ActiveState: 'activating', SubState: 'auto-restart',
            MainPID: '4321'},
        {}])
        assert.deepEqual(deckReloadPlan({props: other,
            statusText: STATUS_HUP}), {kind: 'not-running'},
        JSON.stringify(other));
});

test('the menu entries follow the unit file, the pidfile and the state',
    () => {
        const running = {ActiveState: 'active', SubState: 'running'};
        const stopped = {ActiveState: 'inactive', SubState: 'dead'};
        const e = deckMenuEntries;
        assert.deepEqual(e({unitExists: false, pidfileExists: false}),
            {program: 'start', hotReload: false});
        assert.deepEqual(e({unitExists: false, pidfileExists: true}),
            {program: 'restart', hotReload: false});
        assert.deepEqual(e({unitExists: true, pidfileExists: false}),
            {program: 'restart', hotReload: false});
        assert.deepEqual(e({unitExists: true, pidfileExists: false,
            props: running}), {program: 'restart', hotReload: true});
        assert.deepEqual(e({unitExists: true, pidfileExists: false,
            props: stopped}), {program: 'start', hotReload: false});
        assert.deepEqual(e({unitExists: false, pidfileExists: false,
            props: running}), {program: 'start', hotReload: false});
    });

// ---------------------------------------------------------- indicator

test('with no deck, the menu holds the program and reload entries', () => {
    const {ind} = indicator();
    const texts = ind.menu.items.map(i => i.label?.text ?? i.text);
    for (const t of ['(no Stream Deck found)', 'Start deck program',
        'Reload deck code (hot reload)',
        'Reload GNOME extension (hot reload)', '🔄 Re-scan USB',
        '⚙ Open prefs'])
        assert.ok(texts.includes(t), t);
    assert.ok(texts.indexOf('Start deck program') <
        texts.indexOf('🔄 Re-scan USB'));
    // No unit: no deck code reload, and nothing spawned to build the menu.
    assert.equal(item(ind, 'Reload deck code (hot reload)').visible, false);
    assert.equal(fake.spawned.length, 0);
    ind.destroy();
});

test('a deck submenu keeps its status and details, not the program', () => {
    const {ind} = indicator({decks: [DECK]});
    const sub = ind.menu.items.find(i =>
        i.text === 'Stream Deck + (SN-INVENTED-A)');
    assert.deepEqual(sub.menu.items.map(i => i.text),
        ['Status', 'Show details']);
    assert.equal(ind.menu.items.filter(i =>
        i.label?.text === 'Start deck program').length, 1);
    ind.destroy();
});

test('with the unit, the opening reads its state for the entries',
    async () => {
        installUnit();
        answerShow();
        const {ind} = indicator({decks: [DECK]});
        const program = ind._programItem;
        assert.equal(program.label.text, 'Restart deck program');
        assert.equal(ind._deckReloadItem.visible, false, 'not read yet');
        ind.menu.emit('open-state-changed', true);
        await settle();
        // The opening also reads the Versions submenu, through git.
        const unitReads = () => spawnedArgv().filter(a => a[0] !== 'git');
        assert.deepEqual(unitReads(), [deckMainArgv()]);
        assert.equal(ind._deckReloadItem.visible, true);
        assert.equal(program.label.text, 'Restart deck program');
        answerShow({state: 'inactive', pid: '0'});
        ind.menu.emit('open-state-changed', true);
        await settle();
        assert.equal(ind._deckReloadItem.visible, false);
        assert.equal(program.label.text, 'Start deck program');
        // A closing reads nothing.
        const spawned = fake.spawned.length;
        ind.menu.emit('open-state-changed', false);
        await settle();
        assert.equal(unitReads().length, 2);
        assert.equal(fake.spawned.length, spawned);
        ind.destroy();
    });

test('the program entry restarts the unit, or starts it once stopped',
    async () => {
        installUnit();
        const {ind} = indicator();
        ind._programItem.activate();
        await settle();
        assert.deepEqual(spawnedArgv()[0], restartDeckArgv({unitExists: true}));
        answerShow({state: 'inactive', pid: '0'});
        ind.menu.emit('open-state-changed', true);
        await settle();
        fake.spawned = [];
        ind._programItem.activate();
        await settle();
        assert.deepEqual(spawnedArgv()[0],
            ['systemctl', '--user', 'start', DECK_UNIT]);
        ind.destroy();
    });

test('without the unit nor the venv, the program entry says so', async () => {
    const {ind} = indicator();
    ind._programItem.activate();
    await settle();
    assert.equal(fake.spawned.length, 0);
    assert.match(fake.notified.at(-1)[1], /is not installed/);
    ind.destroy();
});

test('the deck code reload sends SIGHUP to a program that catches it',
    async () => {
        installUnit();
        answerReload(['', '[erplibre-home] SIGHUP, reloading\n']);
        writeFile(`${fake.root}/proc/4321/status`, STATUS_HUP);
        const {ind} = indicator();
        const waits = instantWaits(ind);
        await ind._reloadDeck();
        assert.deepEqual(spawnedArgv().slice(0, 2),
            [deckMainArgv(), HUP_ARGV]);
        // No answer at the first read; the reload at the second is read
        // once more for a start failure, then confirmed.
        assert.equal(journalReads().length, 3);
        const at = DECK_RELOAD_READ_AT_MS;
        assert.deepEqual(waits, [at[0], at[1] - at[0], at[2] - at[1]]);
        assert.deepEqual(fake.notified.map(n => n[1]),
            ['Deck code reloaded']);
        ind.destroy();
    });

test('a deck code reload the program refuses says so', async () => {
    installUnit();
    answerReload(['[erplibre-home] SIGHUP: hot reload refused, old code ' +
        'kept: app.py: SyntaxError\n']);
    writeFile(`${fake.root}/proc/4321/status`, STATUS_HUP);
    const {ind} = indicator();
    instantWaits(ind);
    await ind._reloadDeck();
    assert.equal(journalReads().length, 1);
    assert.deepEqual(fake.notified.map(n => n[1]),
        ['Hot reload refused, old code kept: app.py: SyntaxError']);
    ind.destroy();
});

test('a reloaded deck code that fails to start says so', async () => {
    installUnit();
    answerReload(['[erplibre-home] SIGHUP, reloading\n',
        '[erplibre-home] SIGHUP, reloading\n[erplibre-home] start after ' +
        'a hot reload failed: deck dark\n']);
    writeFile(`${fake.root}/proc/4321/status`, STATUS_HUP);
    const {ind} = indicator();
    instantWaits(ind);
    await ind._reloadDeck();
    assert.equal(journalReads().length, 2);
    assert.match(fake.notified[0][1], /failed to start/);
    ind.destroy();
});

test('a deck code reload with no answer journaled says so', async () => {
    installUnit();
    answerReload([null]);
    writeFile(`${fake.root}/proc/4321/status`, STATUS_HUP);
    const {ind} = indicator();
    instantWaits(ind);
    await ind._reloadDeck();
    assert.equal(journalReads().length, DECK_RELOAD_READ_AT_MS.length);
    assert.match(fake.notified[0][1], /No answer from the deck program/);
    ind.destroy();
});

test('a failed SIGHUP reads no journal', async () => {
    installUnit();
    answerReload(['']);
    const base = fake.onSpawn;
    fake.onSpawn = (argv, r) => argv.includes('kill') ? {exit: 1}
        : base(argv, r);
    writeFile(`${fake.root}/proc/4321/status`, STATUS_HUP);
    const {ind} = indicator();
    instantWaits(ind);
    await ind._reloadDeck();
    assert.equal(journalReads().length, 0);
    assert.deepEqual(fake.notified.map(n => n[1]),
        ['Command failed: systemctl']);
    ind.destroy();
});

test('an unreadable unit state reloads nothing and says so', async () => {
    installUnit();
    fake.onSpawn = argv => argv.includes('show') ? {exit: 1} : {};
    writeFile(`${fake.root}/proc/4321/status`, STATUS_HUP);
    const {ind} = indicator();
    await ind._reloadDeck();
    assert.deepEqual(spawnedArgv(), [deckMainArgv()]);
    assert.match(fake.notified[0][1], /could not be read: nothing was/);
    assert.doesNotMatch(fake.notified[0][1], /not running/);
    ind.destroy();
});

test('a program without a SIGHUP handler is restarted, with a notice',
    async () => {
        installUnit();
        answerShow();
        writeFile(`${fake.root}/proc/4321/status`, STATUS_NO_HUP);
        const {ind} = indicator();
        await ind._reloadDeck();
        await settle();
        assert.deepEqual(spawnedArgv().slice(0, 2),
            [deckMainArgv(), RESTART_ARGV]);
        assert.ok(!spawnedArgv().some(a => a.includes('HUP')));
        assert.match(fake.notified[0][1], /has no hot reload/);
        ind.destroy();
    });

test('the controller holding the lock is restarted, not signalled',
    async () => {
        installUnit();
        answerShow();
        writeFile(`${fake.root}/proc/4321/status`, STATUS_HUP);
        writeFile(deckLockPath(fake.env.XDG_RUNTIME_DIR), '4321 controller\n');
        const {ind} = indicator();
        await ind._reloadDeck();
        await settle();
        assert.deepEqual(spawnedArgv()[1], RESTART_ARGV);
        ind.destroy();
    });

test('a deck code reload with no program running only says so', async () => {
    installUnit();
    answerShow({state: 'inactive', pid: '0'});
    const {ind} = indicator();
    await ind._reloadDeck();
    assert.deepEqual(spawnedArgv(), [deckMainArgv()]);
    assert.match(fake.notified[0][1], /not running/);
    ind.destroy();
});

test('the extension reload runs HotReload from an idle source', () => {
    const {ind, ext} = indicator();
    item(ind, 'Reload GNOME extension (hot reload)').activate();
    assert.equal(ext.reloads, 0, 'not inside the activate handler');
    const idle = fake.timeouts.filter(t => t.ms === 0);
    assert.equal(idle.length, 1);
    idle[0].fn();
    assert.equal(ext.reloads, 1);
    assert.deepEqual(fake.notified, []);
    ind.destroy();
});

test('a failed extension reload gives a notice', () => {
    const {ind, ext} = indicator({hotReload: ''});
    ind._reloadExtension();
    fake.timeouts.filter(t => t.ms === 0)[0].fn();
    assert.equal(ext.reloads, 1);
    assert.match(fake.notified[0][1], /could not be hot reloaded/);
    ind.destroy();
});

// --------------------------------------------------------------- i18n

test('the deck program entries have their translations', () => {
    const read = rel => fs.readFileSync(
        new URL(`../../${rel}`, import.meta.url), 'utf8');
    const fr = read('po/fr.po');
    const en = read('po/en.po');
    const pot = read('po/erplibre-home.pot');
    for (const [msgid, msgstr] of [
        ['Restart deck program', 'Redémarrer le programme du deck'],
        ['Start deck program', 'Démarrer le programme du deck'],
        ['Reload deck code (hot reload)',
            'Recharger le code du deck (à chaud)'],
        ['Reload GNOME extension (hot reload)',
            "Recharger l'extension GNOME (à chaud)"],
        ['The deck program is not running: nothing to reload',
            "Le programme du deck ne tourne pas : rien à recharger"],
        ['The running deck program has no hot reload: it is restarted ' +
            'instead',
        "Le programme du deck en cours n'a pas de rechargement à chaud : " +
            'il est redémarré à la place'],
        ['The extension could not be hot reloaded',
            "L'extension n'a pas pu être rechargée à chaud"],
        ['The state of the deck program could not be read: nothing was ' +
            'reloaded',
        "L'état du programme du deck n'a pas pu être lu : rien n'a été " +
            'rechargé'],
        ['Deck code reloaded', 'Code du deck rechargé'],
        ['Hot reload refused, old code kept:',
            "Rechargement à chaud refusé, l'ancien code est conservé :"],
        ['Hot reload refused again, files unchanged since the last ' +
            'refusal: old code kept',
        'Rechargement à chaud de nouveau refusé, fichiers inchangés depuis ' +
            "le dernier refus : l'ancien code est conservé"],
        ['The reloaded deck code failed to start: deck dark until the ' +
            'source is fixed, see the unit journal',
        "Le code du deck rechargé n'a pas démarré : deck éteint jusqu'à " +
            'la correction de la source, voir le journal de l\'unité'],
        ['No answer from the deck program to the hot reload: see the unit ' +
            'journal',
        "Aucune réponse du programme du deck au rechargement à chaud : " +
            "voir le journal de l'unité"],
    ]) {
        assert.ok(fr.includes(`msgid "${msgid}"\nmsgstr "${msgstr}"`), msgid);
        assert.ok(en.includes(`msgid "${msgid}"\nmsgstr "${msgid}"`), msgid);
        assert.ok(pot.includes(`msgid "${msgid}"\nmsgstr ""`), msgid);
    }
    for (const po of [fr, en, pot])
        assert.ok(!po.includes('msgid "Restart deck"\n'));
});

test('the tooltip counts the devices, singular for 0 and 1', () => {
    const tip = n => {
        const {ind} = indicator({decks: Array(n).fill(DECK)});
        const text = ind._tooltipText();
        ind.destroy();
        return text;
    };
    assert.deepEqual([0, 1, 2].map(tip),
        ['0 device', '1 device', '2 devices']);
    // A locale without a catalogue: gettext answers the msgids
    // by its own rule, the plural for 0; the singular stays.
    setNgettext((s, p, n) => (n !== 1 ? p : s));
    try {
        assert.deepEqual([0, 1, 2].map(tip),
            ['0 device', '1 device', '2 devices']);
    } finally {
        setNgettext(null);
    }
});

test('the controller tooltip counts the decks, singular for 0 and 1',
    async () => {
        fake.settings = makeSettings();
        const ind = new ControllerIndicator({extension:
            {getSettings: () => fake.settings, path: fake.root}});
        // The scan the constructor starts settles before the counts.
        await settle();
        const tip = n => {
            ind._deckCount = n;
            return ind._tooltipText();
        };
        try {
            assert.deepEqual([0, 1, 2].map(tip),
                ['0 deck', '1 deck', '2 decks']);
            // A locale without a catalogue: gettext answers the msgids
    // by its own rule, the plural for 0; the singular stays.
            setNgettext((s, p, n) => (n !== 1 ? p : s));
            try {
                assert.deepEqual([0, 1, 2].map(tip),
                    ['0 deck', '1 deck', '2 decks']);
            } finally {
                setNgettext(null);
            }
        } finally {
            ind.destroy();
        }
    });
