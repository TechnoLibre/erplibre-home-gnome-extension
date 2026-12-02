import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {RenameDialog} from '../ui/rename-dialog.js';
import {WorkspaceNamesDialog} from '../ui/workspace-names-dialog.js';
import {_} from '../lib/i18n.js';
import {COLORS_KEY, NAMES_KEY, NO_COLOR, WM_PREFS_SCHEMA, WORKSPACE_PALETTE,
    autoColor, colorFor, isPaletteColor, labelStyle, nameFor,
    normalizeColor, storedColor, storedName, swatchStyle, systemSettings,
    tileStyle, truncateLabel, truncateTileLabel, withColor, withName}
    from '../lib/workspaces.js';
import {GRID_COLUMNS_KEY, GRID_FIXED_KEY, GRID_ROWS_KEY,
    GRID_SHOW_COLUMN_KEY, GRID_SHOW_LINE_KEY, LAYOUT_KEY, layoutVertical,
    menuCells} from '../lib/workspace-layout.js';
import {prefixOf, withCellPrefix} from '../lib/workspace-snapshot.js';
import {captureOutput} from '../lib/spawn.js';
import {fill} from '../lib/terminal-model.js';

// See indicators/controller.js for the rationale of the random suffix.
const _GTYPE_SUFFIX = Math.floor(Math.random() * 1e9).toString(36);

// Ornament.CHECK exists on every supported Shell; DOT is the fallback
// should a release drop it.
const _CHECKED = PopupMenu.Ornament?.CHECK ?? PopupMenu.Ornament?.DOT;
const _UNCHECKED = PopupMenu.Ornament?.NONE;

// Opacity (0-255) of the trailing empty workspace GNOME keeps with
// dynamic workspaces: it is listed, but reads as a placeholder.
const _SPARE_OPACITY = 128;

// The colour chooser, a GTK 4 program run by gjs (see the file), and the
// application id its windows carry.
const _PICKER = ['tools', 'pick-color.js'];
const _PICKER_APP_ID = 'ca.technolibre.ErplibreHome.PickColor';

// Wait after 'window-created' before examining a window that never emits
// 'shown'. On Wayland its app id arrives after its creation, so a window
// is matched against the chooser only once shown or after this delay.
const _SHOWN_FALLBACK_MS = 1000;

const _WM_SIGNALS = ['active-workspace-changed', 'workspace-added',
    'workspace-removed', 'notify::n-workspaces', 'notify::layout-rows',
    'notify::layout-columns'];

/**
 * Text-only indicator naming the active workspace, in bold and in that
 * workspace's colour. Names live in `workspace-names` of
 * org.gnome.desktop.wm.preferences, shared with GNOME; colours in this
 * extension's `workspace-colors` (lib/workspaces.js). In the grid layout
 * the name is preceded by the active workspace's row with
 * `workspace-grid-show-line` on (« R2 · »), its column with
 * `workspace-grid-show-column` on (« C3 · »), both with both on
 * (« R2C3 · »), whatever side is fixed (prefixOf).
 *
 * The menu draws every workspace of the workspace manager as a tile laid
 * out as Mutter lays them out (a row, a column or a grid, see
 * menuCells): its name, preceded by its own row and column under the
 * same keys,
 * framed in its colour, the active one filled;
 * clicking a tile switches there. Then come the actions: rename the
 * active workspace, rename all of them in one dialog, pick the active
 * workspace's colour, open the preferences. The label and the tiles
 * follow the workspace manager's signals, its layout, both keys and the
 * layout keys (the mode, the fixed side and its size, the row and
 * column prefix); destroy() disconnects them all.
 *
 * The colour sub-menu offers, in this order: automatic (the palette in
 * workspace order), the theme's colour, the palette, and Custom…, which
 * runs the GTK colour chooser of tools/pick-color.js as a subprocess,
 * waited on asynchronously. One chooser runs at a time; its answer
 * colours the workspace that was active at the click, whatever is active
 * when it comes back and wherever it has moved, nothing once it is gone;
 * destroy() kills a chooser still open.
 */
