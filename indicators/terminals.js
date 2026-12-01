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
import {NAMES_KEY, WM_PREFS_SCHEMA, systemSettings}
    from '../lib/workspaces.js';
import {parseList} from '../lib/settings.js';
import {findTerminalFor, runProcess, spawnDetached}
    from '../lib/spawn.js';
import {buildNewTerminalArgv, describeWindow}
    from '../lib/terminal-app.js';
import {projectRootFrom, makeGioReadLink} from '../lib/project-root.js';
import {makeGioIo, probeTerminals, probeDrm, namePciCards, isSameProcess}
    from '../lib/terminal-probe.js';
import {monitorsFromManager, monitorsFromCount, monitorManagerOf}
    from '../lib/monitor-info.js';
import {buildModel, fill, screenTitle, screenGpuLine, windowLabel, tabLabel,
    appLabel, totalLabel, shortenPath} from '../lib/terminal-model.js';
import {ConfirmDialog} from '../ui/confirm-dialog.js';

// See indicators/controller.js for the rationale of the random suffix.
const _GTYPE_SUFFIX = Math.floor(Math.random() * 1e9).toString(36);

// Recent folders offered by "New terminal", from `recent-paths`.
const RECENT_CAP = 5;

// Delay that gathers the window signals of one burst into one badge count.
const BADGE_DEBOUNCE_MS = 300;

// pci.ids names, kept across menu openings: 'vvvv:dddd' → names.
const _pciNames = new Map();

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
 *    and the GPU driving it; each window can be focused or closed;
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
 * Options beyond the indicator's usual ones: `makeIo(cancellable)` gives
 * the `io` of lib/terminal-probe.js (Gio's by default) and `screens()`
 * the monitor list of lib/monitor-info.js (Mutter's by default), so tests
 * run the indicator on fixtures.
 */
export const TerminalsIndicator = GObject.registerClass(
{GTypeName: `SDT_TerminalsIndicator_${_GTYPE_SUFFIX}`},
class TerminalsIndicator extends PanelMenu.Button {
    _init({extension, openPrefs, iconName = 'utilities-terminal-symbolic',
        makeIo = null, screens = null} = {}) {
        super._init(0.0, 'ERPLibre Home Terminals');
        this._extension = extension;
        this._openPrefs = openPrefs;
        this._settings = extension?.getSettings ? extension.getSettings()
            : null;
        this._makeIo = makeIo ?? (c => makeGioIo(Gio, c));
        this._screens = screens ?? (() => this._mutterScreens());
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
    }

    destroy() {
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
        s.removeAll();

        if (!windows.length) {
            s.addMenuItem(this._note(_('No terminal window')));
            return;
        }

        for (const screen of model.screens) {
            s.addMenuItem(this._header(screenTitle(screen)));
            s.addMenuItem(this._note(screenGpuLine(screen)));
            for (const w of screen.windows)
                s.addMenuItem(this._windowItem(w));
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

    _windowItem(w) {
        const sub = new PopupMenu.PopupSubMenuMenuItem(
            windowLabel(w, this._workspaceNames()));
        const focus = new PopupMenu.PopupMenuItem(_('Focus'));
        focus.connect('activate', () => this._focus(this._liveWindow(w.id)));
        sub.menu.addMenuItem(focus);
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
});

export const indicatorDescriptor = {
    id: 'terminals',
    displayName: 'Terminals',
    defaultEnabled: true,
    ctor: (opts) => new TerminalsIndicator(opts),
};
