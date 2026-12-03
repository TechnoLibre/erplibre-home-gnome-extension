import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';

import {inventorySummary, CONTRACT_VERSION}
    from '../lib/inventory-service.js';
import {readText} from '../lib/usb-watch.js';
import {DECK_INIT_REL, DECK_REPO_REL, EXTENSION_REPO_REL,
    ERPLIBRE_VERSION_REL, ODOO_VERSION_REL, DECK_RUNNING_REL,
    parseDeckVersion, parseDeckRunning, runsDeckProgram, deckRunningFromLock,
    parseContractVersion,
    parseVersionFile, parsePythonVersion,
    repoHeadArgv, parseRepoHead, versionRows, formatRow, versionsText}
    from '../lib/versions.js';
import {spawnDetached, runProcess, captureOutput} from '../lib/spawn.js';
import {requireLsusb} from '../lib/usb.js';
import {DetailsDialog} from '../ui/details-dialog.js';
import {makeBadgedIcon, bindBadgeOrientation, attachHoverTooltip,
    formatBadgeTooltip} from '../lib/badges.js';
import {projectRootFrom, makeGioReadLink, streamDeckPython}
    from '../lib/project-root.js';
import {deckUnitPath, deckLockPath, openDeckArgv, missingDeckController,
    restartDeckArgv, deckStateArgv, deckCheckArgv, parseUnitShow,
    awaitDeckStart, parseLockHolder, deckStartNotice, reloadDeckArgv,
    deckMainArgv, deckReloadPlan, deckMenuEntries, deckJournalArgv,
    deckReloadOutcome, deckReloadNotice, DECK_RELOAD_READ_AT_MS}
    from '../lib/deck-service.js';
import {_, ngettext} from '../lib/i18n.js';

function _notify(title, body) {
    try { Main.notify(title, body); } catch (_e) {}
}

// The notice of a deck program not installed, translated when shown. The
// msgid stays whole inside _(): xgettext reads it there.
const _notInstalled = () =>
    _('ERPLibre Home Stream Deck is not installed: make erplibre_home_streamdeck_install');

// The controller's pidfile, under the cache directory of the moment.
const pidfile = () =>
    `${GLib.get_user_cache_dir()}/erplibre-home/controller.pid`;

// See indicators/controller.js for the rationale of the random suffix.
const _GTYPE_SUFFIX = Math.floor(Math.random() * 1e9).toString(36);

