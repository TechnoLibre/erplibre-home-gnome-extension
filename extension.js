/**
 * ERPLibre Home — GNOME Shell Extension
 *
 * Registry-based: each panel button is an indicator module under
 * indicators/. extension.js wires the D-Bus interface, instantiates
 * indicators based on GSettings, and reacts to live toggles. The
 * workspace layout runs apart from them: it may keep running while the
 * screen is locked, where nothing else of the extension does
 * (_syncSession).
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';

import {IndicatorRegistry} from './lib/registry.js';
import {runMigrationGjs} from './lib/settings.js';
import {parseObject} from './lib/settings.js';
import {exportSettingsAsObj, SCHEMA_KEYS} from './lib/settings.js';
import {Debouncer, gitPull, gitAbortRebase, gitCommitPush, readSyncFile,
    writeSyncFile} from './lib/git-sync.js';
import {setGettext, setNgettext, _} from './lib/i18n.js';
import {resolveLinks, makeGioReadLink} from './lib/project-root.js';
import {withUuid} from './lib/auto-reload.js';
import {AutoReloadController} from './lib/auto-reload-shell.js';
import {ClaudeStateWatcher} from './lib/claude-state.js';
import {InventoryService} from './lib/inventory-service.js';
import {listMpvEntriesSync, sendMpvCommand} from './lib/mpv-state.js';
import {migrateGridPrefix, runSchemaMigrations} from './lib/migrations.js';
import {PANEL_SPACING_KEY, applyPanelSpacing} from './lib/panel-style.js';
import {WorkspaceLayoutController} from './lib/workspace-layout-shell.js';
import {KEEP_WHEN_LOCKED_KEY} from './lib/workspace-layout.js';
import {windowMaximizeFlags, maximizeWindow, defaultSeat}
    from './lib/shell-compat.js';
import {tileBox, TilePlacement, focusedWindowRect}
    from './lib/tile-window.js';
import {indicatorDescriptor as controllerDescriptor}
    from './indicators/controller.js';
import {indicatorDescriptor as pencilDescriptor}
    from './indicators/pencil.js';
import {indicatorDescriptor as mediaDescriptor}
    from './indicators/media.js';
import {indicatorDescriptor as erplibreDescriptor}
    from './indicators/erplibre.js';
import {indicatorDescriptor as networkDescriptor}
    from './indicators/network.js';
import {indicatorDescriptor as deviceDescriptor}
    from './indicators/device.js';
import {indicatorDescriptor as summaryDescriptor}
    from './indicators/summary.js';
import {indicatorDescriptor as workspacesDescriptor, openWorkspaceRename}
    from './indicators/workspaces.js';
import {COLORS_KEY, NAMES_KEY, WM_PREFS_SCHEMA, WORKSPACE_PALETTE,
    normalizeColor, systemSettings} from './lib/workspaces.js';
import {GRID_FIXED_KEY, GRID_SHOW_COLUMN_KEY, GRID_SHOW_LINE_KEY,
    LAYOUT_KEY} from './lib/workspace-layout.js';
import {workspacesSnapshot} from './lib/workspace-snapshot.js';
import {indicatorDescriptor as terminalsDescriptor}
    from './indicators/terminals.js';
import {describeWindow} from './lib/terminal-app.js';
import {restoreSteps} from './lib/terminal-layout.js';
import {makeGioIo, probeTerminals} from './lib/terminal-probe.js';
import {attachCwds, displayAt, parseOptions, parseRestorePayload,
    placementBox, planLayout, raiseOrder, windowRecord}
    from './lib/window-layout.js';
import {UnmaximizedRects} from './lib/unmaximized-rects.js';
import {WINDOW_WAIT_MS, cancelRun, mutterDisplays, mutterScreens, newRun,
    openEntry, placeScreenAndWorkspace, rectOf}
    from './lib/window-restore.js';
import {TERMINAL_LABELS_KEY, parseLabels, resolveLabels, serializeLabels,
    terminalsList, withLabel} from './lib/terminal-labels.js';
import {RenameDialog} from './ui/rename-dialog.js';
import {TRACKER_UUID, trackerIndicator, trackerStatus, addTrackerTimer,
    timerRecord} from './lib/tracker-status.js';
import {parsePayload} from './lib/probe-log.js';
import {ProbeLogDialog} from './ui/probe-log-dialog.js';
import {closeOpenDialogs} from './ui/open-dialogs.js';

const MAIN_UUID = 'erplibre-home@technolibre.ca';
const RELOAD_UUID_PREFIX = 'erplibre-home-reload-';
const EXTENSION_TYPE_PER_USER = 2;

// The keys whose change is written to the sync repository: every key the
// export carries but the migration bookkeeping, which each machine runs.
const SYNCED_KEYS = new Set(SCHEMA_KEYS.filter(k =>
    k !== 'schema-version' && k !== 'migration-done'));

/**
 * The key of a saved terminal being reopened by a restore: its app and
 * its folders, which tell it from another saved terminal.
 */
function _openKey(entry) {
    return [entry.app, ...entry.cwds].join('\n');
}

/**
 * Whether `sessionMode` (Main.sessionMode) is the lock screen: its
 * `isLocked` flag, or the `unlock-dialog` mode itself. A missing
 * session mode counts as unlocked.
 */
export function sessionLocked(sessionMode) {
    if (!sessionMode) return false;
    return sessionMode.isLocked === true
        || sessionMode.currentMode === 'unlock-dialog';
}

const IFACE_XML = `
<node>
  <interface name="org.gnome.Shell.Extensions.ERPLibreHome">
    <method name="TileWindow">
      <arg type="i" direction="in" name="gridCols"/>
      <arg type="i" direction="in" name="gridRows"/>
      <arg type="i" direction="in" name="col1"/>
      <arg type="i" direction="in" name="row1"/>
      <arg type="i" direction="in" name="col2"/>
      <arg type="i" direction="in" name="row2"/>
      <arg type="b" direction="out" name="success"/>
    </method>
    <method name="GetMonitorGeometry">
      <arg type="i" direction="out" name="x"/>
      <arg type="i" direction="out" name="y"/>
      <arg type="i" direction="out" name="width"/>
      <arg type="i" direction="out" name="height"/>
    </method>
    <method name="GetGridSize">
      <arg type="i" direction="in" name="gridCols"/>
      <arg type="i" direction="in" name="gridRows"/>
      <arg type="i" direction="out" name="cellW"/>
      <arg type="i" direction="out" name="cellH"/>
    </method>
    <method name="GetFocusedWindowRect">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="ListTrackerTimers"><arg type="s" direction="out" name="json"/></method>
    <method name="ToggleTrackerTimer">
      <arg type="s" direction="in" name="id"/>
      <arg type="b" direction="out" name="success"/>
    </method>
    <method name="AddTrackerTimer"><arg type="s" direction="out" name="id"/></method>
    <method name="HotReload"><arg type="s" direction="out" name="newUuid"/></method>
    <method name="HotExit"><arg type="b" direction="out" name="success"/></method>
    <method name="ResetAllTrackerTimers"><arg type="b" direction="out" name="success"/></method>
    <method name="TrackerStatus"><arg type="s" direction="out" name="json"/></method>
    <method name="AddTrackerTimerWithReason"><arg type="s" direction="out" name="json"/></method>
    <method name="ShowProbeLog">
      <arg type="s" direction="in" name="probe_id"/>
      <arg type="s" direction="in" name="payload_json"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="ShowAlertHistory">
      <arg type="s" direction="in" name="payload_json"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="ListWindows"><arg type="s" direction="out" name="json"/></method>
    <method name="GetWorkspaces"><arg type="s" direction="out" name="json"/></method>
    <method name="RenameWorkspace">
      <arg type="i" direction="in" name="index"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="ActivateWorkspace">
      <arg type="i" direction="in" name="index"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="ListTerminals"><arg type="s" direction="out" name="json"/></method>
    <method name="RenameTerminal">
      <arg type="s" direction="in" name="id"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="SetTerminalColor">
      <arg type="s" direction="in" name="id"/>
      <arg type="s" direction="in" name="color"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="ApplyLayout">
      <arg type="s" direction="in" name="json"/>
      <arg type="i" direction="out" name="matched"/>
    </method>
    <method name="CaptureLayout">
      <arg type="s" direction="in" name="options"/>
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="RestoreLayout">
      <arg type="s" direction="in" name="payload"/>
      <arg type="i" direction="out" name="placed"/>
    </method>
    <method name="GetFocusedWindowClass"><arg type="s" direction="out" name="wmClass"/></method>
    <method name="OpenPath">
      <arg type="s" direction="in" name="path"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="OpenFilm">
      <arg type="s" direction="in" name="film_id"/>
      <arg type="s" direction="in" name="player"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="OpenMedia">
      <arg type="s" direction="in" name="media_id"/>
      <arg type="s" direction="in" name="player"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="OpenInstance">
      <arg type="s" direction="in" name="id"/>
      <arg type="s" direction="in" name="action"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="ScanNetwork">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="ListDevices">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="ListPaths">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="ListFilms">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="ListMedia">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="ListInstances">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="FocusClaudeSession">
      <arg type="s" direction="in" name="session_id"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="GetFocusedWindowId">
      <arg type="s" direction="out" name="id"/>
    </method>
    <method name="SetClaudeSessionWindow">
      <arg type="s" direction="in" name="session_id"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="AcceptClaudeSession">
      <arg type="s" direction="in" name="session_id"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="KillClaudeSession">
      <arg type="s" direction="in" name="session_id"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="DebugClaudeIndex">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="RenameClaudeSession">
      <arg type="s" direction="in" name="session_id"/>
      <arg type="s" direction="in" name="description"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="ListMpvSessions">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="MpvSendCommand">
      <arg type="i" direction="in" name="pid"/>
      <arg type="s" direction="in" name="command"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="FocusWindowById">
      <arg type="s" direction="in" name="window_id"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
    <method name="SendKeysToWindow">
      <arg type="s" direction="in" name="window_id"/>
      <arg type="s" direction="in" name="text"/>
      <arg type="b" direction="out" name="ok"/>
    </method>
  </interface>
</node>`;

