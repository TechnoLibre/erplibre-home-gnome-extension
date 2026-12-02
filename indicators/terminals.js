import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {makeBadgedIcon, bindBadgeOrientation} from '../lib/badges.js';
import {_} from '../lib/i18n.js';
import {NAMES_KEY, WM_PREFS_SCHEMA, WORKSPACE_PALETTE, swatchStyle,
    systemSettings} from '../lib/workspaces.js';
import {TERMINAL_LABELS_KEY} from '../lib/terminal-labels.js';
import {parseList} from '../lib/settings.js';
import {findTerminal, findTerminalFor, runProcess, spawnDetached}
    from '../lib/spawn.js';
import {buildNewTerminalArgv, describeWindow, terminalAppOf}
    from '../lib/terminal-app.js';
import {projectRootFrom, makeGioReadLink} from '../lib/project-root.js';
import {makeGioIo, probeTerminals, probeDrm, namePciCards, isSameProcess}
    from '../lib/terminal-probe.js';
import {monitorsFromManager, monitorsFromCount, monitorManagerOf}
    from '../lib/monitor-info.js';
import {buildModel, fill, screenTitle, screenGpuLine, windowLabel, tabLabel,
    appLabel, totalLabel, shortenPath} from '../lib/terminal-model.js';
import {captureLayout, defaultLayoutName, deleteFromStore, findLayout,
    MAX_LAYOUTS, normalizeLayoutName, openCommands, parseLayouts,
    planRestore, restoreSteps, restoreSummary, serializeLayouts,
    upsertLayout, workspacePlan} from '../lib/terminal-layout.js';
import {windowMaximizeFlags, unmaximizeWindow, maximizeWindow}
    from '../lib/shell-compat.js';
import {ConfirmDialog} from '../ui/confirm-dialog.js';
import {RenameDialog} from '../ui/rename-dialog.js';

// See indicators/controller.js for the rationale of the random suffix.
const _GTYPE_SUFFIX = Math.floor(Math.random() * 1e9).toString(36);

// Recent folders offered by "New terminal", from `recent-paths`.
const RECENT_CAP = 5;

// Delay that gathers the window signals of one burst into one badge count.
const BADGE_DEBOUNCE_MS = 300;

// pci.ids names, kept across menu openings: 'vvvv:dddd' → names.
const _pciNames = new Map();

// Longest wait for the window of a terminal a restore starts.
const WINDOW_WAIT_MS = 10000;

// Wait for a created window's 'shown' signal before taking it anyway.
const SHOWN_FALLBACK_MS = 1000;

// Pause between focusing a new ptyxis window and adding its tabs, so the
// terminal sees that window as its active one.
const TAB_DELAY_MS = 500;

// Delay between the session's start and the restore at login.
const AUTORESTORE_DELAY_MS = 5000;

const _CHECKED = PopupMenu.Ornament?.CHECK ?? PopupMenu.Ornament?.DOT;
const _UNCHECKED = PopupMenu.Ornament?.NONE;

/** A Mtk/Meta rectangle as {x, y, w, h}; null when it is not one. */
function _rectOf(r) {
    try {
        if (!r || !Number.isInteger(r.width) || !Number.isInteger(r.height))
            return null;
        return {x: r.x, y: r.y, w: r.width, h: r.height};
    } catch (_e) {
        return null;
    }
}

/** Gio's make_directory_async as a promise: true once made. */
function _makeDir(path) {
    return new Promise(resolve => {
        try {
            Gio.File.new_for_path(path).make_directory_async(
                GLib.PRIORITY_DEFAULT, null, (f, res) => {
                    try {
                        resolve(Boolean(f.make_directory_finish(res)));
                    } catch (_e) {
                        resolve(false);
                    }
                });
        } catch (_e) {
            resolve(false);
        }
    });
}

/** The text of file `path`, read with Gio; null when it cannot be read. */
function _readText(path) {
    return new Promise(resolve => {
        try {
            Gio.File.new_for_path(path).load_contents_async(null,
                (f, res) => {
                    try {
                        const [, bytes] = f.load_contents_finish(res);
                        resolve(new TextDecoder().decode(bytes));
                    } catch (_e) {
                        resolve(null);
                    }
                });
        } catch (_e) {
            resolve(null);
        }
    });
}

/**
 * The start time of the Shell process, field 22 of `/proc/self/stat`, as
 * a string of digits; null when it cannot be read. It differs from one
 * login to the next, and stays the same across an X11 restart of the
 * Shell, which replaces the program but keeps the process. The command
 * name (field 2) may hold spaces and parentheses, so the fields are
 * counted from the last ')'.
 */
export async function shellStartKey(read = _readText) {
    const text = await read('/proc/self/stat');
    if (typeof text !== 'string') return null;
    const end = text.lastIndexOf(')');
    if (end < 0) return null;
    const start = text.slice(end + 1).trim().split(/\s+/)[19];
    return /^\d+$/.test(start ?? '') ? start : null;
}

/**
 * Whether this call is the first of the Shell process `key`
 * (shellStartKey): it creates the directory
 * `erplibre-home/terminal-layout-session-<key>` under `runtimeDir`.
 * Creating a directory fails when it exists, so of two calls with one key
 * only the first returns true. The runtime directory may outlive a
 * session (lingering, another open session, a quick new login): the key
 * keeps a new Shell process from finding the directory of the previous
 * one. A null key, or a runtime directory that cannot be written,
 * returns false.
 */
export async function claimSessionStart(runtimeDir, key) {
    if (!runtimeDir || !key) return false;
    const base = `${runtimeDir}/erplibre-home`;
    await _makeDir(base);
    return _makeDir(`${base}/terminal-layout-session-${key}`);
}

/*
 * The restore at login of this Shell process, shared by every instance of
 * the indicator: an indicator is destroyed and built again when the panel
 * is rearranged or the screen locks, and the restore must survive that.
 * `claim` is the promise of the one claimSessionStart of the process;
 * `pending` is true from a won claim until a restore at login starts, or
 * until an indicator starts with no layout named for it.
 */