export const DeviceIndicator = GObject.registerClass(
{GTypeName: `SDT_DeviceIndicator_${_GTYPE_SUFFIX}`},
class DeviceIndicator extends PanelMenu.Button {
    // `inventory` is the extension's InventoryService: the indicator shows
    // its decks and its status, and never scans USB itself. It holds no
    // timer: the service's USB watch (udev events, else its lsusb poll)
    // keeps the decks current and signals 'changed', and « Re-scan USB »
    // asks it for a scan at once. `device-auto-refresh-sec` is not read.
    // `procDir` is where the main process's status is read (/proc).
    _init({extension, openPrefs, inventory = null,
        iconName = 'input-tablet-symbolic', procDir = '/proc'} = {}) {
        super._init(0.0, 'Stream Deck Device');
        this._extension = extension;
        this._procDir = procDir;
        this._openPrefs = openPrefs;
        this._inventory = inventory;
        this._settings = extension.getSettings();
        this._cache = [];
        // GLib sources of the waits _driveUnit runs after a start.
        this._settleIds = new Set();
        // The rows of the Versions submenu read at the last opening, and
        // the number of the latest read (_syncVersions).
        this._versionRows = null;
        this._versionsSeq = 0;
        this._badged = makeBadgedIcon({St, Gio, Clutter, iconName});
        this.add_child(this._badged.actor);
        this._sigInventory = inventory?.connect('changed',
            () => this._refresh()) ?? 0;
        this._refresh();
        // The unit's state and the versions change without any signal:
        // the deck program entries and the rows of the Versions submenu
        // are read again each time the menu opens.
        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (!isOpen) return;
            this._syncDeckEntries();
            this._syncVersions();
        });
        this._sigBadges = this._settings.connect(
            'changed::enable-icon-badges',
            () => this._refreshBadge());
        this._sigOrient = bindBadgeOrientation(this._badged, this._settings);
        this._tip = attachHoverTooltip({
            St, Clutter,
            uiGroup: Main.layoutManager.uiGroup,
            target: this,
            getText: () => this._tooltipText(),
        });
    }

    destroy() {
        this._destroyed = true;
        for (const id of this._settleIds) GLib.source_remove(id);
        this._settleIds.clear();
        if (this._sigBadges) this._settings.disconnect(this._sigBadges);
        this._sigBadges = 0;
        if (this._sigOrient) this._settings.disconnect(this._sigOrient);
        this._sigOrient = 0;
        if (this._sigInventory) this._inventory?.disconnect(this._sigInventory);
        this._sigInventory = 0;
        this._tip?.detach();
        super.destroy();
    }

    _tooltipText() {
        const n = this._cache.length;
        return formatBadgeTooltip([
            {count: n, label: ngettext('device', 'devices', n),
                alwaysShow: true},
        ]);
    }

    _refreshBadge() {
        if (!this._badged) return;
        if (!this._settings.get_boolean('enable-icon-badges')) {
            this._badged.setBadges([]);
            return;
        }
        this._badged.setBadges([{count: this._cache.length}]);
    }

    // Asks the service for a scan; its 'changed' signal rebuilds the menu
    // when the decks differ.
    _rescanThenRebuild() {
        this._inventory?.rescan();
        this._refresh();
    }

    // Rebuilds the menu when the decks, the inventory line or the pending
    // configuration changed: the service signals every report, and a
    // rebuild under an open menu closes what the user had open.
    _refresh() {
        const decks = this._inventory?.decks() ?? [];
        const shown = JSON.stringify([decks, this._inventoryLine(),
            this._pendingConfig()]);
        if (shown === this._shown) return;
        this._shown = shown;
        this._cache = decks;
        this._rebuildMenu();
        this._refreshBadge();
    }

    // The inventory line: null when no destination is enrolled.
    _inventoryLine() {
        const summary = inventorySummary(this._inventory?.statuses() ?? []);
        if (summary === null) return null;
        if (summary.kind === 'revoked')
            return _('Inventory: enrollment revoked');
        if (summary.kind === 'refused')
            return _('Inventory: refused');
        if (summary.kind === 'offline')
            return _('Inventory: offline ({n} pending)')
                .replace('{n}', summary.pending);
        return _('Inventory: up to date');
    }

    // The revision of the pilot Odoo waiting on the employee, or null.
    _pendingConfig() {
        try {
            return this._inventory?.pendingConfig?.() ?? null;
        } catch (_e) {
            return null;
        }
    }

    // The entries of a pending configuration: one that applies it, or, when
    // Odoo asks at the first pilot report, the question and its two
    // answers. Nothing is applied but by one of these clicks.
    _configItems(pending) {
        const keys = (pending.ask.length ? pending.ask : pending.keys)
            .join(', ');
        const item = (text, run) => {
            const it = new PopupMenu.PopupMenuItem(text);
            it.connect('activate', () => Promise.resolve(
                run(pending.destinationId, pending.revision)).catch(e =>
                console.log(`[ERPLibreHome] inventory config: ${e.message}`)));
            return it;
        };
        const apply = (id, rev) => this._inventory.applyConfig(id, rev);
        if (!pending.ask.length) {
            return [item(_('Apply Stream Deck configuration (rev. {n}): {keys}')
                .replace('{n}', pending.revision).replace('{keys}', keys),
            apply)];
        }
        return [
            new PopupMenu.PopupMenuItem(
                _('Stream Deck: keep your settings or use Odoo\'s? ({keys})')
                    .replace('{keys}', keys), {reactive: false}),
            item(_('Use Odoo\'s settings (rev. {n})')
                .replace('{n}', pending.revision), apply),
            item(_('Keep my settings (rev. {n})')
                .replace('{n}', pending.revision),
            (id, rev) => this._inventory.keepLocal(id, rev)),
        ];
    }

    _rebuildMenu() {
        this.menu.removeAll();
        if (!this._cache.length) {
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem(
                _('(no Stream Deck found)'), {reactive: false}));
        } else {
            for (const d of this._cache)
                this.menu.addMenuItem(this._row(d));
        }
        const line = this._inventoryLine();
        if (line !== null) {
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem(line,
                {reactive: false}));
        }
        const pending = this._pendingConfig();
        if (pending !== null) {
            for (const it of this._configItems(pending))
                this.menu.addMenuItem(it);
        }
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const it of this._reloadItems())
            this.menu.addMenuItem(it);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const rescan = new PopupMenu.PopupMenuItem(_('🔄 Re-scan USB'));
        rescan.connect('activate', () => this._rescanThenRebuild());
        this.menu.addMenuItem(rescan);
        this.menu.addMenuItem(this._versionsMenu());
        const prefs = new PopupMenu.PopupMenuItem(_('⚙ Open prefs'));
        prefs.connect('activate', () => this._openPrefs?.());
        this.menu.addMenuItem(prefs);
    }

    // The start or restart of the deck program, the hot reload of its code
    // and of this extension: at the top of the menu, with or without a
    // deck listed. The labels and the deck reload's visibility follow
    // deckMenuEntries(), from the files at the rebuild, then from the
    // unit's state read at each opening (_syncDeckEntries).
    _reloadItems() {
        this._programItem = new PopupMenu.PopupMenuItem('');
        this._programItem.connect('activate', () => this._programClicked());
        this._deckReloadItem = new PopupMenu.PopupMenuItem(
            _('Reload deck code (hot reload)'));
        this._deckReloadItem.connect('activate', () => this._reloadDeck());
        const ext = new PopupMenu.PopupMenuItem(
            _('Reload GNOME extension (hot reload)'));
        ext.connect('activate', () => this._reloadExtension());
        this._applyDeckEntries(this._deckEntriesFromFiles());
        return [this._programItem, this._deckReloadItem, ext];
    }

    // The Versions submenu, with the rows read at the last opening, if
    // any: a rebuild under an open menu keeps them.
    _versionsMenu() {
        this._versions = new PopupMenu.PopupSubMenuMenuItem(_('ℹ Versions'));
        if (this._versionRows !== null)
            this._fillVersions(this._versionRows);
        return this._versions;
    }

    // Reads the versions and fills the submenu of the menu built last.
    // Of two reads in flight, only the later one fills it.
    async _syncVersions() {
        const seq = ++this._versionsSeq;
        let rows;
        try {
            rows = await this._readVersions();
        } catch (e) {
            console.log(`[ERPLibreHome] versions: ${e.message}`);
            return;
        }
        if (this._destroyed || seq !== this._versionsSeq)
            return;
        this._versionRows = rows;
        this._fillVersions(rows);
    }

    // The rows of versionRows(), each file read and each commit asked to
    // git without blocking the shell. The extension's checkout is found
    // under the project root, not at this._extension.path: a hot-reload
    // copy is a directory of links without .git, and projectRootFrom
    // follows its extension.js link back to the checkout. The running
    // code's version is the CONTRACT_VERSION it was loaded with, and its
    // commit the one the extension read at its start (loadedCommit);
    // the checkout's CONTRACT.md is read only when its HEAD moved since.
    // The deck program's version is the one its record names
    // (_readRunningDeck), the clone's on disk beside it.
    async _readVersions() {
        const root = this._projectRoot();
        const at = rel => `${root}/${rel}`;
        const head = async dir =>
            parseRepoHead(await captureOutput(repoHeadArgv(dir)));
        const python = streamDeckPython(root,
            p => GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE));
        const extDir = at(EXTENSION_REPO_REL);
        const [running, deckInit, deckSha, extSha, erplibreText,
            erplibreSha, odooText, pythonOut] = await Promise.all([
            this._readRunningDeck(),
            readText(at(DECK_INIT_REL)), head(at(DECK_REPO_REL)),
            head(extDir), readText(at(ERPLIBRE_VERSION_REL)), head(root),
            readText(at(ODOO_VERSION_REL)),
            python === null ? null : captureOutput([python, '--version']),
        ]);
        let loaded = null;
        try {
            loaded = this._extension.loadedCommit?.() ?? null;
        } catch (_e) {}
        const moved = loaded !== null && extSha !== null && loaded !== extSha;
        const checkoutVersion = moved
            ? parseContractVersion(await readText(`${extDir}/CONTRACT.md`))
            : null;
        return versionRows({
            deck: {running, version: parseDeckVersion(deckInit),
                sha: deckSha},
            python: parsePythonVersion(pythonOut),
            extension: {version: CONTRACT_VERSION, sha: loaded,
                checkoutVersion, checkoutSha: extSha},
            erplibre: {version: parseVersionFile(erplibreText),
                sha: erplibreSha},
            odoo: parseVersionFile(odooText),
            shell: Config.PACKAGE_VERSION ?? null,
        });
    }

    // The running deck program's record, {version, sha, pid}; without a
    // record that holds, the deck lock's, {pid, recorded: false}
    // (deckRunningFromLock); null when neither names a running deck. A
    // record holds while its pid runs the deck program (runsDeckProgram
    // of /proc/<pid>/cmdline): a deck killed without a stop leaves its
    // record behind, and its pid may since run another program. A deck
    // before contract 1.11 writes no record but holds the lock.
    async _readRunningDeck() {
        const record = parseDeckRunning(await readText(
            `${GLib.get_user_state_dir()}/${DECK_RUNNING_REL}`));
        if (record !== null &&
            runsDeckProgram(await readText(`/proc/${record.pid}/cmdline`)))
            return record;
        const holder = parseLockHolder(this._readDeckLock());
        if (holder === null || !/^[1-9][0-9]*$/.test(holder.pid))
            return null;
        return deckRunningFromLock(holder,
            await readText(`/proc/${holder.pid}/cmdline`));
    }

    // One item per row, a click copying its line, then « Copy all ».
    _fillVersions(rows) {
        const menu = this._versions.menu;
        menu.removeAll();
        for (const row of rows) {
            const text = formatRow(row);
            const it = new PopupMenu.PopupMenuItem(text);
            it.connect('activate', () => this._copy(text));
            menu.addMenuItem(it);
        }
        const all = new PopupMenu.PopupMenuItem(_('Copy all'));
        all.connect('activate', () => this._copy(versionsText(rows)));
        menu.addMenuItem(all);
    }

    _copy(text) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
    }

    _deckEntriesFromFiles(props = null) {
        return deckMenuEntries({unitExists: this._deckUnitExists(),
            pidfileExists: GLib.file_test(pidfile(), GLib.FileTest.EXISTS),
            props});
    }

    _applyDeckEntries(entries) {
        this._deckEntries = entries;
        const text = entries.program === 'restart'
            ? _('Restart deck program') : _('Start deck program');
        this._programItem.label.text = text;
        this._deckReloadItem.visible = entries.hotReload;
    }

    // Reads the unit's state, quietly: a failed read keeps the entries
    // the files give. The items of a menu rebuilt meanwhile are those
    // updated, since _applyDeckEntries reads them at the end.
    async _syncDeckEntries() {
        this._applyDeckEntries(this._deckEntriesFromFiles());
        if (!this._deckUnitExists())
            return;
        const out = await captureOutput(deckMainArgv());
        if (this._destroyed || out === null)
            return;
        this._applyDeckEntries(this._deckEntriesFromFiles(parseUnitShow(out)));
    }

    _programClicked() {
        if (this._deckEntries?.program === 'restart')
            this._restart();
        else
            this._launchController();
    }

    // The text of /proc/<pid>/status, "" for a pid that is not a positive
    // integer or a file that cannot be read.
    _readProcStatus(pid) {
        const p = String(pid ?? '').trim();
        if (!/^[1-9][0-9]*$/.test(p))
            return '';
        try {
            const [ok, contents] = GLib.file_get_contents(
                `${this._procDir}/${p}/status`);
            return ok ? new TextDecoder().decode(contents) : '';
        } catch (_e) {
            return '';
        }
    }

    // SIGHUP to the unit's main process when it catches the signal and
    // reloads on it, a restart otherwise (deckReloadPlan): a program
    // started before hot reload existed would die of the signal, and the
    // unit's Restart=on-failure would not start it again. A state that
    // cannot be read reloads nothing: it says nothing of the program.
    async _reloadDeck() {
        const unitExists = this._deckUnitExists();
        const restart = restartDeckArgv({unitExists});
        if (restart === null) {
            _notify('Stream Deck', _notInstalled());
            return;
        }
        const show = await captureOutput(deckMainArgv());
        if (show === null) {
            _notify('Stream Deck',
                _('The state of the deck program could not be read: nothing was reloaded'));
            return;
        }
        const props = parseUnitShow(show);
        const plan = deckReloadPlan({props,
            statusText: this._readProcStatus(props.MainPID),
            holder: parseLockHolder(this._readDeckLock())});
        if (plan.kind === 'not-running') {
            _notify('Stream Deck',
                _('The deck program is not running: nothing to reload'));
            return;
        }
        if (plan.kind === 'restart') {
            _notify('Stream Deck',
                _('The running deck program has no hot reload: it is restarted instead'));
            this._driveUnit(restart, this._projectRoot());
            return;
        }
        const since = GLib.get_real_time();
        const sent = await runProcess(reloadDeckArgv({unitExists}),
            {notify: _notify, title: 'Stream Deck'});
        if (!sent.ok)
            return;
        _notify('Stream Deck', deckReloadNotice(
            await this._awaitReloadAnswer(since)));
    }

    // The program's answer to the SIGHUP sent at `since` (microseconds,
    // GLib.get_real_time()), read from the unit's journal at the times of
    // DECK_RELOAD_READ_AT_MS: deckReloadOutcome(), null when the last read
    // finds none. A reload is read once more, a start failure following
    // it; a refusal or a start failure ends the reads. A journal that
    // cannot be read counts as no answer.
    async _awaitReloadAnswer(since) {
        let outcome = null;
        let last = 0;
        for (const at of DECK_RELOAD_READ_AT_MS) {
            await this._settle(at - last);
            last = at;
            const reloadedBefore = outcome?.kind === 'reloaded';
            outcome = deckReloadOutcome(
                await captureOutput(deckJournalArgv(since)));
            if (outcome !== null && (outcome.kind !== 'reloaded' ||
                reloadedBefore))
                break;
        }
        return outcome;
    }

    // The path of the D-Bus method HotReload: a copy of this extension
    // under a new UUID replaces the running one, this indicator included.
    // It runs from an idle source, once the menu's activate handler has
    // returned, since the swap destroys the menu it is called from.
    _reloadExtension() {
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (this._destroyed)
                return GLib.SOURCE_REMOVE;
            let uuid = '';
            try {
                uuid = this._extension.HotReload?.() ?? '';
            } catch (_e) {}
            if (!uuid)
                _notify('ERPLibre Home',
                    _('The extension could not be hot reloaded'));
            return GLib.SOURCE_REMOVE;
        });
    }

    // One deck: its status and its lsusb details. The deck program's
    // entries sit at the top of the menu, for every deck at once.
    _row(dev) {
        const sub = new PopupMenu.PopupSubMenuMenuItem(
            `${dev.product || 'Stream Deck'} (${dev.serial || '?'})`);

        const status = new PopupMenu.PopupMenuItem(_('Status'));
        status.connect('activate', () => new DetailsDialog({
            title: dev.product || 'Stream Deck',
            rows: [
                [_('Product'), dev.product || '?'],
                [_('Bus'), dev.bus],
                [_('Device'), dev.device],
                [_('Vendor'), dev.vendor_name],
                [_('Serial'), dev.serial || '?'],
            ],
        }).open());
        sub.menu.addMenuItem(status);

        const det = new PopupMenu.PopupMenuItem(_('Show details'));
        det.connect('activate', () => this._showDetails(dev));
        sub.menu.addMenuItem(det);
        return sub;
    }

    // The whole `lsusb -v` of the deck in a dialog, read without blocking
    // the shell.
    async _showDetails(dev) {
        if (!await requireLsusb(_notify)) return;
        const out = await captureOutput(['lsusb', '-s',
            `${dev.bus}:${dev.device}`, '-v']);
        if (this._destroyed) return;
        new DetailsDialog({title: dev.product || 'Stream Deck',
            text: out || _('lsusb gave no details for this device.')}).open();
    }

    _projectRoot() {
        // extension.path is the link under gnome-shell/extensions; the
        // checkout root is derived from the link target.
        return projectRootFrom(this._extension.path, makeGioReadLink(Gio));
    }

    // The deck service unit, looked up at the click like the venv below.
    _deckUnitExists() {
        return GLib.file_test(deckUnitPath(GLib.get_user_config_dir()),
            GLib.FileTest.EXISTS);
    }

    _launchController() {
        const root = this._projectRoot();
        // .venv.streamdeck exists only once the Stream Deck level is
        // installed. It is looked up at the click, not in enable(), so a
        // level added after the session started is found.
        const py = streamDeckPython(root,
            (p) => GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE));
        // The controller, in the deck clone or, in an older checkout,
        // directly under script/stream_deck/: looked up at the click too.
        const isFile = (p) => GLib.file_test(p, GLib.FileTest.IS_REGULAR);
        const unitExists = this._deckUnitExists();
        const argv = openDeckArgv({unitExists, python: py, root, isFile});
        if (argv === null) {
            // With the venv, what is missing is the controller: the notice
            // names the path looked for, the clone's when no deck is found.
            const missing = py === null ? null
                : missingDeckController({unitExists, root, isFile});
            _notify('Stream Deck', missing === null
                ? _notInstalled()
                : _('The deck program is missing, no {path}: make erplibre_home_streamdeck_install')
                    .replace('{path}', missing));
            return;
        }
        if (argv[0] === 'systemctl')
            this._driveUnit(argv, root);
        else
            spawnDetached(argv, {notify: _notify, title: 'Stream Deck'});
    }

    // Runs systemctl start or restart on the unit, then reads the unit's
    // state at the times awaitDeckStart() sets, without blocking the
    // shell: a start that ExecCondition skips exits 0 and leaves the unit
    // inactive, and, with Type=simple, a program that finds the deck busy
    // or no visual deck, or that crashes and waits for its restart, exits
    // after systemctl has returned. The click would otherwise do nothing
    // visible; the notice says why no program runs.
    async _driveUnit(argv, root) {
        const done = await runProcess(argv,
            {notify: _notify, title: 'Stream Deck'});
        if (!done.ok)
            return;
        const outcome = await awaitDeckStart({
            wait: ms => this._settle(ms),
            readProps: async () =>
                parseUnitShow((await runProcess(deckStateArgv())).stdout),
        });
        if (outcome.kind === 'running')
            return;
        const facts = {};
        if (outcome.kind === 'busy')
            facts.holder = parseLockHolder(this._readDeckLock());
        else if (outcome.kind === 'skipped')
            facts.checkStderr = (await runProcess(deckCheckArgv(root))).stderr;
        _notify('Stream Deck', deckStartNotice(outcome, facts));
    }

    // Resolves after `ms` milliseconds; destroy() removes a pending wait,
    // whose promise then never resolves and ends the series of reads. A
    // wait asked for after destroy(), once a read in flight returns, never
    // resolves either and adds no source.
    _settle(ms) {
        return new Promise(resolve => {
            if (this._destroyed)
                return;
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms,
                () => {
                    this._settleIds.delete(id);
                    resolve();
                    return GLib.SOURCE_REMOVE;
                });
            this._settleIds.add(id);
        });
    }

    // The deck lock's text, "" when it cannot be read. Only a regular
    // file is read: the lock lives in the private $XDG_RUNTIME_DIR, and a
    // FIFO in its place would block the shell.
    _readDeckLock() {
        const path = deckLockPath(GLib.get_user_runtime_dir());
        if (GLib.file_test(path, GLib.FileTest.IS_SYMLINK) ||
            !GLib.file_test(path, GLib.FileTest.IS_REGULAR))
            return '';
        try {
            const [ok, contents] = GLib.file_get_contents(path);
            return ok ? new TextDecoder().decode(contents) : '';
        } catch (_e) {
            return '';
        }
    }

    _restart() {
        // With the unit, systemd stops the program it runs and starts the
        // one the settings name; the pidfile is the controller's own.
        const viaUnit = restartDeckArgv({unitExists: this._deckUnitExists()});
        if (viaUnit !== null) {
            this._driveUnit(viaUnit, this._projectRoot());
            return;
        }
        const pidPath = pidfile();
        if (GLib.file_test(pidPath, GLib.FileTest.EXISTS)) {
            try {
                const [ok, contents] = GLib.file_get_contents(pidPath);
                if (ok) {
                    const pid = parseInt(
                        new TextDecoder().decode(contents).trim(), 10);
                    if (pid > 0) spawnDetached(['kill', String(pid)],
                        {notify: _notify, title: 'Stream Deck'});
                }
            } catch (_e) {}
        }
        // Give it half a second to die, then relaunch.
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._launchController();
            return GLib.SOURCE_REMOVE;
        });
    }
});

export const indicatorDescriptor = {
    id: 'device',
    displayName: 'Device',
    defaultEnabled: true,
    ctor: (opts) => new DeviceIndicator(opts),
};