export default class ERPLibreHomeExtension extends Extension {
    #dbus = null;
    #registrationId = 0;
    #indicators = new Map();
    #registry = null;
    #settings = null;
    #signalIds = [];
    #claudeState = null;
    #inventory = null;
    #configSource = null;
    #workspaceLayout = null;
    #userActive = false;
    #sessionModeId = 0;
    #keepLockedId = 0;
    // Meta.Window -> its TilePlacement while it settles.
    #tilings = new Map();
    // The RestoreLayout in progress (lib/window-restore.js newRun).
    #layoutRun = null;
    // _openKey -> Date.now() until which a terminal spawned by a restore
    // may still bring its window: a later restore does not open it again.
    #pendingOpens = new Map();
    // The automatic hot reload on a new commit, from enable to disable;
    // it watches while the user part runs.
    #autoReload = null;
    // The frame each window takes back out of the maximized state, from
    // enable to disable, so a lock screen does not forget it
    // (lib/unmaximized-rects.js).
    #unmaximized = null;

    enable() {
        this.#settings = this.getSettings();
        setGettext((s) => this.gettext ? this.gettext(s) : s);
        setNgettext(this.ngettext
            ? (s, p, n) => this.ngettext(s, p, n) : null);
        // Sync schema migrations must run BEFORE indicators load
        // (they read enable-${id} keys that the migrations may
        // have just populated). The async legacy-JSON migration
        // can stay fire-and-forget.
        runSchemaMigrations(this.#settings, m =>
            console.log(`[ERPLibreHome] schema: ${m}`));
        // Before the layout part reads the grid switches.
        try {
            if (migrateGridPrefix(this.#settings))
                console.log('[ERPLibreHome] grid prefix: the column kept');
        } catch (e) {
            console.log(`[ERPLibreHome] grid prefix migration failed: ${
                e.message}`);
        }
        runMigrationGjs(this.#settings).catch(e =>
            console.log(`[ERPLibreHome] migration failed: ${e.message}`));

        this.#keepLockedId = this.#settings.connect(
            `changed::${KEEP_WHEN_LOCKED_KEY}`, () => this._syncSession());
        this.#sessionModeId = Main.sessionMode?.connect?.('updated',
            () => this._syncSession()) ?? 0;
        this._startAutoReload();
        try {
            this.#unmaximized = new UnmaximizedRects(global.display,
                () => global.display.list_all_windows?.()
                    ?? this._collectAllWindows());
            this.#unmaximized.start();
        } catch (e) {
            console.log(`[ERPLibreHome] unmaximized frames: ${e.message}`);
        }
        this._syncSession();
        console.log('[ERPLibreHome] enabled');
    }

    /**
     * Brings the two parts of the extension to what the session mode
     * and `keep-active-when-locked` ask for. The user part (_startUser:
     * D-Bus interface, indicators and their menus, notifications, git
     * sync, Claude state watch, inventory service) runs only while the
     * screen is unlocked. The layout part (_startLayout: Mutter's
     * workspace layout, the grid switch animation, the grid's dynamic
     * workspace policy) runs while unlocked, and while locked when the
     * key is true. A part already in the asked state is left as it is,
     * so a session change that keeps the lock state rebuilds nothing.
     */
    _syncSession() {
        if (!this.#settings) return;
        const locked = sessionLocked(Main.sessionMode);
        let keep = true;
        try {
            keep = this.#settings.get_boolean(KEEP_WHEN_LOCKED_KEY);
        } catch (_e) {}
        const wantUser = !locked;
        const wantLayout = !locked || keep;
        if (!wantUser && this.#userActive) this._stopUser();
        if (!wantLayout && this.#workspaceLayout) this._stopLayout();
        if (wantUser && !this.#userActive) this._startUser();
        if (wantLayout && !this.#workspaceLayout) this._startLayout();
    }

    /** Whether the user part runs: false while the screen is locked. */
    get userActive() {
        return this.#userActive;
    }

    /** Whether the workspace layout controller runs. */
    get layoutActive() {
        return this.#workspaceLayout !== null;
    }

    /**
     * Starts everything the user sees or calls: the D-Bus interface, the
     * git sync, the Claude state watch and its notifications, the
     * inventory service and the panel indicators.
     */
    _startUser() {
        this.#userActive = true;
        this.#autoReload?.resume();
        this.#dbus = Gio.DBusExportedObject.wrapJSObject(IFACE_XML, this);
        this.#registrationId = this.#dbus.export(
            Gio.DBus.session,
            '/org/gnome/Shell/Extensions/ERPLibreHome');

        this._syncDebounce = new Debouncer({delayMs: 5000,
            scheduler: (fn, ms) =>
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms,
                    () => { fn(); return GLib.SOURCE_REMOVE; }),
            canceller: id => GLib.source_remove(id)});

        if (this.#settings.get_boolean('enable-git-sync')) {
            const repo = this.#settings.get_string('git-sync-path');
            if (repo) this._syncPull(repo);
        }

        this.#signalIds.push(this.#settings.connect('changed', (_s, key) => {
            if (SYNCED_KEYS.has(key) && !this._importing)
                this._syncDebounceWrite();
        }));

        if (this.#settings.get_boolean('enable-claude-state-watch')) {
            this.#claudeState = new ClaudeStateWatcher();
            this.#claudeState.start().catch(e =>
                console.log(`[ERPLibreHome] claude-state: ${e.message}`));
            this._notifySeen = new Map(); // sid -> last notif ts (ms)
            this.#claudeState.subscribe(idx =>
                this._maybeNotifyAwaiting(idx));
        }

        // Before the indicators: the device indicator reads its decks.
        try {
            this.#inventory = new InventoryService({
                settings: this.#settings,
                extensionVersion: String(this.metadata?.version ?? ''),
                stateDir: GLib.get_user_state_dir(),
                shellVersion: Config.PACKAGE_VERSION ?? null,
                extensionPath: this.path,
            });
            this.#inventory.connect('announce',
                pending => this._announceConfig(pending));
            this.#inventory.start();
        } catch (e) {
            console.log(`[ERPLibreHome] inventory: ${e.message}`);
        }

        this.#registry = new IndicatorRegistry();
        this.#registry.register(controllerDescriptor);
        this.#registry.register(pencilDescriptor);
        this.#registry.register(mediaDescriptor);
        this.#registry.register(erplibreDescriptor);
        this.#registry.register(networkDescriptor);
        this.#registry.register(deviceDescriptor);
        this.#registry.register(summaryDescriptor);
        this.#registry.register(workspacesDescriptor);
        this.#registry.register(terminalsDescriptor);
        // Future indicators register themselves here via subsequent plans.

        this._buildIndicators();
        this._connectToggleSignals();

        const orderSig = this.#settings.connect('changed::button-order',
            () => this._reorderIndicators());
        this.#signalIds.push(orderSig);

        const ovSig = this.#settings.connect('changed::icon-overrides',
            () => this._reorderIndicators());
        this.#signalIds.push(ovSig);

        const boxSig = this.#settings.connect('changed::panel-box',
            () => this._reorderIndicators());
        this.#signalIds.push(boxSig);

        // Restyles the mounted buttons in place: a remount would rebuild
        // every indicator and close any menu left open.
        const spacingSig = this.#settings.connect(
            `changed::${PANEL_SPACING_KEY}`,
            () => this._applySpacingToAll());
        this.#signalIds.push(spacingSig);
    }

    /**
     * Stops what _startUser started. The D-Bus object goes first, so no
     * call reaches a half-stopped extension; the indicators, their menus
     * and every open dialog of the extension close, whether a menu or
     * D-Bus opened it (ui/open-dialogs.js); the notification source
     * is withdrawn; a pending git sync write runs now.
     */
    _stopUser() {
        this.#userActive = false;
        this.#autoReload?.pause();
        cancelRun(this.#layoutRun);
        this.#layoutRun = null;
        this._cancelTilings();
        if (this.#dbus) {
            this.#dbus.unexport();
            this.#dbus = null;
        }
        for (const id of this.#signalIds) this.#settings?.disconnect(id);
        this.#signalIds = [];
        try { this._syncDebounce?.flush(); } catch (_e) {}
        this._syncDebounce = null;
        for (const ind of this.#indicators.values()) {
            try { ind.destroy(); } catch (e) {
                console.log(`[ERPLibreHome] destroy ${e.message}`);
            }
        }
        this.#indicators.clear();
        this._virtualKeyboard = null;
        closeOpenDialogs();
        this._probeLogDialog = null;
        this._renameDialog = null;
        this._wmPrefs = undefined;
        this._mutterPrefs = undefined;
        try { this.#claudeState?.stop(); } catch (_e) {}
        this.#claudeState = null;
        try { this.#configSource?.destroy(); } catch (_e) {}
        this.#configSource = null;
        try { this.#inventory?.stop(); } catch (_e) {}
        this.#inventory = null;
        this.#registry = null;
    }

    /**
     * Starts the workspace layout controller: Mutter's layout from
     * `workspace-layout`, and in a grid the switch animation and the
     * grid's dynamic workspace policy. The workspaces indicator follows
     * the layout Mutter reports.
     */
    _startLayout() {
        try {
            this.#workspaceLayout = new WorkspaceLayoutController({
                settings: this.#settings,
                log: m => console.log(`[ERPLibreHome] ${m}`),
            });
            this.#workspaceLayout.enable();
        } catch (e) {
            this.#workspaceLayout = null;
            console.log(`[ERPLibreHome] workspace layout: ${e.message}`);
        }
    }

    /**
     * Stops the workspace layout controller: GNOME's layout is written
     * back and GNOME's own dynamic workspace policy runs at its next
     * check.
     */
    _stopLayout() {
        try { this.#workspaceLayout?.disable(); } catch (e) {
            console.log(`[ERPLibreHome] workspace layout: ${e.message}`);
        }
        this.#workspaceLayout = null;
    }

    /**
     * Override the default `gnome-extensions prefs` spawn so that
     * clicking "Open prefs" focuses an already-open prefs window
     * instead of silently no-opping. If the existing window lives
     * on another workspace we activate that workspace first so the
     * user is brought to the window rather than the window being
     * pulled out of the workspace it was placed in.
     */
    openPreferences() {
        try {
            const title = this.metadata?.name || 'ERPLibre Home';
            const ts = global.get_current_time?.() || 0;
            const windows = global.display?.list_all_windows?.() || [];
            for (const w of windows) {
                let t = '';
                try { t = w.get_title?.() || ''; } catch (_e) {}
                if (!t || !t.includes(title)) continue;
                try {
                    const ws = w.get_workspace?.();
                    if (ws && ws !== global.workspace_manager
                            ?.get_active_workspace?.()) {
                        ws.activate(ts);
                    }
                    w.activate(ts);
                    return;
                } catch (e) {
                    console.log(
                        `[ERPLibreHome] focus prefs failed: ${e.message}`);
                }
            }
        } catch (e) {
            console.log(
                `[ERPLibreHome] prefs lookup failed: ${e.message}`);
        }
        super.openPreferences();
    }

    /**
     * Stops both parts, whatever the session mode.
     *
     * metadata.json lists the `unlock-dialog` session mode, so GNOME Shell
     * keeps the extension enabled while the screen is locked instead of
     * calling disable() there. The extension uses it to keep the
     * workspace layout and the grid's dynamic workspace policy running
     * (`keep-active-when-locked`, true by default): disabled at the lock,
     * GNOME's own policy would remove the empty workspaces in the middle
     * of the grid and move the windows that follow to other cells.
     * Nothing of the extension is shown or reachable on the lock screen:
     * entering it stops the user part (_syncSession), the panel
     * indicators, their menus and dialogs, the notifications and the
     * D-Bus interface included; the extension adds no keybinding.
     */
    disable() {
        if (this.#sessionModeId) {
            try {
                Main.sessionMode.disconnect(this.#sessionModeId);
            } catch (_e) {}
            this.#sessionModeId = 0;
        }
        if (this.#keepLockedId) {
            this.#settings?.disconnect(this.#keepLockedId);
            this.#keepLockedId = 0;
        }
        this._stopUser();
        this._stopLayout();
        try { this.#unmaximized?.stop(); } catch (_e) {}
        this.#unmaximized = null;
        try { this.#autoReload?.stop(); } catch (_e) {}
        this.#autoReload = null;
        this.#settings = null;
        console.log('[ERPLibreHome] disabled');
    }

    /**
     * Notifies a revision of the pilot Odoo that waits on the employee
     * (InventoryService `announce`, once per revision), with the action
     * « Apply », or, when Odoo asks at the first pilot report, « Use
     * Odoo's settings » and « Keep my settings ». An action is the click
     * that applies; the deck menu and the preferences offer the same.
     * Before GNOME Shell 46 the notification carries no action.
     */
    _announceConfig(pending) {
        const inventory = this.#inventory;
        if (!pending || !inventory) return;
        const {destinationId: id, revision: rev, label} = pending;
        const asking = pending.ask.length > 0;
        const title = asking
            ? _('Stream Deck: keep your settings or use Odoo\'s?')
            : _('New Stream Deck configuration — {label}')
                .replace('{label}', label);
        const body = asking
            ? _('{label} sets other values for: {keys}')
                .replace('{label}', label)
                .replace('{keys}', pending.ask.join(', '))
            : _('Revision {n} changes: {keys}').replace('{n}', rev)
                .replace('{keys}', pending.keys.join(', '));
        const click = call => () => call().catch(e =>
            console.log(`[ERPLibreHome] inventory config: ${e.message}`));
        const actions = asking
            ? [[_('Use Odoo\'s settings'),
                click(() => inventory.applyConfig(id, rev))],
            [_('Keep my settings'), click(() => inventory.keepLocal(id, rev))]]
            : [[_('Apply'), click(() => inventory.applyConfig(id, rev))]];
        try {
            if (Number.parseInt(Config.PACKAGE_VERSION, 10) < 46)
                throw new Error('no notification action before GNOME 46');
            const source = this._configSource();
            const n = new MessageTray.Notification({source, title, body});
            for (const [text, run] of actions) n.addAction(text, run);
            source.addNotification(n);
        } catch (e) {
            console.log(`[ERPLibreHome] inventory notification: ${e.message}`);
            Main.notify(title, body);
        }
    }

    // The tray source of the configuration notifications, made at the
    // first one and destroyed by disable().
    _configSource() {
        if (!this.#configSource) {
            const source = new MessageTray.Source({title: 'ERPLibre Home',
                iconName: 'input-tablet-symbolic'});
            source.connect('destroy', () => {
                if (this.#configSource === source) this.#configSource = null;
            });
            Main.messageTray.add(source);
            this.#configSource = source;
        }
        return this.#configSource;
    }

    _buildIndicators() {
        const order = this.#registry.orderedIds(
            this.#settings.get_strv('button-order'));
        for (const id of order) {
            if (this.#settings.get_boolean(`enable-${id}`)) {
                this._mount(id);
            }
        }
    }

    _connectToggleSignals() {
        for (const desc of this.#registry.list()) {
            const sig = this.#settings.connect(
                `changed::enable-${desc.id}`,
                () => this._toggleIndicator(desc.id));
            this.#signalIds.push(sig);
        }
    }

    _toggleIndicator(id) {
        const enabled = this.#settings.get_boolean(`enable-${id}`);
        if (enabled && !this.#indicators.has(id)) this._mount(id);
        else if (!enabled && this.#indicators.has(id)) this._unmount(id);
    }

    _mount(id) {
        const desc = this.#registry.get(id);
        if (!desc) return;
        try {
            const overrides = parseObject(
                this.#settings.get_string('icon-overrides'));
            const ind = desc.ctor({
                openPrefs: () => this.openPreferences(),
                extension: this,
                iconName: overrides[id] || undefined,
                claudeState: this.#claudeState,
                inventory: this.#inventory,
            });
            const role = `${this.uuid}-${id}`;
            const box = this.#settings.get_string('panel-box') || 'left';
            // -1 appends. In the left box this lands the indicators just
            // before the centre clock; in right it lands at the system-tray
            // edge.
            Main.panel.addToStatusArea(role, ind, -1, box);
            applyPanelSpacing(ind, this.#settings);
            this.#indicators.set(id, ind);
        } catch (e) {
            console.log(`[ERPLibreHome] mount ${id} failed: ${e.message}`);
        }
    }

    /**
     * Write `panel-icon-spacing` on every button this extension mounted.
     * Only the buttons held in #indicators are touched; the other panel
     * buttons keep the theme's padding.
     */
    _applySpacingToAll() {
        for (const ind of this.#indicators.values())
            applyPanelSpacing(ind, this.#settings);
    }

    _unmount(id) {
        const ind = this.#indicators.get(id);
        if (!ind) return;
        try { ind.destroy(); } catch (_e) {}
        this.#indicators.delete(id);
    }

    _reorderIndicators() {
        const order = this.#registry.orderedIds(
            this.#settings.get_strv('button-order'));
        for (const id of [...this.#indicators.keys()]) this._unmount(id);
        for (const id of order) {
            if (this.#settings.get_boolean(`enable-${id}`)) this._mount(id);
        }
    }

    _syncDebounceWrite() {
        if (!this.#settings.get_boolean('enable-git-sync')) return;
        const repo = this.#settings.get_string('git-sync-path');
        if (!repo) return;
        this._syncDebounce.bump(async () => {
            const obj = exportSettingsAsObj(this.#settings);
            try {
                await writeSyncFile(repo, obj);
                await gitCommitPush(repo, GLib.get_host_name());
            } catch (e) {
                console.log(`[ERPLibreHome] sync failed: ${e.message}`);
            }
        });
    }

    /**
     * Pulls the sync repository, then imports its file. A failed pull
     * (a conflict the rebase could not settle, or no network) aborts the
     * rebase, imports nothing and asks for a manual merge.
     */
    async _syncPull(repo) {
        if (await gitPull(repo)) {
            await this._syncImport(repo);
            return;
        }
        await gitAbortRebase(repo);
        Main.notify('ERPLibre Home',
            _('Settings sync: git pull failed in {repo}. Manual merge required.')
                .replace('{repo}', repo));
    }

    async _syncImport(repo) {
        try {
            const obj = await readSyncFile(repo);
            if (!obj) return;
            const {importSettingsFromObj} =
                await import('./lib/settings.js');
            // What the import sets came from the repository: writing it
            // back would only commit it again.
            this._importing = true;
            try {
                await importSettingsFromObj(this.#settings, obj);
            } finally {
                this._importing = false;
            }
        } catch (e) {
            console.log(`[ERPLibreHome] sync import failed: ${e.message}`);
        }
    }

    // ---------- Tiling D-Bus methods ----------

    /**
     * Tiles the focused window on the box (col1, row1)-(col2, row2) of
     * a gridCols x gridRows grid over its monitor's work area (tileBox):
     * out of fullscreen and maximized, moved inside the work area when
     * its client keeps it larger than the box, and placed again while
     * its state settles (TilePlacement). False without a focused window
     * or for a grid without a cell; corners are clamped to the grid.
     */
    TileWindow(gridCols, gridRows, col1, row1, col2, row2) {
        const win = global.display.focus_window;
        if (!win) return false;
        const workArea = win.get_work_area_for_monitor(win.get_monitor());
        const box = tileBox(workArea, gridCols, gridRows, col1, row1,
            col2, row2);
        if (!box) return false;
        this.#tilings.get(win)?.cancel();
        const placement = new TilePlacement(win, box, workArea, {Meta, GLib},
            () => {
                if (this.#tilings.get(win) === placement)
                    this.#tilings.delete(win);
            });
        this.#tilings.set(win, placement);
        placement.start();
        return true;
    }

    /** Ends the placements still settling; their windows stay put. */
    _cancelTilings() {
        for (const placement of [...this.#tilings.values()])
            placement.cancel();
        this.#tilings.clear();
    }

    /**
     * The focused window's frame and its monitor's work area, as JSON
     * (lib/tile-window.js focusedWindowRect): the deck draws the window
     * over its tiling grid.
     */
    GetFocusedWindowRect() {
        return JSON.stringify(focusedWindowRect(global.display.focus_window));
    }

    GetMonitorGeometry() {
        const mon = global.display.get_primary_monitor();
        const wa = Main.layoutManager.getWorkAreaForMonitor(mon);
        return [wa.x, wa.y, wa.width, wa.height];
    }

    GetGridSize(gridCols, gridRows) {
        const mon = global.display.get_primary_monitor();
        const wa = Main.layoutManager.getWorkAreaForMonitor(mon);
        return [Math.round(wa.width / gridCols),
                Math.round(wa.height / gridRows)];
    }

    // ---------- Tracker proxy methods ----------
    //
    // ListTrackerTimers, AddTrackerTimer and ResetAllTrackerTimers answer
    // as they always have, '[]', '' and false on any failure, for the
    // decks built against them. TrackerStatus and AddTrackerTimerWithReason
    // answer JSON that carries the reason (lib/tracker-status.js).

    _trackerExtension() {
        try {
            return Main.extensionManager.lookup(TRACKER_UUID) ?? null;
        } catch (_e) { return null; }
    }

    _getTrackerIndicator() {
        return trackerIndicator(this._trackerExtension()).indicator;
    }

    ListTrackerTimers() {
        const ind = this._getTrackerIndicator();
        if (!ind) return '[]';
        return JSON.stringify(ind._timers.map(timerRecord));
    }

    /** JSON `{ok, reason, state, timers}`, see lib/tracker-status.js. */
    TrackerStatus() {
        return JSON.stringify(trackerStatus(this._trackerExtension()));
    }

    ToggleTrackerTimer(id) {
        const ind = this._getTrackerIndicator();
        if (!ind || !Array.isArray(ind._timers)) return false;
        const timer = ind._timers.find(t => t.id === id);
        if (!timer) return false;
        const now = GLib.get_real_time();
        if (timer.running) {
            const elapsed = (now - timer.lastUpdateTime) / 1000000;
            timer.timeElapsed = (timer.timeElapsed || 0) + elapsed;
            timer.running = false;
            timer.lastUpdateTime = null;
            timer.autoResume = false;
        } else {
            timer.running = true;
            timer.lastUpdateTime = now;
        }
        const ui = ind._timerUIElements?.get?.(timer.id);
        if (ui?.playPauseIcon) {
            ui.playPauseIcon.icon_name = timer.running
                ? 'media-playback-pause-symbolic'
                : 'media-playback-start-symbolic';
        }
        if (ui?.mainRow) {
            if (timer.running) ui.mainRow.remove_style_class_name('timer-paused');
            else ui.mainRow.add_style_class_name('timer-paused');
        }
        try { ind._saveTimers?.(); } catch (_e) {}
        return true;
    }

    AddTrackerTimer() {
        const res = this._addTrackerTimer();
        return res.ok ? res.id : '';
    }

    /** JSON `{ok, reason, id}`: AddTrackerTimer with its failure reason. */
    AddTrackerTimerWithReason() {
        const {ok, reason, id} = this._addTrackerTimer();
        return JSON.stringify({ok, reason, id});
    }

    /**
     * Adds a Tracker timer, then opens the Tracker's menu on its name
     * entry, emptied and focused. Gives addTrackerTimer's answer; a
     * failure to open the editor leaves the timer added and `ok`.
     */
    _addTrackerTimer() {
        const res = addTrackerTimer(this._trackerExtension());
        if (!res.ok) return res;
        const ind = this._getTrackerIndicator();
        try {
            ind?.menu?.open?.();
            ind?._editTimer?.(res.timer);
            const ui = ind?._timerUIElements?.get?.(res.id);
            const entry = ui?.mainRow
                ? this._findByStyleClass(ui.mainRow, 'name-entry')
                : null;
            if (entry) { entry.set_text(''); entry.grab_key_focus?.(); }
        } catch (_e) {}
        return res;
    }

    ResetAllTrackerTimers() {
        const ind = this._getTrackerIndicator();
        if (!ind || typeof ind._resetAllTimers !== 'function') return false;
        try { ind._resetAllTimers(); return true; } catch (_e) { return false; }
    }

    // ---------- Probe log windows (Stream Deck surveillance) ----------

    /**
     * Opens the log of probe `probeId` from `payloadJson` (see
     * lib/probe-log.js `parsePayload`). False, with a journal line, when
     * the payload is refused; the window then stays as it was.
     */
    ShowProbeLog(probeId, payloadJson) {
        return this._showProbeLog(parsePayload(payloadJson, probeId));
    }

    /** Opens the alert history of every probe from `payloadJson`. */
    ShowAlertHistory(payloadJson) {
        return this._showProbeLog(parsePayload(payloadJson, null));
    }

    /**
     * One log window at a time: a new one replaces the open one, so a
     * deck key pressed twice does not stack modal dialogs.
     */
    _showProbeLog(parsed) {
        if (!parsed.ok) {
            console.log(`[ERPLibreHome] probe log refused: ${parsed.reason}`);
            return false;
        }
        try {
            this._probeLogDialog?.close();
        } catch (_e) {}
        const dialog = new ProbeLogDialog({value: parsed.value});
        this._probeLogDialog = dialog;
        dialog.connect('closed', () => {
            if (this._probeLogDialog === dialog)
                this._probeLogDialog = null;
        });
        // open() is false when the Shell cannot grab the input (screen
        // locked, another grab): the dialog is never shown.
        if (dialog.open() !== false)
            return true;
        this._probeLogDialog = null;
        try { dialog.destroy(); } catch (_e) {}
        return false;
    }

    // ---------- Workspaces (Stream Deck workspace page) ----------

    /**
     * The Gio.Settings of GNOME's workspace names and of Mutter, made on
     * first use and kept until disable(); null when the schema is not
     * installed.
     */
    _gnomeSettings() {
        if (this._wmPrefs === undefined)
            this._wmPrefs = systemSettings(Gio, WM_PREFS_SCHEMA);
        if (this._mutterPrefs === undefined)
            this._mutterPrefs = systemSettings(Gio, 'org.gnome.mutter');
        return {wmPrefs: this._wmPrefs, mutter: this._mutterPrefs};
    }

    /** The workspace manager's number of workspaces, at least 1. */
    _workspaceCount(wsMgr) {
        return Math.max(1, wsMgr?.get_n_workspaces?.()
            ?? wsMgr?.n_workspaces ?? 1);
    }

    /**
     * `index` as a workspace index of the workspace manager, -1 standing
     * for the active one; null when it is out of range.
     */
    _workspaceIndex(index) {
        const wsMgr = global.workspace_manager;
        if (!wsMgr || !Number.isInteger(index)) return null;
        const i = index === -1 ? wsMgr.get_active_workspace_index() : index;
        return i >= 0 && i < this._workspaceCount(wsMgr) ? i : null;
    }

    /**
     * The workspaces as JSON (lib/workspace-snapshot.js
     * `workspacesSnapshot`): what the workspaces indicator shows, read
     * from the same keys and the same workspace manager. '{}' when the
     * Shell gives no workspace manager or a read throws.
     */
    GetWorkspaces() {
        try {
            const wsMgr = global.workspace_manager;
            if (!wsMgr) return '{}';
            const {wmPrefs, mutter} = this._gnomeSettings();
            const s = this.#settings;
            return JSON.stringify(workspacesSnapshot({
                names: wmPrefs?.get_strv(NAMES_KEY) ?? [],
                colors: s.get_strv(COLORS_KEY),
                active: wsMgr.get_active_workspace_index(),
                count: this._workspaceCount(wsMgr),
                mode: s.get_string(LAYOUT_KEY),
                fixed: s.get_string(GRID_FIXED_KEY),
                showRow: s.get_boolean(GRID_SHOW_LINE_KEY),
                showColumn: s.get_boolean(GRID_SHOW_COLUMN_KEY),
                layout: {rows: wsMgr.layout_rows ?? 1,
                    columns: wsMgr.layout_columns ?? -1},
                dynamic: mutter?.get_boolean('dynamic-workspaces') === true,
            }));
        } catch (e) {
            console.log(`[ERPLibreHome] GetWorkspaces: ${e.message}`);
            return '{}';
        }
    }

    /**
     * Opens the rename dialog of the workspaces indicator for workspace
     * `index` (-1: the active one) and answers at once, before the user
     * types: the dialog lives on in the Shell. One dialog at a time: a
     * new one replaces the open one. False for an index out of range,
     * without GNOME's workspace names schema, or when the Shell cannot
     * open the dialog.
     */
    RenameWorkspace(index) {
        const i = this._workspaceIndex(index);
        if (i === null) return false;
        try { this._renameDialog?.close(); } catch (_e) {}
        this._renameDialog = null;
        try {
            const dialog = openWorkspaceRename(
                this._gnomeSettings().wmPrefs, i);
            if (!dialog) return false;
            this._renameDialog = dialog;
            dialog.connect('closed', () => {
                if (this._renameDialog === dialog)
                    this._renameDialog = null;
            });
            return true;
        } catch (e) {
            console.log(`[ERPLibreHome] RenameWorkspace: ${e.message}`);
            return false;
        }
    }

    /**
     * Switches to workspace `index` (-1: the active one, which changes
     * nothing). The timestamp is the display's current time
     * (get_current_time_roundtrip): a D-Bus call carries no input event
     * whose time get_current_time could give. False for an index out of
     * range.
     */
    ActivateWorkspace(index) {
        const i = this._workspaceIndex(index);
        if (i === null) return false;
        try {
            const ws = global.workspace_manager.get_workspace_by_index(i);
            if (!ws) return false;
            const time = global.display?.get_current_time_roundtrip?.()
                ?? global.get_current_time?.() ?? 0;
            ws.activate(time);
            return true;
        } catch (e) {
            console.log(`[ERPLibreHome] ActivateWorkspace: ${e.message}`);
            return false;
        }
    }

    // ---------- Terminals (Stream Deck terminals page) ----------

    /**
     * The terminal windows as describeWindow records with `focused`, and
     * their Meta.Window by id.
     */
    _terminalRecords() {
        let focus = null;
        try { focus = global.display?.focus_window ?? null; } catch (_e) {}
        const metas = new Map();
        const records = [];
        for (const meta of this._terminalWindows()) {
            const r = describeWindow(meta);
            if (!Number.isInteger(r.id) || r.app === null) continue;
            metas.set(r.id, meta);
            records.push({...r, focused: meta === focus});
        }
        return {records, metas};
    }

    /**
     * The stored terminal labels resolved against `records`
     * (lib/terminal-labels.js resolveLabels): a re-match or a prune is
     * written back at once, unless the key holds a newer version, which
     * is read as empty and left as it is. Returns {labels, entries,
     * writable}.
     */
    _resolveTerminalLabels(records) {
        const s = this.#settings;
        const parsed = parseLabels(s?.get_string(TERMINAL_LABELS_KEY));
        const res = resolveLabels(parsed.entries, records);
        if (res.changed && !parsed.newer)
            s.set_string(TERMINAL_LABELS_KEY, serializeLabels(res.entries));
        return {labels: res.labels, entries: res.entries,
            writable: !parsed.newer};
    }

    /**
     * Window id -> {name, color} of the live terminal windows, for the
     * terminals indicator; an empty Map when the key cannot be read.
     */
    _terminalLabelMap() {
        try {
            return this._resolveTerminalLabels(
                this._terminalRecords().records).labels;
        } catch (e) {
            console.log(`[ERPLibreHome] terminal labels: ${e.message}`);
            return new Map();
        }
    }

    /**
     * Writes `change` ({name} or {color}) for terminal window `id` (its
     * stable sequence as text). False when no terminal window has that
     * id or the key holds a newer version.
     */
    _labelTerminal(id, change) {
        const {records} = this._terminalRecords();
        const record = records.find(r => String(r.id) === String(id));
        if (!record) return false;
        const {entries, writable} = this._resolveTerminalLabels(records);
        if (!writable) return false;
        this.#settings.set_string(TERMINAL_LABELS_KEY,
            serializeLabels(withLabel(entries, record, change)));
        return true;
    }

    /**
     * The terminal windows as JSON (lib/terminal-labels.js
     * terminalsList): {palette, terminals}, each terminal with its id,
     * terminal, title, user name and colour, label, workspace, monitor
     * and focus. '{"palette": [...], "terminals": []}' when a read
     * throws.
     */
    ListTerminals() {
        try {
            const {records} = this._terminalRecords();
            const {labels} = this._resolveTerminalLabels(records);
            return JSON.stringify(terminalsList(records, labels,
                WORKSPACE_PALETTE));
        } catch (e) {
            console.log(`[ERPLibreHome] ListTerminals: ${e.message}`);
            return JSON.stringify(terminalsList([], null,
                WORKSPACE_PALETTE));
        }
    }

    /**
     * Opens a dialog that names terminal window `id`, prefilled with its
     * name, its title as the hint, and answers at once, before the user
     * types. Save stores the trimmed text; an empty one gives the window
     * its title back. It shares the one rename dialog of RenameWorkspace:
     * a new one replaces the open one. False for an id that names no
     * terminal window, or when the Shell cannot open the dialog.
     */
    RenameTerminal(id) {
        try {
            const {records} = this._terminalRecords();
            const record = records.find(r => String(r.id) === String(id));
            if (!record) return false;
            const label = this._resolveTerminalLabels(records).labels
                .get(record.id);
            try { this._renameDialog?.close(); } catch (_e) {}
            this._renameDialog = null;
            const dialog = new RenameDialog({
                title: _('Terminal name (empty = window title)'),
                value: label?.name ?? '',
                hint: record.title || _('Terminal'),
                onConfirm: text => this._labelTerminal(id, {name: text}),
            });
            if (dialog.open() === false) {
                try { dialog.destroy(); } catch (_e) {}
                return false;
            }
            this._renameDialog = dialog;
            dialog.connect('closed', () => {
                if (this._renameDialog === dialog)
                    this._renameDialog = null;
            });
            return true;
        } catch (e) {
            console.log(`[ERPLibreHome] RenameTerminal: ${e.message}`);
            return false;
        }
    }

    /**
     * Gives terminal window `id` the colour `color`, a `#rrggbb` (or
     * `#rgb`), '' to clear it. False for another colour text or an id
     * that names no terminal window.
     */
    SetTerminalColor(id, color) {
        try {
            const text = String(color ?? '').trim();
            const c = normalizeColor(text);
            if (text !== '' && c === '') return false;
            return this._labelTerminal(id, {color: c});
        } catch (e) {
            console.log(`[ERPLibreHome] SetTerminalColor: ${e.message}`);
            return false;
        }
    }

    // ---------- D-Bus method extensions ----------

    ListPaths()    { return this.#settings.get_string('paths'); }
    ListFilms()    { return this.#settings.get_string('media'); }
    ListMedia()    { return this.#settings.get_string('media'); }
    /**
     * The remote instances of the `instances` setting, then the local
     * ones the ERPLibre indicator detected (none while it is off), each
     * with the id OpenInstance takes; a local id stays the same across
     * scans.
     */
    ListInstances() {
        const remotes = JSON.parse(
            this.#settings.get_string('instances') || '[]')
            .filter(e => e.type !== 'local');
        const local = this.#indicators.get('erplibre')?._localCache || [];
        return JSON.stringify([...remotes, ...local]);
    }

    OpenPath(path) {
        const ind = this.#indicators.get('pencil');
        if (!ind) return false;
        const all = JSON.parse(this.#settings.get_string('paths') || '[]');
        const entry = all.find(e => e.path === path) || {path, label: ''};
        ind._launch(entry, this.#settings.get_string('terminal-claude-cmd'));
        return true;
    }

    OpenFilm(filmId, player) { return this.OpenMedia(filmId, player); }

    OpenMedia(mediaId, player) {
        const ind = this.#indicators.get('media');
        if (!ind) return false;
        const all = JSON.parse(this.#settings.get_string('media') || '[]');
        const film = all.find(f => f.id === mediaId);
        if (!film) return false;
        ind._launch(film, player === 'mpv' ? 'mpv' : 'browser');
        return true;
    }

    OpenInstance(id, action) {
        const ind = this.#indicators.get('erplibre');
        if (!ind) return false;
        // A saved local entry is only an override: the detected instance,
        // merged with it, comes first.
        const remotes = JSON.parse(this.#settings.get_string('instances') || '[]')
            .filter(e => e.type !== 'local');
        const local = ind._localCache || [];
        const inst = local.find(e => e.id === id) || remotes.find(e => e.id === id);
        if (!inst) return false;
        switch (action) {
            case 'url':           ind._launchBrowser(inst); return true;
            case 'login':         ind._autoLogin(inst);     return true;
            case 'copy_user':     ind._copyAttr(inst, 'username'); return true;
            case 'copy_pass':     ind._copyAttr(inst, 'password'); return true;
            case 'open_keepass':  ind._openInKeepassXC(inst); return true;
            case 'start_server':
                if (inst.type === 'local') {
                    ind._startServer(inst);
                    return true;
                }
                return false;
            default: return false;
        }
    }

    ScanNetwork() {
        const ind = this.#indicators.get('network');
        if (!ind) return '[]';
        ind._startScan();
        return JSON.stringify(ind._scanResult.hosts || []);
    }

    ListDevices() {
        const ind = this.#indicators.get('device');
        if (!ind) return '[]';
        return JSON.stringify(ind._cache || []);
    }

    DebugClaudeIndex() {
        try {
            const idx = this.#claudeState?.getIndex?.()
                ?? {total: 0, byPath: new Map()};
            const sessions = [];
            for (const bucket of idx.byPath?.values?.() || []) {
                for (const s of (bucket.sessions || [])) {
                    sessions.push({
                        session_id: s.session_id,
                        cwd: s.cwd,
                        status: s.status,
                        ts_active: s.ts_active,
                        ts_stop: s.ts_stop,
                        ts_notification: s.ts_notification,
                        description: (s.description || '').slice(0, 60),
                    });
                }
            }
            return JSON.stringify({
                total: idx.total || 0,
                totalActive: idx.totalActive || 0,
                totalAwaitStop: idx.totalAwaitStop || 0,
                totalAwaitNotify: idx.totalAwaitNotify || 0,
                pollIntervalMs: this.#claudeState?._pollIntervalMs ?? -1,
                pollTimer: this.#claudeState?._pollTimer ?? -1,
                sessions,
            });
        } catch (e) {
            return JSON.stringify({error: e.message || String(e)});
        }
    }

    _maybeNotifyAwaiting(idx) {
        if (!this.#settings ||
            !this.#settings.get_boolean('enable-claude-desktop-notify'))
            return;
        const NOTIFY_THROTTLE_MS = 30 * 1000;
        const now = Date.now();
        const seen = this._notifySeen;
        if (!seen) return;
        for (const bucket of idx?.byPath?.values?.() || []) {
            for (const s of (bucket.sessions || [])) {
                if (s.status !== 'awaiting_notification') continue;
                // The notification ts identifies the *event*; throttle
                // by it so we never re-notify for the same hook fire.
                const eventTs = s.ts_notification || 0;
                const last = seen.get(s.session_id) || 0;
                if (eventTs <= last) continue;
                if (now - last < NOTIFY_THROTTLE_MS) continue;
                seen.set(s.session_id, eventTs);
                const desc = s.description || s.last_prompt || s.session_id;
                const body = s.notification_message || desc;
                try {
                    Main.notify(`Claude: ${desc}`.slice(0, 80), body);
                } catch (_e) {}
            }
        }
    }

    GetFocusedWindowId() {
        try {
            const w = global.display.focus_window;
            if (!w) return '';
            const id = w.get_stable_sequence?.() ?? w.get_id?.() ?? 0;
            return String(id);
        } catch (_e) { return ''; }
    }

    /**
     * Overwrite the `window_id` field of a session's state file to
     * whichever window currently has focus. Used by the pencil "Set
     * window" action so the user can correct a mis-captured target.
     */
    /**
     * Rename a session's `description` field. Marks
     * `description_locked: true` so the hook stops overwriting it on
     * later UserPromptSubmit. Empty string clears the lock so the next
     * prompt re-fills the description automatically.
     */
    RenameClaudeSession(sessionId, description) {
        try {
            const state = this._readClaudeState(sessionId);
            if (!state) return false;
            const text = String(description || '').trim().slice(0, 200);
            state.description = text;
            state.description_locked = text.length > 0;
            return this._writeClaudeState(sessionId, state);
        } catch (_e) { return false; }
    }

    SetClaudeSessionWindow(sessionId) {
        try {
            const state = this._readClaudeState(sessionId);
            if (!state) return false;
            const w = global.display.focus_window;
            if (!w) return false;
            const wid = w.get_stable_sequence?.() ?? w.get_id?.() ?? 0;
            if (!wid) return false;
            state.window_id = Number(wid);
            return this._writeClaudeState(sessionId, state);
        } catch (_e) { return false; }
    }

    /**
     * Send SIGTERM to the Claude process backing this session. The
     * SessionEnd hook then deletes the state file as Claude exits;
     * the watcher's PID-liveness sweep handles a hard kill.
     */
    /**
     * Return the list of running mpv sessions launched through the
     * film indicator as a JSON array. Used by the Stream Deck game
     * tiler so it can show one button per active film.
     */
    ListMpvSessions() {
        try {
            return JSON.stringify(listMpvEntriesSync(Gio, GLib));
        } catch (_e) { return '[]'; }
    }

    MpvSendCommand(pid, command) {
        try {
            const id = Number(pid);
            if (!id || id <= 1) return false;
            // Find the matching entry to get its socket.
            // We could re-read state, but since listMpvEntries is
            // async, do a minimal sync read via Gio here.
            const base = GLib.getenv('XDG_STATE_HOME')
                || `${GLib.get_home_dir()}/.local/state`;
            const path = `${base}/erplibre-home/mpv/${id}.json`;
            if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return false;
            const [ok, contents] = GLib.file_get_contents(path);
            if (!ok) return false;
            const entry = JSON.parse(new TextDecoder().decode(contents));
            const socketPath = entry.ipc_socket;
            if (!socketPath) return false;

            // Map shorthand commands to mpv IPC payloads.
            let payload;
            switch (String(command || '').toLowerCase()) {
                case 'play_pause':
                case 'cycle_pause':
                    payload = {command: ['cycle', 'pause']};
                    break;
                case 'play':
                    payload = {command: ['set_property', 'pause', false]};
                    break;
                case 'pause':
                    payload = {command: ['set_property', 'pause', true]};
                    break;
                case 'quit':
                    payload = {command: ['quit']};
                    break;
                case 'quit_save':
                    payload = {command: ['quit-watch-later']};
                    break;
                case 'vol_up':
                    payload = {command: ['add', 'volume', 5]};
                    break;
                case 'vol_down':
                    payload = {command: ['add', 'volume', -5]};
                    break;
                default:
                    try { payload = JSON.parse(command); }
                    catch (_e) { return false; }
            }
            // Fire and forget; sendMpvCommand is async but Gio
            // sockets honour writes synchronously enough on a Unix
            // domain that the next async boundary will deliver.
            sendMpvCommand(socketPath, payload).catch(() => {});
            return true;
        } catch (_e) { return false; }
    }

    KillClaudeSession(sessionId) {
        try {
            const state = this._readClaudeState(sessionId);
            if (!state || !state.pid) return false;
            const pid = Number(state.pid);
            if (!pid || pid <= 1) return false;
            Gio.Subprocess.new(
                ['kill', String(pid)], Gio.SubprocessFlags.NONE);
            return true;
        } catch (_e) { return false; }
    }

    FocusWindowById(windowId) {
        try {
            const wid = Number(windowId);
            if (!wid) return false;
            for (const w of this._collectAllWindows()) {
                const id = w.get_stable_sequence?.()
                    ?? w.get_id?.() ?? 0;
                if (Number(id) === wid) {
                    return this._activateWindow(w);
                }
            }
            return false;
        } catch (_e) { return false; }
    }

    /**
     * Focus the window identified by `windowId` (Mutter stable
     * sequence id) and synthesise the keystrokes for `text` via the
     * Clutter virtual keyboard. Supports digits 0-9, '\n' (Return),
     * space and basic ASCII letters — enough to drive a numeric TUI
     * like script/todo/todo.py from the deck.
     */
    SendKeysToWindow(windowId, text) {
        try {
            if (!this.FocusWindowById(windowId)) return false;
            const payload = String(text || '');
            if (!payload) return true;
            // Give Mutter a moment to land focus before typing.
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                try {
                    for (const ch of payload) {
                        const kv = this._charToKeyval(ch);
                        if (kv) this._sendKeyval(kv);
                    }
                } catch (_e) {}
                return GLib.SOURCE_REMOVE;
            });
            return true;
        } catch (_e) { return false; }
    }

    _charToKeyval(ch) {
        if (ch === '\n' || ch === '\r') return Clutter.KEY_Return;
        if (ch === ' ') return Clutter.KEY_space;
        if (ch === '\t') return Clutter.KEY_Tab;
        const code = ch.charCodeAt(0);
        // Digits 0-9, letters a-z, A-Z map to their keyval which is
        // simply the ASCII codepoint for the printable range.
        if ((code >= 0x30 && code <= 0x39)
                || (code >= 0x41 && code <= 0x5A)
                || (code >= 0x61 && code <= 0x7A)) {
            return code;
        }
        return 0;
    }

    /**
     * Focus the session's terminal then synthesize an Enter key via
     * ydotool so the user can auto-accept a Claude permission prompt
     * directly from the panel. Returns false (with a notification) if
     * ydotool is not available.
     */
    AcceptClaudeSession(sessionId) {
        const state = this._readClaudeState(sessionId);
        if (!state) return false;
        if (!this.FocusClaudeSession(sessionId)) return false;
        // Synthesize the Enter via Clutter's virtual keyboard. Since
        // we are inside Mutter we don't need wtype/ydotool — Mutter
        // restricts the public virtual-keyboard protocol but trusts
        // its own shell. A short delay gives focus time to land.
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            try {
                this._sendKeyval(Clutter.KEY_Return);
            } catch (_e) {}
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }

    _sendKeyval(keyval) {
        const seat = defaultSeat(Clutter, global.stage);
        if (!this._virtualKeyboard) {
            this._virtualKeyboard = seat.create_virtual_device(
                Clutter.InputDeviceType.KEYBOARD_DEVICE);
        }
        const time = Clutter.CURRENT_TIME;
        this._virtualKeyboard.notify_keyval(
            time, keyval, Clutter.KeyState.PRESSED);
        this._virtualKeyboard.notify_keyval(
            time, keyval, Clutter.KeyState.RELEASED);
    }

    _writeClaudeState(sessionId, data) {
        const sid = String(sessionId || '').trim();
        if (!sid) return false;
        const base = GLib.getenv('XDG_STATE_HOME')
            || `${GLib.get_home_dir()}/.local/state`;
        const dir = `${base}/erplibre-home/claude`;
        const path = `${dir}/${sid}.json`;
        try {
            GLib.mkdir_with_parents(dir, 0o700);
            const json = JSON.stringify(data);
            const tmp = `${path}.tmp`;
            const file = Gio.File.new_for_path(tmp);
            file.replace_contents(
                new TextEncoder().encode(json),
                null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            GLib.rename(tmp, path);
            return true;
        } catch (_e) { return false; }
    }

    FocusClaudeSession(sessionId) {
        try {
            const state = this._readClaudeState(sessionId);
            if (!state) return false;
            const wid = state.window_id
                ? Number(state.window_id) : 0;
            if (wid > 0) {
                for (const w of this._collectAllWindows()) {
                    const id = w.get_stable_sequence?.()
                        ?? w.get_id?.() ?? 0;
                    if (Number(id) === wid) {
                        return this._activateWindow(w);
                    }
                }
            }
            if (state.pid) {
                return this._focusWindowForPid(state.pid, state.cwd || '');
            }
            return false;
        } catch (_e) { return false; }
    }

    _activateWindow(target) {
        try {
            const time = global.display.get_current_time_roundtrip();
            const ws = target.get_workspace?.();
            const activeWs = global.workspace_manager?.get_active_workspace?.();
            if (ws && activeWs && ws !== activeWs) ws.activate(time);
            try { Main.activateWindow(target, time); }
            catch (_e) { target.activate(time); target.raise?.(); }
            return true;
        } catch (_e) { return false; }
    }

    _readClaudeState(sessionId) {
        const sid = String(sessionId || '').trim();
        if (!sid) return null;
        const base = GLib.getenv('XDG_STATE_HOME')
            || `${GLib.get_home_dir()}/.local/state`;
        const path = `${base}/erplibre-home/claude/${sid}.json`;
        if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return null;
        try {
            const [ok, contents] = GLib.file_get_contents(path);
            if (!ok) return null;
            return JSON.parse(new TextDecoder().decode(contents));
        } catch (_e) { return null; }
    }

    _readPpid(pid) {
        try {
            const [ok, contents] = GLib.file_get_contents(
                `/proc/${pid}/stat`);
            if (!ok) return 0;
            const text = new TextDecoder().decode(contents);
            const rparen = text.lastIndexOf(')');
            if (rparen < 0) return 0;
            const rest = text.slice(rparen + 2).split(' ');
            return parseInt(rest[1], 10) || 0;
        } catch (_e) { return 0; }
    }

    _focusWindowForPid(claudePid, cwd) {
        const ancestors = new Set([claudePid]);
        let p = claudePid;
        for (let i = 0; i < 20; i++) {
            const pp = this._readPpid(p);
            if (pp <= 1) break;
            ancestors.add(pp);
            p = pp;
        }
        const candidates = [];
        for (const w of this._collectAllWindows()) {
            const wpid = w.get_pid?.();
            if (wpid && ancestors.has(wpid)) candidates.push(w);
        }
        if (!candidates.length) return false;
        const basename = String(cwd || '').replace(/\/+$/, '')
            .split('/').pop() || '';
        const sorted = candidates.slice().sort((a, b) => {
            const ta = (a.get_title?.() || '').toLowerCase();
            const tb = (b.get_title?.() || '').toLowerCase();
            const ba = basename && ta.includes(basename.toLowerCase()) ? 1 : 0;
            const bb = basename && tb.includes(basename.toLowerCase()) ? 1 : 0;
            return bb - ba;
        });
        return this._activateWindow(sorted[0]);
    }

    // ---------- Window layout capture / restore ----------

    _collectAllWindows() {
        const out = [];
        try {
            const wsMgr = global.workspace_manager;
            const seen = new Set();
            for (let i = 0; i < wsMgr.n_workspaces; i++) {
                const ws = wsMgr.get_workspace_by_index(i);
                for (const w of ws.list_windows()) {
                    if (!w || seen.has(w)) continue;
                    seen.add(w);
                    if (w.get_window_type() !== Meta.WindowType.NORMAL) continue;
                    if (w.is_skip_taskbar?.()) continue;
                    out.push(w);
                }
            }
        } catch (_e) {}
        return out;
    }

    /**
     * The windows of _collectAllWindows that belong to a terminal of
     * lib/terminal-app.js (ptyxis, gnome-terminal, kgx), for the
     * terminals indicator.
     */
    _terminalWindows() {
        return this._collectAllWindows()
            .filter(w => describeWindow(w).app !== null);
    }

    _stackingIndexMap(windows) {
        const map = new Map();
        try {
            const sorted = global.display.sort_windows_by_stacking(windows);
            sorted.forEach((w, i) => map.set(w, i));
        } catch (_e) {}
        return map;
    }

    _raiseWindow(win) {
        try {
            if (typeof win.raise === 'function') win.raise();
            else if (typeof win.raise_and_make_recent === 'function')
                win.raise_and_make_recent();
        } catch (_e) {}
    }

    /**
     * The displays of this Shell as lib/terminal-layout.js takes them
     * (lib/window-restore.js mutterDisplays).
     */
    _layoutDisplays() {
        return mutterDisplays(
            mutterScreens({Meta, layoutManager: Main.layoutManager}),
            Main.layoutManager);
    }

    /**
     * [{record, pid}] for the windows of _collectAllWindows: `record` as
     * lib/window-layout.js windowRecord, `pid` the window's process.
     */
    _windowRecords() {
        const windows = this._collectAllWindows();
        const stackMap = this._stackingIndexMap(windows);
        const {displays} = this._layoutDisplays();
        let focus = null;
        try { focus = global.display.focus_window ?? null; } catch (_e) {}
        return windows.map(w => {
            const d = describeWindow(w);
            const onAll = Boolean(w.is_on_all_workspaces?.());
            const record = windowRecord({
                id: w.get_stable_sequence?.() ?? w.get_id?.() ?? 0,
                wmClass: w.get_wm_class(),
                title: w.get_title(),
                workspace: w.get_workspace?.()?.index() ?? 0,
                allWorkspaces: onAll,
                sticky: d.sticky,
                monitorIndex: w.get_monitor(),
                rect: rectOf(w.get_frame_rect()),
                maximized: windowMaximizeFlags(w) | 0,
                fullscreen: Boolean(w.is_fullscreen?.()),
                stacking: stackMap.get(w) ?? 0,
                app: d.app,
                focused: focus !== null && w === focus,
                restoreRect: this.#unmaximized?.get(w) ?? null,
            }, displays);
            return {record, pid: d.pid};
        });
    }

    /**
     * Every normal window, as JSON: the records of lib/window-layout.js,
     * without `cwds`. '[]' when Mutter throws.
     */
    ListWindows() {
        try {
            return JSON.stringify(this._windowRecords().map(r => r.record));
        } catch (_e) { return '[]'; }
    }

    /**
     * CaptureLayout(options) -> s, answered once ready: the records of
     * ListWindows, each with `cwds`. With `{"terminals": true}` the
     * terminal windows get the folders of their shells, attributed by
     * lib/terminal-probe.js probeTerminals and distributeCwds; otherwise,
     * and when the probe fails, `cwds` is empty. GJS calls a method named
     * <Method>Async with (arguments, invocation) and lets it answer later.
     */
    CaptureLayoutAsync([optionsJson], invocation) {
        this._captureLayout(optionsJson).catch(e => {
            console.log(`[ERPLibreHome] CaptureLayout: ${e.message}`);
            return '[]';
        }).then(json =>
            invocation.return_value(GLib.Variant.new('(s)', [json])));
    }

    /** CaptureLayout's answer as JSON text; '[]' when Mutter throws. */
    async _captureLayout(optionsJson) {
        let rows;
        try {
            rows = this._windowRecords();
        } catch (_e) {
            return '[]';
        }
        const records = rows.map(r => r.record);
        const pids = rows.map(r => r.pid);
        let apps = [];
        if (parseOptions(optionsJson).terminals
            && records.some(r => r.terminal)) {
            try {
                apps = await probeTerminals({io: this._probeIo(),
                    uiPids: pids.filter((p, i) => records[i].terminal
                        && Number.isInteger(p))});
            } catch (e) {
                console.log(`[ERPLibreHome] CaptureLayout probe: ${e.message}`);
            }
        }
        attachCwds(records, pids, apps, GLib.get_home_dir());
        return JSON.stringify(records);
    }

    /** The `io` of lib/terminal-probe.js; tests replace it. */
    _probeIo() {
        return makeGioIo(Gio, null);
    }

    /**
     * ApplyLayout(json) -> i: RestoreLayout of the records `json` holds
     * (an array), with the workspaces and without the terminals option.
     * 0 for text that is not an array.
     */
    ApplyLayout(jsonStr) {
        let entries;
        try { entries = JSON.parse(jsonStr); } catch (_e) { return 0; }
        if (!Array.isArray(entries)) return 0;
        return this._restoreWindows(entries,
            {workspaces: true, terminals: false});
    }

    /**
     * RestoreLayout(payload) -> i, answered once planned: `payload` is
     * {"windows": [record], "workspaces": <bool>, "terminals": <bool>}
     * (lib/window-layout.js parseRestorePayload). With the terminals
     * option, the folders of the open terminals are probed first
     * (_liveTerminalCwds), so an open terminal is told from a closed one
     * by its folders as well as its title. Answers the number of windows
     * placed plus the terminals whose reopening started (a spawn that
     * fails afterwards is still counted), 0 for a refused payload.
     */
    RestoreLayoutAsync([payloadJson], invocation) {
        this._restoreLayout(payloadJson).catch(e => {
            console.log(`[ERPLibreHome] RestoreLayout: ${e.message}`);
            return 0;
        }).then(n =>
            invocation.return_value(GLib.Variant.new('(i)', [n])));
    }

    /** RestoreLayout's answer; see RestoreLayoutAsync. */
    async _restoreLayout(payloadJson) {
        const payload = parseRestorePayload(payloadJson);
        if (!payload) return 0;
        const cwds = payload.terminals ? await this._liveTerminalCwds()
            : new Map();
        if (!this.#userActive) return 0;
        return this._restoreWindows(payload.windows, payload, cwds);
    }

    /**
     * String(window id) -> the folders of that open terminal window, as
     * CaptureLayout attributes them (probeTerminals, attachCwds); an
     * empty Map when there is no terminal or the probe fails.
     */
    async _liveTerminalCwds() {
        const out = new Map();
        try {
            const rows = this._windowRecords()
                .filter(r => r.record.terminal);
            if (!rows.length) return out;
            const records = rows.map(r => r.record);
            const pids = rows.map(r => r.pid);
            const apps = await probeTerminals({io: this._probeIo(),
                uiPids: pids.filter(p => Number.isInteger(p))});
            attachCwds(records, pids, apps, GLib.get_home_dir());
            for (const r of records) out.set(r.id, r.cwds);
        } catch (e) {
            console.log(`[ERPLibreHome] RestoreLayout probe: ${e.message}`);
        }
        return out;
    }

    /**
     * Restores the saved records `windows` (lib/window-layout.js
     * planLayout): each matched window goes to its screen, workspace
     * (with `workspaces`) and rectangle (_placeLayoutWindow), then the
     * matched windows are raised in their saved stacking order
     * (_restack). With `terminals`, each saved terminal without an open
     * window is reopened in its folders, one after the other, after this
     * returns (lib/window-restore.js openEntry); once they are all
     * open, the reopened ones are raised in that order and the saved
     * focused window takes the focus back, unless it went to a window
     * outside the restore meanwhile. `cwds` maps String(window id)
     * to the folders of an open terminal (_liveTerminalCwds). A new
     * restore cancels the one still reopening terminals, and leaves out
     * the terminals whose spawn may still bring a window
     * (#pendingOpens). Returns the moves plus the opens.
     */
    _restoreWindows(windows, {workspaces, terminals}, cwds = new Map()) {
        try {
            const metas = this._collectAllWindows();
            const byId = new Map();
            const live = metas.map(w => {
                const d = describeWindow(w);
                const id = w.get_stable_sequence?.() ?? w.get_id?.() ?? 0;
                byId.set(id, w);
                return {id, wm_class: w.get_wm_class() || '',
                    title: w.get_title() || '', app: d.app,
                    rect: rectOf(w.get_frame_rect()),
                    cwds: cwds.get(String(id)) ?? []};
            });
            const {displays, primary} = this._layoutDisplays();
            const plan = planLayout({windows, live, displays, primary,
                home: GLib.get_home_dir(), workspaces, terminals});
            cancelRun(this.#layoutRun);
            const run = newRun();
            this.#layoutRun = run;
            const steps = restoreSteps(plan);
            const placed = [];
            for (const step of steps.filter(s => s.kind === 'move')) {
                const win = byId.get(step.id);
                if (win && this._placeLayoutWindow(win, step.target, run,
                    displays))
                    placed.push({win, entry: step.entry});
            }
            this._restack(placed);
            const now = Date.now();
            for (const [key, until] of this.#pendingOpens)
                if (until <= now) this.#pendingOpens.delete(key);
            const opens = steps.filter(s => s.kind === 'open'
                && !this.#pendingOpens.has(_openKey(s.entry)));
            if (opens.length)
                this._reopenTerminals(opens, run, displays, placed);
            else if (this.#layoutRun === run)
                this.#layoutRun = null;
            return placed.length + opens.length;
        } catch (e) {
            console.log(`[ERPLibreHome] RestoreLayout: ${e.message}`);
            return 0;
        }
    }

    /**
     * Raises the windows of `placed` ([{win, entry}], `entry` as
     * lib/window-layout.js savedEntry) in their saved stacking order,
     * bottom first, the window saved with the focus last
     * (raiseOrder). A raise gives no focus; that last window gets it
     * when it is on the active workspace, so a restore never switches
     * the workspace to give it. A window gone meanwhile is left out.
     * With `fresh` (some items of `placed`), only those are raised, in
     * the same order, and the saved focused window gets the focus back
     * only if the focus is still on a window of `placed` or on none: a
     * pass that runs once later windows have opened leaves the windows
     * the user brought up since where they are.
     */
    _restack(placed, fresh = null) {
        const alive = placed.filter(({win}) => {
            try {
                return typeof win.get_compositor_private !== 'function'
                    || win.get_compositor_private() !== null;
            } catch (_e) { return false; }
        });
        const order = raiseOrder(alive);
        for (const p of order)
            if (!fresh || fresh.includes(p)) this._raiseWindow(p.win);
        const top = order.at(-1);
        if (!top?.entry.focused) return;
        if (fresh) {
            const focus = global.display.focus_window ?? null;
            if (focus !== null && !alive.some(p => p.win === focus)) return;
        }
        try {
            const active = global.workspace_manager
                ?.get_active_workspace?.() ?? null;
            const here = top.win.is_on_all_workspaces?.()
                || top.win.get_workspace?.() === active;
            if (here)
                top.win.activate(global.display.get_current_time_roundtrip());
        } catch (e) {
            console.log(`[ERPLibreHome] layout focus: ${e.message}`);
        }
    }

    /**
     * Reopens the terminals of `opens`, one at a time, unless cancelled.
     * Each is in #pendingOpens from its start until its window appeared
     * or its spawn failed; a cancelled run leaves it there for
     * WINDOW_WAIT_MS, the time its spawn has to bring a window. `placed`
     * holds the windows the restore moved ([{win, entry}]); each window
     * reopened and placed joins them, and the run, unless cancelled,
     * ends by raising the reopened ones in their saved order (_restack
     * with `fresh`), then giving the saved focused window the focus back
     * unless the user moved it to a window outside the restore.
     */
    async _reopenTerminals(opens, run, displays, placed = []) {
        const home = GLib.get_home_dir();
        const fresh = [];
        for (const step of opens) {
            if (run.cancelled) break;
            const key = _openKey(step.entry);
            this.#pendingOpens.set(key, Date.now() + WINDOW_WAIT_MS);
            try {
                await openEntry(step, run, home, {GLib,
                    knownIds: () => this._terminalWindows().map(w =>
                        describeWindow(w).id),
                    place: (meta, target) => {
                        if (this._placeLayoutWindow(meta, target, run,
                            displays)) {
                            const item = {win: meta, entry: step.entry};
                            placed.push(item);
                            fresh.push(item);
                        }
                    },
                    activate: meta => this._activateWindow(meta),
                    notify: (title, body) => Main.notify(title, body),
                    title: _('Terminals')});
            } catch (e) {
                console.log(`[ERPLibreHome] RestoreLayout open: ${e.message}`);
            }
            if (!run.cancelled) this.#pendingOpens.delete(key);
        }
        if (!run.cancelled) this._restack(placed, fresh);
        if (this.#layoutRun === run) this.#layoutRun = null;
    }

    /**
     * Puts `win` at `target` (lib/window-layout.js entryTarget): its
     * workspace and monitor (lib/window-restore.js
     * placeScreenAndWorkspace), then the box of placementBox through a
     * TilePlacement, which takes it out of the maximized state and
     * places it again while that settles, kept inside the work area of
     * the display that holds it. Once the placement settles, the window
     * is maximized or made fullscreen as saved: a window maximized on
     * its saved restore frame takes that frame back when it leaves the
     * maximized state. A placement cancelled, failed or of a window
     * gone leaves it there. A window saved maximized without that frame
     * is not resized: it goes to its screen and is maximized at once,
     * keeping the frame it has as the one to take back. False when
     * Mutter refuses a step.
     */
    _placeLayoutWindow(win, target, run, displays) {
        try {
            placeScreenAndWorkspace(win, target, run, {Meta});
            this.#tilings.get(win)?.cancel();
            const rect = placementBox(target);
            const d = displays.find(v => v.index === target.monitorIndex)
                ?? displayAt(target.rect, displays);
            if (!rect) {
                if (!Number.isInteger(target.monitorIndex) && d
                    && win.get_monitor?.() !== d.index)
                    win.move_to_monitor(d.index);
                maximizeWindow(win, Meta, target.maximized);
                if (target.fullscreen) win.make_fullscreen?.();
                return true;
            }
            const box = {x: rect.x, y: rect.y, width: rect.w,
                height: rect.h};
            const area = d?.workArea ?? d?.geometry ?? target.rect;
            const workArea = {x: area.x, y: area.y, width: area.w,
                height: area.h};
            const placement = new TilePlacement(win, box, workArea,
                {Meta, GLib}, reason => {
                    if (this.#tilings.get(win) === placement)
                        this.#tilings.delete(win);
                    if (reason !== 'settled') return;
                    try {
                        maximizeWindow(win, Meta, target.maximized);
                        if (target.fullscreen) win.make_fullscreen?.();
                    } catch (e) {
                        console.log(`[ERPLibreHome] layout state: ${e.message}`);
                    }
                });
            this.#tilings.set(win, placement);
            placement.start();
            return true;
        } catch (e) {
            console.log(`[ERPLibreHome] layout place: ${e.message}`);
            return false;
        }
    }

    GetFocusedWindowClass() {
        try {
            const win = global.display.focus_window;
            if (!win) return '';
            return win.get_wm_class() || '';
        } catch (_e) { return ''; }
    }

    _findByStyleClass(actor, className) {
        if (!actor) return null;
        if (actor.has_style_class_name?.(className)) return actor;
        const kids = actor.get_children?.() || [];
        for (const c of kids) {
            const found = this._findByStyleClass(c, className);
            if (found) return found;
        }
        return null;
    }

    /**
     * The commit of its checkout the running code was loaded from, or
     * null when it could not be read: the device indicator's Versions
     * submenu compares it with the checkout's HEAD now.
     */
    loadedCommit() {
        return this.#autoReload?.loadedSha ?? null;
    }

    // ---------- Hot-reload (UUID rename trick — unchanged) ----------

    _extensionsDir() {
        return `${GLib.get_home_dir()}/.local/share/gnome-shell/extensions`;
    }

    _removeExtensionByUuid(uuid) {
        try { Main.extensionManager.disableExtension?.(uuid); } catch (_e) {}
        const ext = Main.extensionManager.lookup?.(uuid);
        if (ext) { try { Main.extensionManager.unloadExtension?.(ext); } catch (_e) {} }
        const dir = `${this._extensionsDir()}/${uuid}`;
        GLib.spawn_command_line_sync(`rm -rf "${dir}"`);
    }

    _listTempUuids(includeSelf) {
        const out = [];
        const dir = Gio.File.new_for_path(this._extensionsDir());
        let enumerator;
        try {
            enumerator = dir.enumerate_children('standard::name',
                Gio.FileQueryInfoFlags.NONE, null);
        } catch (_e) { return out; }
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            const name = info.get_name();
            if (!name.startsWith(RELOAD_UUID_PREFIX)) continue;
            if (!includeSelf && name === this.uuid) continue;
            out.push(name);
        }
        enumerator.close(null);
        return out;
    }

    // Writes srcDir's metadata.json into newDir under newUuid, as a file of
    // its own: GNOME Shell refuses a directory whose metadata names another
    // uuid, and the source file stays untouched.
    _writeMetadataUuid(srcDir, newDir, newUuid) {
        const path = `${srcDir}/metadata.json`;
        const [ok, contents] = GLib.file_get_contents(path);
        if (!ok) throw new Error(`cannot read ${path}`);
        GLib.file_set_contents(`${newDir}/metadata.json`,
            withUuid(new TextDecoder().decode(contents), newUuid));
    }

    // Builds the hot-reload directory newDir from srcDir, the real source
    // directory: one symlink per entry, metadata.json aside. A copy of the
    // installed link would be a link too, and its metadata.json the
    // checkout's own file.
    _buildReloadDir(srcDir, newDir) {
        const dir = Gio.File.new_for_path(newDir);
        dir.make_directory(null);
        const enumerator = Gio.File.new_for_path(srcDir).enumerate_children(
            'standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            const name = info.get_name();
            if (name === 'metadata.json') continue;
            dir.get_child(name).make_symbolic_link(`${srcDir}/${name}`, null);
        }
        enumerator.close(null);
    }

    /**
     * Creates the automatic hot reload (lib/auto-reload-shell.js) over
     * the checkout the main UUID links to; it watches once _startUser
     * resumes it and `auto-reload-on-commit` is true.
     */
    _startAutoReload() {
        try {
            this.#autoReload = new AutoReloadController({
                settings: this.#settings,
                manager: Main.extensionManager,
                srcDir: resolveLinks(`${this._extensionsDir()}/${MAIN_UUID}`,
                    makeGioReadLink(Gio)),
                selfDir: this.path,
                selfUuid: this.uuid,
                selfMetadata: this.metadata,
                mainUuid: MAIN_UUID,
                reloadPrefix: RELOAD_UUID_PREFIX,
                extensionsDir: this._extensionsDir(),
                listReloadUuids: () => this._listTempUuids(true),
                removeUuid: uuid => this._removeExtensionByUuid(uuid),
                notify: (title, body) => Main.notify(title, body),
                log: m => console.log(`[ERPLibreHome] ${m}`),
            });
            this.#autoReload.start();
        } catch (e) {
            this.#autoReload = null;
            console.log(`[ERPLibreHome] auto-reload: ${e.message}`);
        }
    }

    HotReload() {
        try {
            for (const uuid of this._listTempUuids(false))
                this._removeExtensionByUuid(uuid);
            const ts = Math.floor(GLib.get_real_time() / 1000);
            const newUuid = `${RELOAD_UUID_PREFIX}${ts}@technolibre.ca`;
            const srcDir = resolveLinks(
                `${this._extensionsDir()}/${MAIN_UUID}`, makeGioReadLink(Gio));
            const newDir = `${this._extensionsDir()}/${newUuid}`;
            this._buildReloadDir(srcDir, newDir);
            this._writeMetadataUuid(srcDir, newDir, newUuid);
            const createObj = Main.extensionManager.createExtensionObject ||
                Main.extensionManager._createExtensionObject;
            const loadExt = Main.extensionManager.loadExtension ||
                Main.extensionManager._loadExtension;
            if (!createObj || !loadExt)
                throw new Error('extensionManager API not found');
            const dirFile = Gio.File.new_for_path(newDir);
            const newExt = createObj.call(Main.extensionManager,
                newUuid, dirFile, EXTENSION_TYPE_PER_USER);
            const selfUuid = this.uuid;
            const loadResult = loadExt.call(Main.extensionManager, newExt);
            Promise.resolve(loadResult).then(() => {
                Main.extensionManager.disableExtension?.(selfUuid);
                Main.extensionManager.enableExtension(newUuid);
            }).catch(() => {});
            return newUuid;
        } catch (_e) { return ''; }
    }

    HotExit() {
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            try {
                for (const uuid of this._listTempUuids(true))
                    this._removeExtensionByUuid(uuid);
                Main.extensionManager.enableExtension?.(MAIN_UUID);
            } catch (_e) {}
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }
}