const _login = {claim: null, pending: false};

function _claimLogin() {
    if (!_login.claim) {
        const claim = (async () => {
            const key = await shellStartKey();
            const won = await claimSessionStart(GLib.get_user_runtime_dir(),
                key);
            // A claim forgotten meanwhile (forgetLoginClaim) sets nothing.
            if (_login.claim === claim) _login.pending = won;
            return won;
        })();
        _login.claim = claim;
    }
    return _login.claim;
}

/** Forgets the claim of this process, as a new Shell process would: tests. */
export function forgetLoginClaim() {
    _login.claim = null;
    _login.pending = false;
}

/**
 * A '●' in `color` before the label of menu item `item`, at its start
 * when the item has no label actor.
 */
function _addSwatch(item, color) {
    const dot = new St.Label({text: '●', y_align: Clutter.ActorAlign.CENTER,
        style: swatchStyle(color)});
    try {
        if (item.label && typeof item.insert_child_below === 'function')
            item.insert_child_below(dot, item.label);
        else
            item.insert_child_at_index(dot, 0);
    } catch (_e) {}
    return dot;
}

function _notify(title, body) {
    try {
        Main.notify(title, body);
    } catch (e) {
        console.log(`[ERPLibreHome:terminals] notify failed: ${e.message}`);
    }
}

/**
 * Terminal windows and their shells. The icon's badge counts the terminal
 * windows (ptyxis, gnome-terminal, kgx). The menu opens new terminal
 * windows, and lists:
 *  - the windows by screen, with each screen's connector, monitor name
 *    and the GPU driving it; each window can be focused, named,
 *    coloured or closed, and shows its name and colour (the extension's
 *    `terminal-labels`, which the Stream Deck shares);
 *  - the shells (tabs) by terminal process, or by memory, with their
 *    folder, foreground command and memory; each can be focused (its
 *    terminal's last window) or closed (SIGHUP);
 *  - each terminal process's own memory, shared by all its windows, and
 *    a total.
 * Every close goes through a ConfirmDialog naming what closes.
 *
 * Nothing is read while the menu is closed: opening it starts one probe,
 * cancelled when the menu closes; the badge follows Mutter's window
 * signals, which cost no IO. The menu keeps plain window records, never
 * a Meta.Window: each action looks its window up again by stable
 * sequence, so a window closed meanwhile is never acted upon.
 *
 * Layouts (lib/terminal-layout.js): "Save layout…" records the windows'
 * screens, workspaces, rectangles and shell folders under a name in
 * `terminal-layouts`; a restore moves the open windows that match an
 * entry and opens the others one at a time, each placed once Mutter
 * shows it, by ascending workspace (restoreSteps). A restore in progress
 * ends with destroy(). When `terminal-layout-autorestore` names a layout,
 * it is restored AUTORESTORE_DELAY_MS after the first start of the
 * indicator in the Shell process (claimSessionStart); an indicator built
 * again before the delay ends schedules it anew, and later starts, once
 * it ran, do not.
 *
 * Options beyond the indicator's usual ones: `makeIo(cancellable)` gives
 * the `io` of lib/terminal-probe.js (Gio's by default), `screens()` the
 * monitor list of lib/monitor-info.js (Mutter's by default), and
 * `displays()` {displays, primary}, the displays with their geometry as
 * lib/terminal-layout.js resolveMonitor takes them (Mutter's by default),
 * so tests run the indicator on fixtures.
 */