export const WorkspacesIndicator = GObject.registerClass(
{GTypeName: `SDT_WorkspacesIndicator_${_GTYPE_SUFFIX}`},
class WorkspacesIndicator extends PanelMenu.Button {
    _init({extension, openPrefs} = {}) {
        super._init(0.0, 'ERPLibre Home Workspaces');
        this._openPrefs = openPrefs;
        this._settings = extension?.getSettings ? extension.getSettings()
            : null;
        this._wmPrefs = systemSettings(Gio, WM_PREFS_SCHEMA);
        this._mutter = systemSettings(Gio, 'org.gnome.mutter');
        this._wsMgr = globalThis.global?.workspace_manager ?? null;
        this._extension = extension ?? null;
        this._colorItems = [];
        this._customItem = null;
        this._tiles = [];
        this._tilesShape = '';
        // The running chooser: {cancellable, displaySig}, null when none.
        this._picker = null;

        this._label = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            style: labelStyle(''),
        });
        this.add_child(this._label);

        // [object, handler id] pairs, disconnected by destroy().
        this._sigs = [];
        const watch = (obj, signal) => {
            if (!obj) return;
            this._sigs.push([obj, obj.connect(signal, () => this._refresh())]);
        };
        watch(this._settings, `changed::${COLORS_KEY}`);
        watch(this._settings, `changed::${LAYOUT_KEY}`);
        for (const key of [GRID_FIXED_KEY, GRID_ROWS_KEY, GRID_COLUMNS_KEY,
            GRID_SHOW_LINE_KEY, GRID_SHOW_COLUMN_KEY])
            watch(this._settings, `changed::${key}`);
        watch(this._wmPrefs, `changed::${NAMES_KEY}`);
        watch(this._mutter, 'changed::dynamic-workspaces');
        for (const s of _WM_SIGNALS) watch(this._wsMgr, s);

        this._buildMenu();
        this._refresh();
    }

    destroy() {
        this._endPicker(true);
        for (const [obj, id] of this._sigs || []) {
            try { obj.disconnect(id); } catch (_e) {}
        }
        this._sigs = null;
        this._colorItems = [];
        this._customItem = null;
        this._tiles = [];
        super.destroy();
    }

    _names() {
        try { return this._wmPrefs?.get_strv(NAMES_KEY) ?? []; } catch (_e) {
            return [];
        }
    }

    _colors() {
        try { return this._settings?.get_strv(COLORS_KEY) ?? []; } catch (_e) {
            return [];
        }
    }

    _count() {
        const m = this._wsMgr;
        if (!m) return 1;
        return m.get_n_workspaces?.() ?? m.n_workspaces ?? 1;
    }

    _activeIndex() {
        return this._wsMgr?.get_active_workspace_index?.() ?? 0;
    }

    /**
     * Whether workspace `index` is the empty one GNOME keeps last while
     * `dynamic-workspaces` is on. A window on every workspace does not
     * count, as GNOME Shell's WorkspaceTracker ignores it.
     */
    _isSpare(index, count) {
        if (index !== count - 1 || count < 2) return false;
        if (this._mutter?.get_boolean?.('dynamic-workspaces') !== true)
            return false;
        const ws = this._wsMgr?.get_workspace_by_index?.(index);
        const wins = ws?.list_windows?.() ?? [];
        return !wins.some(w => !w.is_on_all_workspaces?.());
    }

    _refresh() {
        if (!this._label) return;
        const names = this._names();
        const colors = this._colors();
        const active = this._activeIndex();
        const color = colorFor(colors, active);
        const prefix = this._prefixOf();
        this._label.set_text(withCellPrefix(
            truncateLabel(nameFor(names, active)), prefix(active)));
        this._label.set_style(labelStyle(color));
        this._fillTiles(names, colors, active, prefix);
        this._fillColorItems(storedColor(colors, active), active);
    }

    /**
     * A function of a workspace index giving the prefix of its name
     * (prefixOf), the `place` withCellPrefix takes: its row, its column or
     * both when the layout is a grid and `workspace-grid-show-line` or
     * `workspace-grid-show-column` is on; '' otherwise. The keys and
     * Mutter's layout are read once, here, for the label and every tile
     * of one refresh. Callers put the prefix before the already
     * truncated name, so it always shows.
     */
    _prefixOf() {
        const none = () => '';
        try {
            const s = this._settings;
            if (!s) return none;
            const showRow = s.get_boolean(GRID_SHOW_LINE_KEY);
            const showColumn = s.get_boolean(GRID_SHOW_COLUMN_KEY);
            if (!showRow && !showColumn) return none;
            return prefixOf({mode: s.get_string(LAYOUT_KEY),
                fixed: s.get_string(GRID_FIXED_KEY), layout: this._layout(),
                count: this._count(), showRow, showColumn});
        } catch (_e) {
            return none;
        }
    }

    /**
     * Ticks the entry of the colour sub-menu that holds `stored`, the
     * active workspace's stored choice (storedColor): Custom… for a
     * colour out of the palette. The automatic entry shows the colour it
     * gives that workspace, Custom… its custom colour, if any.
     */
    _fillColorItems(stored, active) {
        for (const {item, swatch, color} of this._colorItems) {
            item.setOrnament(color === stored ? _CHECKED : _UNCHECKED);
            if (color === '') swatch.set_style(swatchStyle(autoColor(active)));
        }
        const custom = this._customItem;
        if (!custom) return;
        const own = stored !== NO_COLOR && stored !== ''
            && !isPaletteColor(stored);
        custom.item.setOrnament(own ? _CHECKED : _UNCHECKED);
        custom.swatch.set_style(swatchStyle(own ? stored : ''));
    }

    _buildMenu() {
        // The tiles take the clicks; the item itself is neither
        // activatable nor focusable.
        this._tilesItem = new PopupMenu.PopupBaseMenuItem(
            {reactive: false, can_focus: false});
        this._tilesGrid = null;
        this.menu.addMenuItem(this._tilesItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const rename = new PopupMenu.PopupMenuItem(
            _('Rename current workspace…'));
        rename.connect('activate', () => this._startRename());
        this.menu.addMenuItem(rename);

        const renameAll = new PopupMenu.PopupMenuItem(
            _('Rename workspaces…'));
        renameAll.connect('activate', () => this._startRenameAll());
        this.menu.addMenuItem(renameAll);

        const colors = new PopupMenu.PopupSubMenuMenuItem(
            _('Workspace colour'));
        this.menu.addMenuItem(colors);
        colors.menu.addMenuItem(
            this._colorItem(_('Automatic (in order)'), ''));
        colors.menu.addMenuItem(this._colorItem(_('Theme colour'), NO_COLOR));
        for (const {name, color} of WORKSPACE_PALETTE)
            colors.menu.addMenuItem(this._colorItem(_(name), color));
        this._customItem = this._swatchItem(_('Custom…'), '');
        this._customItem.item.connect('activate',
            () => this._startCustomColor());
        colors.menu.addMenuItem(this._customItem.item);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const open = new PopupMenu.PopupMenuItem(_('⚙ Open prefs'));
        open.connect('activate', () => this._openPrefs?.());
        this.menu.addMenuItem(open);
    }

    /**
     * Mutter's layout, {rows, columns, vertical}: the rows and columns as
     * the workspace manager gives them, `vertical` from the keys
     * (layoutVertical), as Mutter exposes no property for it.
     */
    _layout() {
        const m = this._wsMgr;
        let vertical = false;
        try {
            vertical = layoutVertical(this._settings?.get_string(LAYOUT_KEY),
                this._settings?.get_string(GRID_FIXED_KEY));
        } catch (_e) {}
        return {rows: m?.layout_rows ?? 1, columns: m?.layout_columns ?? -1,
            vertical};
    }

    /**
     * Brings the tiles of the menu up to date. They are rebuilt only when
     * the number of workspaces or their placement changes, and updated in
     * place otherwise: clicking a tile switches workspace, which calls
     * this while that tile is still emitting 'clicked'. Each tile shows
     * its name cut to MAX_TILE_LABEL, preceded by its own row and column
     * when `prefix` (_prefixOf) gives them; the screen reader gets the
     * whole name with the same prefix.
     */
    _fillTiles(names, colors, active, prefix = () => '') {
        const item = this._tilesItem;
        if (!item) return;
        const count = this._count();
        const cells = menuCells(this._layout(), count);
        const shape = cells.map(c => `${c.row},${c.col}`).join(';');
        if (shape !== this._tilesShape || !this._tilesGrid) {
            this._tilesGrid?.destroy();
            const layout = new Clutter.GridLayout({column_homogeneous: true});
            this._tilesGrid = new St.Widget({layout_manager: layout,
                x_expand: true});
            this._tiles = cells.map(({index, row, col}) => {
                const label = new St.Label({
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                const button = new St.Button({child: label, can_focus: true,
                    x_expand: true});
                button.connect('clicked', () => {
                    this.menu.close();
                    this._switchTo(index);
                });
                layout.attach(button, col, row, 1, 1);
                return {index, row, col, button, label};
            });
            item.add_child(this._tilesGrid);
            this._tilesShape = shape;
        }
        for (const {index, button, label} of this._tiles) {
            const name = nameFor(names, index);
            const place = prefix(index);
            label.set_text(withCellPrefix(truncateTileLabel(name), place));
            button.accessible_name = withCellPrefix(name, place);
            button.set_style(tileStyle(colorFor(colors, index),
                index === active));
            button.opacity = this._isSpare(index, count) ? _SPARE_OPACITY
                : 255;
        }
    }

    _switchTo(index) {
        const ws = this._wsMgr?.get_workspace_by_index?.(index);
        ws?.activate?.(globalThis.global?.get_current_time?.() ?? 0);
    }

    /**
     * A menu item showing a ● in `color` (the theme's for ''), then
     * `title`: {item, swatch, label}, the two St.Label for updates.
     */
    _swatchItem(title, color) {
        const item = new PopupMenu.PopupBaseMenuItem();
        const swatch = new St.Label({
            text: '●',
            y_align: Clutter.ActorAlign.CENTER,
            style: swatchStyle(color),
        });
        const label = new St.Label({
            text: title,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        item.add_child(swatch);
        item.add_child(label);
        return {item, swatch, label};
    }

    /**
     * One entry of the colour sub-menu, storing `color` (a `#rrggbb`,
     * NO_COLOR or '' for automatic) for the active workspace.
     */
    _colorItem(title, color) {
        const {item, swatch} = this._swatchItem(title,
            color === NO_COLOR ? '' : color);
        item.connect('activate', () => this._setColor(this._activeIndex(),
            color));
        this._colorItems.push({item, swatch, color});
        return item;
    }

    /**
     * Runs the colour chooser for the active workspace, its current
     * colour shown first and its name in the title, unless one is
     * already open: that one is raised instead. The workspace is taken
     * now, so the answer colours it even after a switch, at its index of
     * the moment the answer comes back, and is dropped when that
     * workspace no longer exists. Without
     * `gjs` in PATH a notification says so; without this extension's
     * path or settings nothing runs.
     */
    _startCustomColor() {
        if (this._picker) {
            this._raisePicker();
            return;
        }
        const dir = this._extension?.path;
        if (!dir || !this._settings) return;
        const gjs = GLib.find_program_in_path('gjs');
        if (!gjs) {
            Main.notify(_('Workspace colour'),
                _('The colour chooser needs gjs, which is not installed.'));
            return;
        }
        const index = this._activeIndex();
        const workspace = this._wsMgr?.get_active_workspace?.() ?? null;
        const initial = colorFor(this._colors(), index) || autoColor(index);
        const title = fill(_('Colour of {name}'),
            {name: nameFor(this._names(), index)});
        const cancellable = new Gio.Cancellable();
        const picker = {cancellable, displaySig: null, winSigs: [],
            timers: new Set()};
        this._picker = picker;
        this._watchPickerWindow(picker);
        captureOutput([gjs, '-m', GLib.build_filenamev([dir, ..._PICKER]),
            initial, title], cancellable).then(out => {
            if (this._picker !== picker) return;
            this._endPicker(false);
            const color = normalizeColor(out ?? '');
            const target = workspace ? this._indexOf(workspace) : index;
            if (color && target >= 0) this._setColor(target, color);
        });
    }

    /**
     * The current index of Meta.Workspace `ws`, found among the
     * manager's workspaces; -1 once it has been removed. Asking `ws`
     * itself would log a critical for a removed workspace.
     */
    _indexOf(ws) {
        const count = this._count();
        for (let i = 0; i < count; i++) {
            if (this._wsMgr?.get_workspace_by_index?.(i) === ws) return i;
        }
        return -1;
    }

    /**
     * Focuses each window of the chooser as it appears. The Shell starts
     * it without an activation token, so Mutter's focus-stealing
     * prevention would otherwise leave it behind the focused window.
     * A created window is examined once it emits 'shown', or
     * _SHOWN_FALLBACK_MS after its creation: on Wayland its app id and
     * WM_CLASS are still unset when 'window-created' fires. The handlers
     * and timers live on `picker`, released by _endPicker.
     */
    _watchPickerWindow(picker) {
        const display = globalThis.global?.display;
        if (!display?.connect) return;
        picker.display = display;
        picker.displaySig = display.connect('window-created', (_d, win) => {
            if (!win || this._picker !== picker) return;
            let seen = false;
            let timer = 0;
            const once = () => {
                if (seen || this._picker !== picker) return;
                seen = true;
                if (timer) {
                    picker.timers.delete(timer);
                    GLib.source_remove(timer);
                    timer = 0;
                }
                if (_isPickerWindow(win)) this._activate(win);
            };
            try {
                picker.winSigs.push([win, win.connect('shown', once)]);
            } catch (_e) {}
            timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
                _SHOWN_FALLBACK_MS, () => {
                    picker.timers.delete(timer);
                    timer = 0;
                    once();
                    return GLib.SOURCE_REMOVE;
                });
            picker.timers.add(timer);
        });
    }

    /** Focuses the windows of the running chooser already on screen. */
    _raisePicker() {
        const actors = globalThis.global?.get_window_actors?.() ?? [];
        for (const a of actors) {
            const win = a.get_meta_window?.() ?? a.meta_window;
            if (_isPickerWindow(win)) this._activate(win);
        }
    }

    _activate(win) {
        try {
            win.make_above?.();
            if (this._extension?._activateWindow) {
                this._extension._activateWindow(win);
                return;
            }
            const time = globalThis.global?.get_current_time?.() ?? 0;
            Main.activateWindow(win, time);
        } catch (_e) {}
    }

    /**
     * Stops following the running chooser; `kill` also cancels its wait,
     * which kills the process (captureOutput).
     */
    _endPicker(kill) {
        const picker = this._picker;
        if (!picker) return;
        this._picker = null;
        if (picker.displaySig) {
            try { picker.display.disconnect(picker.displaySig); } catch (_e) {}
        }
        for (const [win, id] of picker.winSigs) {
            try { win.disconnect(id); } catch (_e) {}
        }
        picker.winSigs = [];
        for (const id of picker.timers) GLib.source_remove(id);
        picker.timers.clear();
        if (kill) picker.cancellable.cancel();
    }

    _setColor(index, color) {
        this._settings?.set_strv(COLORS_KEY,
            withColor(this._colors(), index, color));
    }

    _startRename() {
        openWorkspaceRename(this._wmPrefs, this._activeIndex());
    }

    _startRenameAll() {
        if (!this._wmPrefs) return;
        const names = this._names();
        const count = this._count();
        const rows = [];
        for (let i = 0; i < count; i++) {
            const label = nameFor([], i);
            rows.push({label, value: storedName(names, i), hint: label});
        }
        const dlg = new WorkspaceNamesDialog({
            rows,
            onConfirm: texts => {
                let out = this._names();
                texts.forEach((t, i) => { out = withName(out, i, t); });
                this._wmPrefs?.set_strv(NAMES_KEY, out);
            },
        });
        dlg.open();
    }
});

/**
 * Opens the dialog that renames workspace `index` in `wmPrefs` (the
 * Gio.Settings of WM_PREFS_SCHEMA): it shows the stored name, the
 * default name as its hint, and on Save writes the typed name, trimmed,
 * to that index of NAMES_KEY; an empty name returns the workspace to its
 * default name. The index is the one given now, whatever is active when
 * the user saves. Returns the dialog once open, null without `wmPrefs`
 * or when the Shell refuses to open it (open() false: the screen
 * locked, another grab), the dialog then destroyed. open() returns at
 * once: the dialog lives on in the Shell's main loop.
 */
export function openWorkspaceRename(wmPrefs, index) {
    if (!wmPrefs) return null;
    const names = () => {
        try { return wmPrefs.get_strv(NAMES_KEY) ?? []; } catch (_e) {
            return [];
        }
    };
    const dlg = new RenameDialog({
        title: _('Workspace name (empty = default name)'),
        value: storedName(names(), index),
        hint: nameFor([], index),
        onConfirm: text => wmPrefs.set_strv(NAMES_KEY,
            withName(names(), index, text)),
    });
    if (dlg.open() !== false) return dlg;
    try { dlg.destroy(); } catch (_e) {}
    return null;
}

/** Whether Meta.Window `win` is a window of the colour chooser. */
function _isPickerWindow(win) {
    if (!win) return false;
    const ids = [win.get_gtk_application_id?.(), win.get_wm_class?.(),
        win.get_wm_class_instance?.()];
    return ids.some(id => typeof id === 'string'
        && id.toLowerCase() === _PICKER_APP_ID.toLowerCase());
}

export const indicatorDescriptor = {
    id: 'workspaces',
    displayName: 'Workspaces',
    defaultEnabled: true,
    ctor: (opts) => new WorkspacesIndicator(opts),
};