export const TerminalsIndicator = GObject.registerClass(
{GTypeName: `SDT_TerminalsIndicator_${_GTYPE_SUFFIX}`},
class TerminalsIndicator extends PanelMenu.Button {
    _init({extension, openPrefs, iconName = 'utilities-terminal-symbolic',
        makeIo = null, screens = null, displays = null} = {}) {
        super._init(0.0, 'ERPLibre Home Terminals');
        this._extension = extension;
        this._openPrefs = openPrefs;
        this._settings = extension?.getSettings ? extension.getSettings()
            : null;
        this._makeIo = makeIo ?? (c => makeGioIo(Gio, c));
        this._screens = screens ?? (() => this._mutterScreens());
        this._displays = displays ?? (() => this._mutterDisplays());
        this._restoring = null;
        this._autoTimer = 0;
        this._destroyed = false;
        this._cancellable = null;
        this._generation = 0;
        this._last = null;
        this._badgeTimer = 0;
        this._wmPrefs = undefined;

        this._badged = makeBadgedIcon({St, Gio, Clutter, iconName});
        this.add_child(this._badged.actor);

        this._sigs = [];
        if (this._settings) {
            this._sigs.push(this._settings.connect(
                'changed::enable-icon-badges', () => this._refreshBadge()));
            this._sigs.push(this._settings.connect(
                'changed::terminals-sort', () => this._onSortChanged()));
            this._sigs.push(this._settings.connect(
                'changed::terminal-layouts', () => this._fillLayouts()));
            this._sigs.push(this._settings.connect(
                'changed::terminal-layout-autorestore',
                () => this._fillLayouts()));
            this._sigs.push(this._settings.connect(
                `changed::${TERMINAL_LABELS_KEY}`, () => this._onLabels()));
            this._sigOrient = bindBadgeOrientation(this._badged,
                this._settings);
        }
        this._displaySigs = [];
        this._watched = new Map();
        this._connectWindowSignals();

        this._buildMenu();
        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen) this._onOpen();
            else this._onClose();
        });
        this._refreshBadge();
        this._startAutoRestore();
    }

    destroy() {
        this._destroyed = true;
        this._cancelRestore();
        if (this._autoTimer) GLib.source_remove(this._autoTimer);
        this._autoTimer = 0;
        this._onClose();
        if (this._badgeTimer) GLib.source_remove(this._badgeTimer);
        this._badgeTimer = 0;
        for (const [obj, id] of this._displaySigs) {
            try { obj.disconnect(id); } catch (_e) {}
        }
        this._displaySigs = [];
        for (const [win, id] of this._watched ?? []) {
            try { win.disconnect(id); } catch (_e) {}
        }
        this._watched = null;
        for (const s of this._sigs || [])
            if (s) this._settings?.disconnect(s);
        if (this._sigOrient) this._settings?.disconnect(this._sigOrient);
        this._sigs = null;
        this._sigOrient = 0;
        this._section = null;
        super.destroy();
    }

    // ------------------------------------------------------- windows

    /** The terminal Meta.Windows, from the extension. */
    _metaWindows() {
        try {
            return this._extension?._terminalWindows?.() ?? [];
        } catch (_e) {
            return [];
        }
    }

    /** [{record, meta}]: describeWindow of each terminal window. */
    _windows() {
        return this._metaWindows().map(meta => ({
            record: describeWindow(meta), meta}))
            .filter(w => w.record.app !== null);
    }

    /**
     * Recounts the badge when a window appears or goes. Each window's own
     * 'unmanaged' signal marks its end: the compositor's 'destroy' effect
     * only runs for a window on screen, so a minimized window, or one on
     * another workspace, ends without it. 'destroy' stays as an extra
     * trigger. Every window is watched, since a window's class may not be
     * known yet when it is created.
     */
    _connectWindowSignals() {
        const display = globalThis.global?.display;
        const wm = globalThis.global?.window_manager;
        const sigs = [[display, 'window-created', (_d, win) => {
            this._watchWindow(win);
            this._scheduleBadge();
        }], [wm, 'destroy', () => this._scheduleBadge()]];
        for (const [obj, signal, cb] of sigs) {
            if (typeof obj?.connect !== 'function') continue;
            try {
                this._displaySigs.push([obj, obj.connect(signal, cb)]);
            } catch (_e) {}
        }
        let present = [];
        try {
            present = display?.list_all_windows?.() ?? this._metaWindows();
        } catch (_e) {}
        for (const win of present) this._watchWindow(win);
    }

    /** Connects the 'unmanaged' signal of `win`, once per window. */
    _watchWindow(win) {
        if (!this._watched || !win || this._watched.has(win)
            || typeof win.connect !== 'function')
            return;
        try {
            const id = win.connect('unmanaged', () => {
                try { win.disconnect(id); } catch (_e) {}
                this._watched?.delete(win);
                this._scheduleBadge();
            });
            this._watched.set(win, id);
        } catch (_e) {}
    }

    /** The live Meta.Window of stable sequence `id`, null once it is gone. */
    _liveWindow(id) {
        if (!Number.isInteger(id)) return null;
        return this._windows().find(w => w.record.id === id)?.meta ?? null;
    }

    _scheduleBadge() {
        if (this._badgeTimer) return;
        this._badgeTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
            BADGE_DEBOUNCE_MS, () => {
                this._badgeTimer = 0;
                this._refreshBadge();
                return GLib.SOURCE_REMOVE;
            });
    }

    _refreshBadge() {
        if (!this._badged) return;
        if (this._settings
            && !this._settings.get_boolean('enable-icon-badges')) {
            this._badged.setBadges([]);
            return;
        }
        const n = this._windows().length;
        this._badged.setBadges(n ? [{count: n}] : []);
    }

    _mutterScreens() {
        let screens = [];
        try {
            screens = monitorsFromManager(
                monitorManagerOf(globalThis.global, Meta));
        } catch (_e) {}
        if (screens.length) return screens;
        const count = Main.layoutManager?.monitors?.length;
        return monitorsFromCount(Number.isInteger(count) ? count : 0);
    }

    // ---------------------------------------------------------- menu

    _buildMenu() {
        this._newSub = new PopupMenu.PopupSubMenuMenuItem(_('New terminal'));
        this.menu.addMenuItem(this._newSub);

        const save = new PopupMenu.PopupMenuItem(_('Save layout…'));
        save.connect('activate', () => this._askSaveLayout());
        this.menu.addMenuItem(save);
        this._layoutsSub = new PopupMenu.PopupSubMenuMenuItem(_('Layouts'));
        this.menu.addMenuItem(this._layoutsSub);

        this._sortItem = new PopupMenu.PopupSwitchMenuItem(
            _('Sort shells by memory'), this._sortMode() === 'memory');
        this._sortItem.connect('toggled', (_item, state) =>
            this._settings?.set_string('terminals-sort',
                state ? 'memory' : 'monitor'));
        // The stock activate() closes the menu after toggling: this one
        // only toggles, so the shells re-sort under the pointer.
        this._sortItem.activate = () => this._sortItem.toggle();
        this.menu.addMenuItem(this._sortItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._section = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._section);

        // No Refresh entry: activating an item closes the menu, which
        // cancels the probe; each opening reads everything again.
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const open = new PopupMenu.PopupMenuItem(_('⚙ Open prefs'));
        open.connect('activate', () => this._openPrefs?.());
        this.menu.addMenuItem(open);
    }

    _sortMode() {
        return this._settings?.get_string('terminals-sort') === 'memory'
            ? 'memory' : 'monitor';
    }

    /**
     * A name or colour changed (from this menu, the Stream Deck or a
     * re-match): the open menu shows it at once.
     */
    _onLabels() {
        if (this._last) this._render();
    }

    /**
     * Window id -> {name, color} from the extension
     * (_terminalLabelMap), an empty Map without it or when it throws.
     */
    _labels() {
        try {
            return this._extension?._terminalLabelMap?.() ?? new Map();
        } catch (_e) {
            return new Map();
        }
    }

    _onSortChanged() {
        try {
            this._sortItem?.setToggleState?.(this._sortMode() === 'memory');
        } catch (_e) {}
        if (this._last) this._render();
    }

    /** Folders offered by "New terminal": [{label, path}]. */
    _newTerminalTargets() {
        const home = GLib.get_home_dir();
        const out = [{label: _('Home folder'), path: home}];
        const root = this._projectRoot();
        if (root && root !== home)
            out.push({label: _('ERPLibre project'), path: root});
        const seen = new Set(out.map(t => t.path));
        const recent = parseList(this._settings?.get_string('recent-paths')
            ?? '[]').filter(p => typeof p === 'string' && p !== '');
        for (const path of recent) {
            if (seen.has(path)) continue;
            seen.add(path);
            out.push({label: shortenPath(path, home), path});
            if (out.length >= 2 + RECENT_CAP) break;
        }
        return out;
    }

    /**
     * The checkout holding the extension, or '' when the extension does
     * not sit in one (lib/project-root.js returns the path unchanged).
     */
    _projectRoot() {
        const path = this._extension?.path;
        if (!path) return '';
        try {
            const root = projectRootFrom(path, makeGioReadLink(Gio));
            return root && root !== path ? root : '';
        } catch (_e) {
            return '';
        }
    }

    _fillNewTerminal() {
        this._newSub.menu.removeAll();
        for (const {label, path} of this._newTerminalTargets()) {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => this._newTerminal(path));
            this._newSub.menu.addMenuItem(item);
        }
    }

    async _newTerminal(cwd) {
        const terminal = await findTerminalFor(this._settings);
        if (!terminal) {
            _notify(_('Terminals'),
                _('No terminal found. Install ptyxis, gnome-terminal, '
                    + 'xterm or kgx.'));
            return false;
        }
        return spawnDetached(buildNewTerminalArgv({terminal, cwd}),
            {notify: _notify, title: _('Terminals')});
    }

    // -------------------------------------------------------- probing

    _onOpen() {
        this._fillNewTerminal();
        this._fillLayouts();
        this._refreshBadge();
        this._cancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        this._showMessage(_('Reading…'));
        return this._probe(cancellable);
    }

    _onClose() {
        this._cancellable?.cancel();
        this._cancellable = null;
    }

    async _probe(cancellable) {
        const generation = ++this._generation;
        const windows = this._windows().map(w => w.record);
        const io = this._makeIo(cancellable);
        let apps = [];
        let drm = null;
        try {
            [apps, drm] = await Promise.all([
                probeTerminals({io,
                    uiPids: windows.map(w => w.pid)}),
                probeDrm(io).then(d => namePciCards(io, d.cards, _pciNames)
                    .then(() => d)),
            ]);
        } catch (e) {
            console.log(`[ERPLibreHome:terminals] probe: ${e.message}`);
        }
        if (cancellable.is_cancelled() || generation !== this._generation
            || !this._section)
            return;
        let screens = [];
        try { screens = this._screens() ?? []; } catch (_e) {}
        this._last = {windows, apps, drm, screens, io};
        this._render();
    }

    _showMessage(text) {
        if (!this._section) return;
        this._section.removeAll();
        this._section.addMenuItem(this._note(text));
    }

    _note(text) {
        const item = new PopupMenu.PopupMenuItem(text, {reactive: false});
        try { item.label.style = 'font-style: italic; font-size: smaller;'; }
        catch (_e) {}
        return item;
    }

    _header(text) {
        const item = new PopupMenu.PopupMenuItem(text, {reactive: false});
        try { item.label.style = 'font-weight: bold;'; } catch (_e) {}
        return item;
    }

    // ------------------------------------------------------ rendering

    _render() {
        if (!this._section || !this._last) return;
        const {windows, apps, drm, screens} = this._last;
        const model = buildModel({windows, apps, screens, drm,
            sort: this._sortMode()});
        const home = GLib.get_home_dir();
        const s = this._section;
        // Read before emptying the section: a re-match or prune writes
        // terminal-labels, whose 'changed' runs _render() synchronously,
        // and that nested pass must finish before this one fills it.
        const labels = this._labels();
        s.removeAll();

        if (!windows.length) {
            s.addMenuItem(this._note(_('No terminal window')));
            return;
        }

        for (const screen of model.screens) {
            s.addMenuItem(this._header(screenTitle(screen)));
            s.addMenuItem(this._note(screenGpuLine(screen)));
            for (const w of screen.windows)
                s.addMenuItem(this._windowItem(w, labels.get(w.id)));
        }
        s.addMenuItem(this._note(_('The GPU named drives the screen; a '
            + 'window may be rendered by another GPU.')));

        s.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        s.addMenuItem(this._header(_('Shells')));
        s.addMenuItem(this._note(_('The terminal does not tell which tab '
            + 'is in which window.')));
        if (this._sortMode() === 'memory') {
            for (const app of model.apps)
                s.addMenuItem(this._note(appLabel(app)));
            for (const tab of model.tabs)
                s.addMenuItem(this._tabItem(tab, home));
        } else {
            for (const app of model.apps) {
                s.addMenuItem(this._note(appLabel(app)));
                for (const tab of app.tabs)
                    s.addMenuItem(this._tabItem(tab, home));
            }
        }
        if (!model.tabs.length)
            s.addMenuItem(this._note(_('No shell could be read')));
        s.addMenuItem(this._header(totalLabel(model.totals)));
        s.addMenuItem(this._note(_('Private (anonymous) memory; the '
            + 'cache of the shells is not in the total.')));
        if (model.totals.approx) {
            s.addMenuItem(this._note(_('≈ approximate: the shell has no '
                + 'scope of its own, so the private memory of its '
                + 'processes is added up, pages shared since a fork more '
                + 'than once.')));
        }
    }

    /**
     * GNOME's workspace names (lib/workspaces.js), read at each call from
     * a Gio.Settings made on the first one. [] without that schema; null
     * in `_wmPrefs` records its absence, so it is looked up once.
     */
    _workspaceNames() {
        if (this._wmPrefs === undefined)
            this._wmPrefs = systemSettings(Gio, WM_PREFS_SCHEMA);
        if (!this._wmPrefs) return [];
        try {
            return this._wmPrefs.get_strv(NAMES_KEY) ?? [];
        } catch (_e) {
            return [];
        }
    }

    /**
     * The sub-menu of window `w`: its user name in place of its title
     * and a dot of its colour when it has them (`label`, {name, color}),
     * then Focus, Rename…, the colours and Close window…. Rename and the
     * colours go through the extension's RenameTerminal and
     * SetTerminalColor, as the Stream Deck's do.
     */
    _windowItem(w, label = null) {
        const shown = label?.name ? {...w, title: label.name} : w;
        const sub = new PopupMenu.PopupSubMenuMenuItem(
            windowLabel(shown, this._workspaceNames()));
        if (label?.color) _addSwatch(sub, label.color);
        const focus = new PopupMenu.PopupMenuItem(_('Focus'));
        focus.connect('activate', () => this._focus(this._liveWindow(w.id)));
        sub.menu.addMenuItem(focus);
        const rename = new PopupMenu.PopupMenuItem(_('Rename…'));
        rename.connect('activate', () => {
            this.menu.close();
            this._extension?.RenameTerminal?.(String(w.id));
        });
        sub.menu.addMenuItem(rename);
        sub.menu.addMenuItem(this._note(_('Colour')));
        const current = label?.color ?? '';
        const choices = [{name: _('No colour'), color: ''},
            ...WORKSPACE_PALETTE.map(p => ({name: _(p.name),
                color: p.color}))];
        for (const {name, color} of choices) {
            const item = new PopupMenu.PopupMenuItem(name);
            if (color) _addSwatch(item, color);
            item.setOrnament(color === current ? _CHECKED : _UNCHECKED);
            item.connect('activate', () =>
                this._extension?.SetTerminalColor?.(String(w.id), color));
            sub.menu.addMenuItem(item);
        }
        const close = new PopupMenu.PopupMenuItem(_('Close window…'));
        close.connect('activate', () => this._confirmCloseWindow(w));
        sub.menu.addMenuItem(close);
        return sub;
    }

    _tabItem(tab, home) {
        const sub = new PopupMenu.PopupSubMenuMenuItem(tabLabel(tab, home));
        const focus = new PopupMenu.PopupMenuItem(_('Focus its terminal'));
        focus.connect('activate', () => this._focusApp(tab.appPid));
        sub.menu.addMenuItem(focus);
        const close = new PopupMenu.PopupMenuItem(_('Close shell…'));
        close.connect('activate', () => this._confirmCloseShell(tab, home));
        sub.menu.addMenuItem(close);
        return sub;
    }

    // -------------------------------------------------------- actions

    _focus(meta) {
        if (!meta) return false;
        this.menu.close();
        try {
            return Boolean(this._extension?._activateWindow?.(meta));
        } catch (_e) {
            return false;
        }
    }

    /**
     * Focuses the most recently used live window of terminal process
     * `pid`: the terminals do not expose which window holds a given tab.
     */
    _focusApp(pid) {
        const wins = this._windows()
            .filter(w => w.record.pid === pid)
            .sort((a, b) => b.record.userTime - a.record.userTime);
        return this._focus(wins[0]?.meta);
    }

    /**
     * Asks before closing window `w` (a record). The confirmation looks
     * the window up again: one that closed while the dialog was open is
     * reported, not deleted.
     */
    _confirmCloseWindow(w) {
        const dlg = new ConfirmDialog({
            title: _('Close this terminal window?'),
            body: fill(_('“{title}” closes with all its tabs and what runs '
                + 'in them.'),
            {title: windowLabel(w, this._workspaceNames())}),
            confirmLabel: _('Close window'),
            onConfirm: () => {
                const meta = this._liveWindow(w.id);
                if (!meta) {
                    _notify(_('Terminals'), _('The window has already '
                        + 'closed; nothing was closed.'));
                    return;
                }
                try {
                    meta.delete(globalThis.global?.get_current_time?.() ?? 0);
                } catch (e) {
                    console.log(
                        `[ERPLibreHome:terminals] close: ${e.message}`);
                }
            },
        });
        dlg.open();
        return dlg;
    }

    _confirmCloseShell(tab, home) {
        const dlg = new ConfirmDialog({
            title: _('Close this shell?'),
            body: `${tabLabel(tab, home)}\n${_('The shell receives '
                + 'SIGHUP, as when its tab closes; what runs in it ends '
                + 'with it.')}`,
            confirmLabel: _('Close shell'),
            onConfirm: () => this._hangUp(tab),
        });
        dlg.open();
        return dlg;
    }

    /**
     * Sends SIGHUP to the shell of `tab`, after checking that its pid
     * still names the same process (same comm, parent and start time): a
     * pid reused since the menu opened receives nothing.
     */
    async _hangUp(tab) {
        const io = this._makeIo(null);
        const same = await isSameProcess(io, tab.pid,
            {comm: tab.comm, ppid: tab.ppid, start: tab.start});
        if (!same) {
            _notify(_('Terminals'),
                _('The shell has already ended; nothing was closed.'));
            return false;
        }
        const res = await runProcess(['kill', '-HUP', String(tab.pid)],
            {notify: _notify, title: _('Terminals')});
        return res.ok;
    }

    // ------------------------------------------------------- layouts

    /**
     * The displays as lib/terminal-layout.js takes them: {displays:
     * [{index, connectors, names, geometry, workArea}], primary}. The
     * connectors and names come from the monitor list of _screens(), the
     * rectangles from Mutter's display and the Shell's layout manager.
     */
    _mutterDisplays() {
        const display = globalThis.global?.display;
        let screens = [];
        try { screens = this._screens() ?? []; } catch (_e) {}
        let n = 0;
        try { n = display?.get_n_monitors?.() ?? 0; } catch (_e) {}
        const displays = [];
        for (let i = 0; i < n; i++) {
            let geometry = null;
            let workArea = null;
            try { geometry = _rectOf(display.get_monitor_geometry(i)); }
            catch (_e) {}
            try {
                workArea = _rectOf(
                    Main.layoutManager.getWorkAreaForMonitor(i));
            } catch (_e) {}
            const mons = screens.find(s => s.index === i)?.monitors ?? [];
            displays.push({index: i, geometry, workArea,
                connectors: mons.map(m => m.connector).filter(Boolean),
                names: mons.map(m => m.displayName).filter(Boolean)});
        }
        let primary = 0;
        try { primary = display?.get_primary_monitor?.() ?? 0; } catch (_e) {}
        return {displays, primary};
    }

    _displayInfo() {
        let info = null;
        try { info = this._displays(); } catch (_e) {}
        return {displays: info?.displays ?? [], primary: info?.primary ?? 0};
    }

    /** {rect, maximized, fullscreen} of a Meta.Window. */
    _windowState(meta) {
        let rect = null;
        let maximized = 0;
        let fullscreen = false;
        try { rect = _rectOf(meta.get_frame_rect()); } catch (_e) {}
        try { maximized = Number(windowMaximizeFlags(meta)) || 0; }
        catch (_e) {}
        try { fullscreen = Boolean(meta.is_fullscreen?.()); } catch (_e) {}
        return {rect, maximized, fullscreen};
    }

    _readStore() {
        return parseLayouts(
            this._settings?.get_string('terminal-layouts') ?? '');
    }

    _notifyNewer() {
        _notify(_('Terminals'), _('The layouts were saved by a newer '
            + 'version of the extension; they are left unchanged.'));
    }

    /** The Layouts sub-menu: per layout, Restore and Delete…. */
    _fillLayouts() {
        const sub = this._layoutsSub;
        if (!sub) return;
        sub.menu.removeAll();
        const store = this._readStore();
        if (store.newer) {
            sub.menu.addMenuItem(this._note(_('Saved by a newer version '
                + 'of the extension')));
            return;
        }
        if (!store.layouts.length) {
            sub.menu.addMenuItem(this._note(_('No saved layout')));
            return;
        }
        const auto = this._settings?.get_string(
            'terminal-layout-autorestore') ?? '';
        for (const l of store.layouts) {
            let text = fill(_('Restore “{name}” ({n} window(s))'),
                {name: l.name, n: l.windows.length});
            if (l.name === auto) text += ` · ${_('at login')}`;
            const restore = new PopupMenu.PopupMenuItem(text);
            restore.connect('activate', () => this._restoreLayout(l.name));
            sub.menu.addMenuItem(restore);
            const del = new PopupMenu.PopupMenuItem(
                fill(_('Delete “{name}”…'), {name: l.name}));
            del.connect('activate', () => this._confirmDeleteLayout(l.name));
            sub.menu.addMenuItem(del);
        }
    }

    /** Asks the name of the layout to save, a free one proposed. */
    _askSaveLayout() {
        const store = this._readStore();
        if (store.newer) {
            this._notifyNewer();
            return null;
        }
        const dlg = new RenameDialog({
            title: _('Save the terminal layout'),
            value: defaultLayoutName(this._displayInfo().displays.length,
                store.layouts.map(l => l.name)),
            hint: _('layout name'),
            onConfirm: text => this._onLayoutName(text),
        });
        dlg.open();
        return dlg;
    }

    /** Saves under `text`, asking first when the name is taken. */
    _onLayoutName(text) {
        const name = normalizeLayoutName(text);
        if (!name) {
            _notify(_('Terminals'),
                _('A layout needs a name; nothing was saved.'));
            return null;
        }
        if (!findLayout(this._readStore().layouts, name))
            return this._saveLayout(name);
        const dlg = new ConfirmDialog({
            title: _('Replace this layout?'),
            body: fill(_('The layout “{name}” exists; the windows open now '
                + 'replace it.'), {name}),
            confirmLabel: _('Replace'),
            onConfirm: () => this._saveLayout(name),
        });
        dlg.open();
        return dlg;
    }

    /**
     * Records the open terminal windows as layout `name`. The geometry is
     * read at once; the shells' folders come from one probe, after which
     * the store is read again, so a change made meanwhile is kept.
     */
    async _saveLayout(name) {
        const windows = this._windows().map(({record, meta}) =>
            ({record, ...this._windowState(meta)}));
        const {displays} = this._displayInfo();
        if (!windows.length) {
            _notify(_('Terminals'), _('No terminal window to save.'));
            return false;
        }
        let apps = [];
        try {
            apps = await probeTerminals({io: this._makeIo(null),
                uiPids: windows.map(w => w.record.pid)});
        } catch (e) {
            console.log(`[ERPLibreHome:terminals] layout probe: ${e.message}`);
        }
        if (this._destroyed) return false;
        const layout = captureLayout({name,
            savedAt: new Date().toISOString(), windows, apps, displays,
            home: GLib.get_home_dir()});
        if (!layout.windows.length) {
            _notify(_('Terminals'), _('No terminal window to save.'));
            return false;
        }
        const store = this._readStore();
        if (store.newer) {
            this._notifyNewer();
            return false;
        }
        const res = upsertLayout(store.layouts, layout);
        if (!res) {
            _notify(_('Terminals'), fill(_('{max} layouts are saved '
                + 'already; delete one first.'), {max: MAX_LAYOUTS}));
            return false;
        }
        this._settings?.set_string('terminal-layouts',
            serializeLayouts(res.layouts));
        const folders = layout.windows.reduce((n, e) => n + e.cwds.length,
            0);
        _notify(_('Terminals'), fill(_('Layout “{name}” saved: {n} '
            + 'window(s), {f} folder(s).'), {name,
            n: layout.windows.length, f: folders}));
        return true;
    }

    _confirmDeleteLayout(name) {
        const dlg = new ConfirmDialog({
            title: _('Delete this layout?'),
            body: fill(_('The layout “{name}” is deleted; no window '
                + 'closes.'), {name}),
            confirmLabel: _('Delete'),
            onConfirm: () => this._deleteLayout(name),
        });
        dlg.open();
        return dlg;
    }

    /** Deletes layout `name`, and the restore at login that names it. */
    _deleteLayout(name) {
        const res = deleteFromStore(
            this._settings?.get_string('terminal-layouts') ?? '', name);
        if (!res) {
            this._notifyNewer();
            return false;
        }
        if (res.removed)
            this._settings?.set_string('terminal-layouts', res.text);
        if (this._settings?.get_string('terminal-layout-autorestore')
            === name)
            this._settings.set_string('terminal-layout-autorestore', '');
        return res.removed;
    }

    /**
     * Schedules the restore at login of the layout
     * `terminal-layout-autorestore` names, while the restore at login of
     * this Shell process is pending (_login); the key is read again when
     * the delay ends. The restore, or a start with the key empty, ends
     * the pending state; a destroy before the delay ends leaves it to the
     * next instance.
     */
    async _startAutoRestore() {
        if (!this._settings) return false;
        await _claimLogin();
        if (!_login.pending || this._destroyed) return false;
        if (!this._settings.get_string('terminal-layout-autorestore')) {
            _login.pending = false;
            return false;
        }
        this._autoTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
            AUTORESTORE_DELAY_MS, () => {
                this._autoTimer = 0;
                if (!_login.pending) return GLib.SOURCE_REMOVE;
                _login.pending = false;
                const name = this._settings?.get_string(
                    'terminal-layout-autorestore');
                if (name) this._restoreLayout(name);
                return GLib.SOURCE_REMOVE;
            });
        return true;
    }

    _cancelRestore() {
        const run = this._restoring;
        if (!run) return;
        run.cancelled = true;
        for (const stop of [...run.cleanups]) stop(null);
        this._restoring = null;
    }

    /**
     * Restores layout `name`: one restore at a time. Resolves to the
     * report of restoreSummary, null when nothing ran or the restore was
     * cancelled.
     */
    async _restoreLayout(name) {
        if (this._restoring) {
            _notify(_('Terminals'),
                _('A layout is already being restored.'));
            return null;
        }
        const layout = findLayout(this._readStore().layouts, name);
        if (!layout) {
            _notify(_('Terminals'), fill(_('No layout named “{name}”.'),
                {name}));
            return null;
        }
        const run = {cancelled: false, cleanups: new Set(),
            workspaces: new Map()};
        this._restoring = run;
        try {
            return await this._runRestore(layout, run);
        } finally {
            if (this._restoring === run) this._restoring = null;
        }
    }

    async _runRestore(layout, run) {
        const home = GLib.get_home_dir();
        const {displays, primary} = this._displayInfo();
        const live = this._windows().map(({record, meta}) => ({
            id: record.id, app: record.app, title: record.title,
            rect: this._windowState(meta).rect}));
        const plan = planRestore({layout, live, displays, primary, home});
        const report = {moved: 0, opened: 0, lost: 0, failed: 0, dropped: 0,
            skipped: plan.skipped, displaced: plan.displaced};
        for (const step of restoreSteps(plan)) {
            if (run.cancelled) return null;
            if (step.kind === 'move') {
                const meta = this._liveWindow(step.id);
                if (meta && this._place(meta, step.target, run))
                    report.moved++;
                continue;
            }
            const r = await this._openEntry(step, run, home);
            for (const k of ['opened', 'lost', 'failed', 'dropped'])
                report[k] += r[k];
        }
        if (run.cancelled) return null;
        _notify(_('Terminals'), restoreSummary(layout.name, report));
        return report;
    }

    /**
     * Opens the window of one saved entry, and its tabs or extra windows
     * (openCommands), each placed at the entry's target. The terminal is
     * the saved one when installed, else the one findTerminal picks; a
     * window of a terminal outside TERMINAL_APPS cannot be recognised,
     * so it opens unplaced. Returns the counts of restoreSummary.
     */
    async _openEntry({entry, target}, run, home) {
        const r = {opened: 0, lost: 0, failed: 0, dropped: 0};
        const terminal = await findTerminal(entry.app);
        if (!terminal || run.cancelled) {
            r.failed = 1;
            return r;
        }
        const cmds = openCommands({terminal, cwds: entry.cwds, home});
        r.dropped = cmds.dropped;
        const app = terminalAppOf(terminal);
        const argvs = [cmds.window, ...cmds.extraWindows];
        for (const [k, argv] of argvs.entries()) {
            const meta = await this._spawnAndWait(argv, app, run);
            if (run.cancelled) return r;
            if (meta === false) {
                if (k === 0) r.failed = 1;
                continue;
            }
            if (k === 0) r.opened = 1;
            // A terminal the extension does not recognise (xterm) is
            // opened and left where it appears: it is not lost.
            if (!meta) {
                if (k === 0 && app) r.lost = 1;
                continue;
            }
            this._place(meta, target, run);
            if (k !== 0 || !cmds.tabs.length) continue;
            try { this._extension?._activateWindow?.(meta); } catch (_e) {}
            await this._sleep(run, TAB_DELAY_MS);
            for (const tab of cmds.tabs) {
                if (run.cancelled) return r;
                await spawnDetached(tab, {notify: _notify,
                    title: _('Terminals')});
            }
        }
        return r;
    }

    /**
     * Starts `argv` and resolves to the new window of terminal `app`
     * (null when none appears within WINDOW_WAIT_MS, or `app` is not
     * one the extension recognises), false when the start fails.
     */
    async _spawnAndWait(argv, app, run) {
        const known = new Set(this._windows().map(w => w.record.id));
        const waiter = app ? this._waitForWindow(app, known, run) : null;
        const ok = await spawnDetached(argv, {notify: _notify,
            title: _('Terminals')});
        if (!ok) {
            waiter?.stop(null);
            return false;
        }
        return waiter ? waiter.promise : null;
    }

    /**
     * Waits for a window of terminal `app` whose id is not in `known`.
     * Each created window is examined once Mutter emits its 'shown'
     * signal, or SHOWN_FALLBACK_MS after its creation, by when its
     * identifiers are set and its first placement is done. Returns
     * {promise, stop}; `stop(value)` resolves the promise with `value`
     * and disconnects everything, as does WINDOW_WAIT_MS, a match, or the
     * cancellation of `run`.
     */
    _waitForWindow(app, known, run) {
        const sigs = [];
        const timers = new Set();
        let done = false;
        let resolveFn;
        const promise = new Promise(r => { resolveFn = r; });
        const stop = value => {
            if (done) return;
            done = true;
            for (const [obj, id] of sigs) {
                try { obj.disconnect(id); } catch (_e) {}
            }
            for (const id of timers) GLib.source_remove(id);
            timers.clear();
            run.cleanups.delete(stop);
            resolveFn(value);
        };
        run.cleanups.add(stop);
        const later = (ms, fn) => {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                timers.delete(id);
                fn();
                return GLib.SOURCE_REMOVE;
            });
            timers.add(id);
        };
        const check = win => {
            if (done) return;
            const rec = describeWindow(win);
            if (rec.app === app && !known.has(rec.id)) stop(win);
        };
        const onCreated = (_d, win) => {
            if (done || !win) return;
            let seen = false;
            const once = () => {
                if (seen) return;
                seen = true;
                check(win);
            };
            try {
                sigs.push([win, win.connect('shown', once)]);
            } catch (_e) {}
            later(SHOWN_FALLBACK_MS, once);
        };
        const display = globalThis.global?.display;
        try {
            if (typeof display?.connect === 'function') {
                sigs.push([display,
                    display.connect('window-created', onCreated)]);
            }
        } catch (_e) {}
        later(WINDOW_WAIT_MS, () => stop(null));
        return {promise, stop};
    }

    /** Resolves after `ms`, or at once when `run` is cancelled. */
    _sleep(run, ms) {
        return new Promise(resolve => {
            let id = 0;
            const stop = () => {
                if (id) GLib.source_remove(id);
                id = 0;
                run.cleanups.delete(stop);
                resolve();
            };
            run.cleanups.add(stop);
            id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                id = 0;
                stop();
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    /**
     * The index of the workspace that receives the windows of saved
     * workspace `want` in restore `run`, null when there is no workspace
     * manager. The first window of a saved workspace picks it
     * (workspacePlan, appending what that asks) and `run.workspaces`
     * keeps the Meta.Workspace, not its index: GNOME may remove an empty
     * workspace below it meanwhile, which shifts every index above.
     */
    _workspaceIndex(want, run) {
        const wsMgr = globalThis.global?.workspace_manager;
        if (!wsMgr) return null;
        const count = () => wsMgr.get_n_workspaces?.() ?? wsMgr.n_workspaces;
        const byIndex = i => wsMgr.get_workspace_by_index?.(i) ?? null;
        const held = run?.workspaces?.get(want);
        if (held) {
            for (let i = 0; i < count(); i++)
                if (byIndex(i) === held) return i;
        }
        let dynamic = false;
        try {
            dynamic = Meta.prefs_get_dynamic_workspaces?.() === true;
        } catch (_e) {}
        const n = count();
        // The tracker of dynamic workspaces ignores the windows on every
        // workspace; so does this test of the last one.
        let lastEmpty = false;
        try {
            const own = (byIndex(n - 1)?.list_windows?.() ?? [])
                .filter(w => !w.is_on_all_workspaces?.());
            lastEmpty = own.length === 0;
        } catch (_e) {}
        const plan = workspacePlan(want, n, dynamic, lastEmpty);
        const time = globalThis.global?.get_current_time?.() ?? 0;
        for (let i = 0; i < plan.add; i++)
            wsMgr.append_new_workspace(false, time);
        const ws = byIndex(plan.index);
        if (ws) run?.workspaces?.set(want, ws);
        return plan.index;
    }

    /**
     * Puts `meta` at `target` (targetFor): its workspace (_workspaceIndex;
     * every workspace for a sticky one; left as it is for none), its
     * monitor, its rectangle on an unmaximized window, then its maximized
     * and fullscreen states. A window that asked to be on every workspace
     * and whose entry is not sticky stops asking; one Mutter keeps on
     * every workspace because of its screen (is_always_on_all_workspaces)
     * is not made sticky, so it does not stay on every workspace once on
     * the primary screen. Returns false when Mutter refuses a step.
     */
    _place(meta, target, run = null) {
        try {
            if (meta.is_fullscreen?.()) meta.unmake_fullscreen?.();
            if (target.sticky) {
                meta.stick?.();
            } else {
                if (meta.is_on_all_workspaces?.()
                    && !meta.is_always_on_all_workspaces?.())
                    meta.unstick?.();
                if (Number.isInteger(target.workspace)) {
                    const index = this._workspaceIndex(target.workspace, run);
                    if (Number.isInteger(index))
                        meta.change_workspace_by_index(index, false);
                }
            }
            if (Number.isInteger(target.monitorIndex)
                && meta.get_monitor?.() !== target.monitorIndex)
                meta.move_to_monitor(target.monitorIndex);
            unmaximizeWindow(meta, Meta);
            const {x, y, w, h} = target.rect;
            meta.move_resize_frame(true, x, y, w, h);
            maximizeWindow(meta, Meta, target.maximized);
            if (target.fullscreen) meta.make_fullscreen?.();
            return true;
        } catch (e) {
            console.log(`[ERPLibreHome:terminals] place: ${e.message}`);
            return false;
        }
    }
});

export const indicatorDescriptor = {
    id: 'terminals',
    displayName: 'Terminals',
    defaultEnabled: true,
    ctor: (opts) => new TerminalsIndicator(opts),
};
