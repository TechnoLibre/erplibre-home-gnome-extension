import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences}
    from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {setGettext, _} from './lib/i18n.js';
import {exportSettingsAsObj, importSettingsFromObj, resetAllSettings,
    parseList, serializeList}
    from './lib/settings.js';
import {readLogTail, clearLog} from './lib/log.js';
import {gitPull, gitAbortRebase, gitCommitPush, readSyncFile, writeSyncFile}
    from './lib/git-sync.js';
import {defaultMediaEntry as defaultFilmEntry, normaliseMediaUrl}
    from './lib/media-helpers.js';
import {addFolderEntries} from './lib/pencil-helpers.js';
import {POLL_S, ENROLL_METHODS} from './lib/inventory.js';
import {isValidCidrV4} from './lib/network.js';
import {InventoryPrefs, messageFor, statusText}
    from './lib/inventory-prefs.js';
import {COLORS_KEY, NAMES_KEY, NO_COLOR, WM_PREFS_SCHEMA, autoColor,
    colorFor, nameEntrySync, prefsWorkspaceCount, rgbaToHex, storedColor,
    storedName, systemSettings, withColor,
    withName} from './lib/workspaces.js';
import {GRID_COLUMNS_KEY, GRID_COLUMNS_MAX, GRID_COLUMNS_MIN,
    GRID_FIXED_KEY, GRID_FIXED_MODES, GRID_ROWS_KEY, GRID_ROWS_MAX,
    GRID_ROWS_MIN, GRID_SHOW_COLUMN_KEY, GRID_SHOW_LINE_KEY,
    KEEP_WHEN_LOCKED_KEY, LAYOUT_KEY, LAYOUT_MODES, layoutPrefsState,
    normalizeFixed, normalizeMode, useFixedGrid}
    from './lib/workspace-layout.js';
import {TERMINAL_APP_CHOICES} from './lib/terminal-app.js';
import {deleteFromStore, parseLayouts} from './lib/terminal-layout.js';
import {fill} from './lib/terminal-model.js';
import {AUTO_RELOAD_CLEAN_KEY, AUTO_RELOAD_KEY, AUTO_RELOAD_TESTS_KEY}
    from './lib/auto-reload.js';

// Labels resolved at fillPreferencesWindow() time so _() is wired.
const INDICATOR_IDS = [
    'controller', 'pencil', 'media', 'erplibre', 'network', 'device',
    'summary', 'workspaces', 'terminals',
];

export default class ERPLibreHomePrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        setGettext((s) => this.gettext ? this.gettext(s) : s);

        const buttonsPage = new Adw.PreferencesPage({
            title: _('Buttons'),
            icon_name: 'view-grid-symbolic',
        });

        const togglesGroup = new Adw.PreferencesGroup({
            title: _('Indicators'),
            description: _('Toggle each panel button on or off.'),
        });
        const labels = {
            controller: _('Controller'),
            pencil:     _('Pencil'),
            media:      _('Media'),
            erplibre:   _('ERPLibre'),
            network:    _('Network'),
            device:     _('Device'),
            summary:    _('Summary'),
            workspaces: _('Workspaces'),
            terminals:  _('Terminals'),
        };
        for (const id of INDICATOR_IDS) {
            const row = new Adw.SwitchRow({
                title: labels[id],
                subtitle: _('Show the {label} indicator in the top bar')
                    .replace('{label}', labels[id].toLowerCase()),
            });
            settings.bind(`enable-${id}`, row, 'active',
                Gio.SettingsBindFlags.DEFAULT);
            togglesGroup.add(row);
        }
        buttonsPage.add(togglesGroup);
        buttonsPage.add(this._buildSpacingGroup(settings));
        buttonsPage.add(this._buildWorkspaceLayoutGroup(settings));
        buttonsPage.add(this._buildWorkspacesGroup(settings));
        buttonsPage.add(this._buildTerminalGroup(settings));

        const orderGroup = new Adw.PreferencesGroup({
            title: _('Order in top bar'),
            description: _('Drag rows to change the left-to-right order.'),
        });
        buttonsPage.add(orderGroup);

        const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE});
        orderGroup.add(list);
        this._refreshOrderList(list, settings);

        window.add(buttonsPage);
        window.add(this._buildPencilPage(settings));
        window.add(this._buildFilmPage(settings));
        window.add(this._buildErpLibrePage(settings));
        window.add(this._buildNetworkPage(settings));
        window.add(this._buildInventoryPage(settings));
        window.add(this._buildThemingPage(settings));
        window.add(this._buildAdvancedPage(settings));
        window.add(this._buildSyncPage(settings));
        window.add(this._buildLogPage(settings));
        window.add(this._buildHelpPage());
        window.add(this._buildAboutPage());
    }

    /**
     * « Top bar » group: the side padding of this extension's buttons
     * (`panel-icon-spacing`). The adjustment mirrors the schema range;
     * the Shell restyles the mounted buttons on each change.
     */
    _buildSpacingGroup(settings) {
        const group = new Adw.PreferencesGroup({title: _('Top bar')});
        const row = new Adw.SpinRow({
            title: _('Icon spacing'),
            subtitle: _('Pixels on each side of each button. '
                + 'Lower brings the icons closer; the theme uses 12.'),
            adjustment: new Gtk.Adjustment({lower: 0, upper: 12,
                step_increment: 1, page_increment: 2}),
        });
        settings.bind('panel-icon-spacing', row, 'value',
            Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
        return group;
    }

    _buildAboutPage() {
        const page = new Adw.PreferencesPage({
            title: _('About'), icon_name: 'dialog-information-symbolic',
        });

        const home = new Adw.PreferencesGroup({title: 'ERPLibre Home'});
        page.add(home);
        // The version metadata.json declares, as extensions.gnome.org
        // numbers the releases.
        home.add(new Adw.ActionRow({title: _('Version'),
            subtitle: String(this.metadata?.version ?? '?')}));

        const erp = new Adw.PreferencesGroup({
            title: _('ERPLibre'),
            description: _('Community fork of Odoo Community Edition under '
                + 'AGPL-3.0+. Supports Odoo 12 through 18 (default 18.0) '
                + 'and ships the Stream Deck tooling shown in this '
                + 'extension.'),
        });
        page.add(erp);
        erp.add(this._linkRow(_('Project page'),
            'github.com/ERPLibre/ERPLibre',
            'https://github.com/ERPLibre/ERPLibre'));
        erp.add(this._linkRow(_('Documentation'),
            'erplibre.readthedocs.io',
            'https://erplibre.readthedocs.io'));
        erp.add(this._linkRow(_('Issue tracker'),
            'github.com/ERPLibre/ERPLibre/issues',
            'https://github.com/ERPLibre/ERPLibre/issues'));

        const tlc = new Adw.PreferencesGroup({
            title: _('TechnoLibre'),
            description: _('Quebec-based open-source company maintaining '
                + 'ERPLibre and the Stream Deck integration. Sponsors '
                + 'community development and offers commercial support.'),
        });
        page.add(tlc);
        tlc.add(this._linkRow(_('Website'), 'technolibre.ca',
            'https://technolibre.ca'));
        tlc.add(this._linkRow(_('Contact'), 'gnome-extension@technolibre.ca',
            'mailto:gnome-extension@technolibre.ca'));

        const plugin = new Adw.PreferencesGroup({
            title: _('Stream Deck integration'),
            description: _('GNOME shell extension + Python deck driver '
                + 'under script/stream_deck/. Hooks Claude sessions, mpv, '
                + 'VLC, gallery server and Mutter window tiling onto the '
                + 'Elgato hardware.'),
        });
        page.add(plugin);
        plugin.add(this._linkRow(_('Source code'),
            'github.com/TechnoLibre/erplibre-home-gnome-extension',
            'https://github.com/TechnoLibre/erplibre-home-gnome-extension'));
        plugin.add(this._linkRow(_('License'), 'AGPL-3.0+',
            'https://www.gnu.org/licenses/agpl-3.0.html'));

        return page;
    }

    _linkRow(title, subtitle, uri) {
        const row = new Adw.ActionRow({title, subtitle});
        const btn = new Gtk.LinkButton({
            uri,
            label: _('Open'),
            valign: Gtk.Align.CENTER,
        });
        row.add_suffix(btn);
        row.set_activatable_widget(btn);
        return row;
    }

    _buildHelpPage() {
        const page = new Adw.PreferencesPage({
            title: _('Help'), icon_name: 'help-about-symbolic',
        });

        const badges = new Adw.PreferencesGroup({
            title: _('Badge colours'),
            description: _('Counts shown beside each top-bar indicator.'),
        });
        page.add(badges);
        for (const [title, subtitle] of [
            [_('● Blue — catalogue count'),
                _('Paths, decks, instances or media stored in the '
                    + 'indicator.')],
            [_('● Green — active session'),
                _('Alive Claude session: SessionStart or UserPromptSubmit '
                    + 'fired and the session is between turns.')],
            [_('● Cyan — computing'),
                _('PreToolUse hook fired — Claude is running a tool.')],
            [_('● Yellow — awaiting answer'),
                _('Stop hook fired — Claude finished its turn and waits '
                    + 'for the next prompt.')],
            [_('● Red — needs attention'),
                _('Notification hook fired — Claude needs explicit input '
                    + '(approval, missing tool, etc.).')],
        ]) {
            badges.add(new Adw.ActionRow({title, subtitle}));
        }

        const hooks = new Adw.PreferencesGroup({
            title: _('Claude hooks'),
            description: _('How the Claude session badges stay in sync '
                + 'with the agent. Install them once with '
                + 'hooks/install_claude_hooks.py (make claude_install_hooks '
                + 'in ERPLibre).'),
        });
        page.add(hooks);
        for (const [title, subtitle] of [
            ['SessionStart / UserPromptSubmit',
                _('Marks the session as active (green) and captures the '
                    + 'focused window id for terminal focus + Set window.')],
            ['PreToolUse',
                _('Marks the session as computing (cyan).')],
            ['Stop',
                _('Marks the session as awaiting answer (yellow).')],
            ['Notification',
                _('Marks the session as needs attention (red) and '
                    + 'optionally fires a desktop notification.')],
            ['SessionEnd',
                _('Removes the state file when Claude exits cleanly.')],
            [_('Ctrl+C interrupt'),
                _('Treated like Stop — the session goes back to '
                    + 'awaiting answer instead of staying computing.')],
        ]) {
            hooks.add(new Adw.ActionRow({title, subtitle}));
        }

        const interactions = new Adw.PreferencesGroup({
            title: _('Indicator interactions'),
            description: _('Mouse shortcuts on the top-bar icons.'),
        });
        page.add(interactions);
        for (const [title, subtitle] of [
            [_('Hover'),
                _('Shows a tooltip with the per-kind breakdown.')],
            [_('Click on a pencil count badge'),
                _('Opens the dropdown filtered by that kind '
                    + '(active / awaiting / notify). A × Clear row at the '
                    + 'top resets the filter.')],
            [_('Click on a session row'),
                _('Focuses the terminal window saved at SessionStart.')],
            [_('Set window…'),
                _('Re-saves the focused window for that session if the '
                    + 'terminal was reopened or moved.')],
        ]) {
            interactions.add(new Adw.ActionRow({title, subtitle}));
        }

        const tiler = new Adw.PreferencesGroup({
            title: _('Tiling on the deck'),
            description: _('TILE button on the deck enters a corner-pick '
                + 'mode.'),
        });
        page.add(tiler);
        for (const [title, subtitle] of [
            [_('Pick two corners'),
                _('First press selects the top-left of the target tile, '
                    + 'second press selects the bottom-right. The focused '
                    + 'window is moved + resized via the Mutter D-Bus '
                    + 'API.')],
            [_('Auto-cancel after 5 s'),
                _('If the second corner is never picked, tiling mode '
                    + 'returns to idle without touching the focused '
                    + 'window.')],
        ]) {
            tiler.add(new Adw.ActionRow({title, subtitle}));
        }

        return page;
    }

    _buildSyncPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Sync'), icon_name: 'folder-remote-symbolic',
        });
        const grp = new Adw.PreferencesGroup({title: _('Git sync')});
        page.add(grp);

        const enRow = new Adw.SwitchRow({title: _('Enable git sync')});
        settings.bind('enable-git-sync', enRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        grp.add(enRow);

        const pathRow = new Adw.EntryRow({
            title: _('Sync repo path (must contain a git repo)')});
        settings.bind('git-sync-path', pathRow, 'text',
            Gio.SettingsBindFlags.DEFAULT);
        const browse = new Gtk.Button({label: _('Browse…'),
            valign: Gtk.Align.CENTER});
        browse.connect('clicked', () => this._chooseSyncRepo(page, settings));
        pathRow.add_suffix(browse);
        grp.add(pathRow);

        const warn = new Adw.ActionRow({
            title: _('Last write wins on conflict.'),
            subtitle: _('Manual merges may be required.'),
        });
        grp.add(warn);

        const nowRow = new Adw.ActionRow({title: _('Sync now'),
            subtitle: _('Pull, import, then commit and push the settings.')});
        const nowBtn = new Gtk.Button({label: _('Sync now'),
            valign: Gtk.Align.CENTER});
        nowBtn.connect('clicked', () => this._syncNow(settings, nowBtn, nowRow));
        nowRow.add_suffix(nowBtn);
        grp.add(nowRow);

        return page;
    }

    /**
     * Opens a folder chooser and writes the chosen folder to
     * `git-sync-path`, which the path row follows. The chooser opens on
     * the current `git-sync-path` when it names an existing folder, else
     * where GTK chooses. A dismissed chooser, or one that fails, changes
     * nothing.
     */
    _chooseSyncRepo(page, settings) {
        const dialog = new Gtk.FileDialog({
            title: _('Choose the sync repository'), modal: true});
        const current = settings.get_string('git-sync-path').trim();
        if (current && GLib.file_test(current, GLib.FileTest.IS_DIR))
            dialog.set_initial_folder(Gio.File.new_for_path(current));
        dialog.select_folder(page.get_root() ?? null, null, (dlg, res) => {
            let path;
            try {
                path = dlg.select_folder_finish(res)?.get_path();
            } catch (_e) {
                return;
            }
            if (path) settings.set_string('git-sync-path', path);
        });
    }

    /**
     * Runs the git sync at once: pull (a failure aborts the rebase and
     * stops there), import the repository's file, write the settings back
     * to it, commit and push. `row` shows how it went.
     */
    async _syncNow(settings, button, row) {
        const repo = settings.get_string('git-sync-path').trim();
        if (!repo) {
            row.set_subtitle(_('Set the sync repo path first.'));
            return;
        }
        button.set_sensitive(false);
        try {
            if (!await gitPull(repo)) {
                await gitAbortRebase(repo);
                row.set_subtitle(
                    _('git pull failed. Manual merge required.'));
                return;
            }
            const obj = await readSyncFile(repo);
            if (obj) await importSettingsFromObj(settings, obj);
            await writeSyncFile(repo, exportSettingsAsObj(settings));
            row.set_subtitle(await gitCommitPush(repo, GLib.get_host_name())
                ? _('Synced.') : _('git commit or push failed.'));
        } catch (e) {
            row.set_subtitle(_('Sync failed: {err}')
                .replace('{err}', e.message || e));
        } finally {
            button.set_sensitive(true);
        }
    }

    _buildAdvancedPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Advanced'), icon_name: 'document-properties-symbolic',
        });
        // A group title is Pango markup: a bare '&' makes it invalid and
        // the title renders empty.
        const grp = new Adw.PreferencesGroup({
            title: GLib.markup_escape_text(_('Backup & restore'), -1)});
        page.add(grp);

        const exp = new Adw.ActionRow({title: _('Export settings…')});
        const expBtn = new Gtk.Button({label: _('Export'),
            valign: Gtk.Align.CENTER});
        expBtn.connect('clicked', () => this._exportSettings(settings, page));
        exp.add_suffix(expBtn);
        grp.add(exp);

        const imp = new Adw.ActionRow({title: _('Import settings…')});
        const impBtn = new Gtk.Button({label: _('Import'),
            valign: Gtk.Align.CENTER});
        impBtn.connect('clicked', () => this._importSettings(settings, page));
        imp.add_suffix(impBtn);
        grp.add(imp);

        const rst = new Adw.ActionRow({title: _('Reset to defaults')});
        const rstBtn = new Gtk.Button({label: _('Reset'),
            valign: Gtk.Align.CENTER, css_classes: ['destructive-action']});
        rstBtn.connect('clicked', () => this._confirmReset(settings, page));
        rst.add_suffix(rstBtn);
        grp.add(rst);

        page.add(this._buildAutoReloadGroup(settings));
        return page;
    }

    /**
     * « Automatic hot reload » group: a switch per key of
     * lib/auto-reload.js, each saying what it does when on and when off.
     * The two options are greyed out while the feature is off.
     */
    _buildAutoReloadGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Automatic hot reload'),
            description: _('Loads each new commit of the extension\'s own '
                + 'git repository into the running GNOME Shell, without '
                + 'logging out. A commit that changes what only a login '
                + 'reads in metadata.json (the UUID, the GNOME versions, '
                + 'the session modes, the settings schema) is not '
                + 'reloaded: a notification asks to log out and back in.'),
        });
        const onRow = new Adw.SwitchRow({
            title: _('Reload on a new commit'),
            subtitle: _('On: each new commit is checked, then loaded as a '
                + 'copy of the extension under a new UUID; its menus and '
                + 'dialogs close during the swap, and the newest copy is '
                + 'the one the next login starts. A failed check keeps the '
                + 'running version and writes the reason to the GNOME '
                + 'Shell journal. Commits made while it is off come with '
                + 'the next one. Off: nothing is watched; the device '
                + 'menu can still reload by hand.'),
        });
        settings.bind(AUTO_RELOAD_KEY, onRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        group.add(onRow);

        const testsRow = new Adw.SwitchRow({
            title: _('Run the unit tests before loading'),
            subtitle: _('On: the check also runs the extension\'s node unit '
                + 'tests, which takes a few seconds; a failing test keeps '
                + 'the running version, and without node the tests are '
                + 'skipped and the journal says so. Off: the check is the '
                + 'syntax of the JavaScript files GNOME Shell and the '
                + 'preferences load, and the compilation of the settings '
                + 'schema.'),
        });
        settings.bind(AUTO_RELOAD_TESTS_KEY, testsRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        group.add(testsRow);

        const cleanRow = new Adw.SwitchRow({
            title: _('Remove the older reload copies'),
            subtitle: _('On: once the new copy runs, the earlier reload '
                + 'copies are removed from the extensions folder; the '
                + 'installed extension and the running copy are always '
                + 'kept. Off: each reload leaves its copy in that folder.'),
        });
        settings.bind(AUTO_RELOAD_CLEAN_KEY, cleanRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        group.add(cleanRow);

        for (const row of [testsRow, cleanRow])
            settings.bind(AUTO_RELOAD_KEY, row, 'sensitive',
                Gio.SettingsBindFlags.GET);
        return group;
    }

    _exportSettings(settings, parent) {
        const dlg = new Gtk.FileChooserNative({
            title: _('Export settings'), action: Gtk.FileChooserAction.SAVE,
            accept_label: _('Save'), cancel_label: _('Cancel'),
            modal: true, transient_for: parent.get_root?.(),
        });
        dlg.set_current_name('erplibre-home-settings.json');
        dlg.connect('response', (_d, response) => {
            if (response === Gtk.ResponseType.ACCEPT) {
                const file = dlg.get_file();
                const obj = exportSettingsAsObj(settings);
                file.replace_contents(
                    new TextEncoder().encode(JSON.stringify(obj, null, 2)),
                    null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            }
            dlg.destroy();
        });
        dlg.show();
    }

    _importSettings(settings, parent) {
        const dlg = new Gtk.FileChooserNative({
            title: _('Import settings'), action: Gtk.FileChooserAction.OPEN,
            accept_label: _('Open'), cancel_label: _('Cancel'),
            modal: true, transient_for: parent.get_root?.(),
        });
        dlg.connect('response', async (_d, response) => {
            if (response === Gtk.ResponseType.ACCEPT) {
                const file = dlg.get_file();
                const [, contents] = file.load_contents(null);
                const text = new TextDecoder().decode(contents);
                try {
                    const obj = JSON.parse(text);
                    await importSettingsFromObj(settings, obj);
                } catch (_e) {}
            }
            dlg.destroy();
        });
        dlg.show();
    }

    /**
     * Asks before resetting every synced key to its default; only the
     * « Reset » answer resets. Adw.AlertDialog from libadwaita 1.5,
     * Adw.MessageDialog before it.
     */
    _confirmReset(settings, parent) {
        const props = {
            heading: _('Reset every setting?'),
            body: _('Paths, media, instances and every option go back to '
                + 'their defaults. This cannot be undone.'),
        };
        const dialog = Adw.AlertDialog
            ? new Adw.AlertDialog(props)
            : new Adw.MessageDialog({...props, modal: true,
                transient_for: parent.get_root?.()});
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('reset', _('Reset'));
        dialog.set_response_appearance('reset',
            Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.set_default_response('cancel');
        dialog.set_close_response('cancel');
        dialog.connect('response', (_d, response) => {
            if (response === 'reset') resetAllSettings(settings);
        });
        if (Adw.AlertDialog) dialog.present(parent);
        else dialog.present();
    }

    _widenAdwClamp(widget) {
        if (!widget) return false;
        if (widget instanceof Adw.Clamp) {
            // 32 768 is the GTK widget size cap; anything that big
            // effectively disables the clamp horizontally.
            widget.maximum_size = 32768;
            return true;
        }
        let child = widget.get_first_child?.();
        while (child) {
            if (this._widenAdwClamp(child)) return true;
            child = child.get_next_sibling?.();
        }
        return false;
    }

    _refreshOrderList(list, settings) {
        const known = new Set(['controller','pencil','media','erplibre',
            'network','device','summary','workspaces','terminals']);
        let order = settings.get_strv('button-order')
            .filter(id => known.has(id));
        for (const id of known)
            if (!order.includes(id)) order.push(id);

        while (list.get_first_child())
            list.remove(list.get_first_child());

        for (const id of order) {
            const row = new Gtk.ListBoxRow({name: id});
            const lbl = new Gtk.Label({
                label: id,
                xalign: 0,
                margin_start: 8,
                margin_end: 8,
                margin_top: 6,
                margin_bottom: 6,
            });
            row.set_child(lbl);

            // Drag source
            const src = new Gtk.DragSource();
            src.connect('prepare',
                () => Gdk.ContentProvider.new_for_value(id));
            row.add_controller(src);

            // Drop target
            const tgt = new Gtk.DropTarget({
                actions: Gdk.DragAction.MOVE,
                formats: Gdk.ContentFormats.new_for_gtype(GObject.TYPE_STRING),
            });
            tgt.connect('drop', (_t, value) => {
                if (typeof value !== 'string') return false;
                const fromIdx = order.indexOf(value);
                const toIdx = order.indexOf(id);
                if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx)
                    return false;
                order.splice(fromIdx, 1);
                order.splice(toIdx, 0, value);
                settings.set_strv('button-order', order);
                this._refreshOrderList(list, settings);
                return true;
            });
            row.add_controller(tgt);

            list.append(row);
        }
    }

    /**
     * « Workspace layout » group: `workspace-layout` as a combo, then for
     * a grid the side it fixes (`workspace-grid-fixed`, a combo), the
     * size of that side (one spin row, written to `workspace-grid-rows`
     * or `workspace-grid-columns` as the combo says), a switch for
     * `workspace-grid-show-line` and one for `workspace-grid-show-column`
     * (each workspace's name starts with its row, its column or both on
     * the top-bar label, the menu tiles and the Stream Deck keys,
     * whatever side is fixed),
     * a switch for `keep-active-when-locked` outside the horizontal
     * layout, and the number of workspaces (layoutPrefsState); the
     * dynamic-workspaces note says which rule runs while the screen is
     * locked, after that key. GNOME's own settings,
     * dynamic-workspaces of org.gnome.mutter and num-workspaces of
     * org.gnome.desktop.wm.preferences, are written by the two buttons
     * only, on a click. The rows follow the keys while the window is
     * open.
     */
    _buildWorkspaceLayoutGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Workspace layout'),
            description: _('How the workspaces are laid out. Mutter '
                + 'follows it for the switch shortcuts (Ctrl+Alt+arrows) '
                + 'and the workspaces indicator draws its menu from it.'),
        });
        const subtitles = {
            horizontal: _('GNOME\'s own layout, left untouched.'),
            vertical: _('GNOME Shell runs the switch animation, the '
                + 'overview and the touchpad swipe top to bottom; the '
                + 'workspace thumbnails and the switcher popup stay a '
                + 'row. Ctrl+Alt+Up/Down switch; GNOME Shell ignores the '
                + 'left/right shortcuts (Super+Page Up/Down) in this '
                + 'layout.'),
            grid: _('Ctrl+Alt+arrows move through the grid and the '
                + 'switch slides the same way. The overview and the '
                + 'touchpad swipe still show a single row.'),
        };
        const model = new Gtk.StringList();
        for (const label of [_('Left to right'), _('Top to bottom'),
            _('Grid')])
            model.append(label);
        const combo = new Adw.ComboRow({title: _('Workspace layout'), model});
        group.add(combo);

        const fixedModel = new Gtk.StringList();
        for (const label of [_('Number of rows'), _('Number of columns')])
            fixedModel.append(label);
        const fixedCombo = new Adw.ComboRow({title: _('Fix'),
            model: fixedModel});
        group.add(fixedCombo);

        // One spin row for the fixed side; its key follows the combo.
        const sides = {
            rows: {key: GRID_ROWS_KEY, min: GRID_ROWS_MIN,
                max: GRID_ROWS_MAX, title: _('Rows'),
                subtitle: _('The columns follow from the number of '
                    + 'workspaces.'),
                note: _('GNOME adds and removes workspaces as windows open '
                    + 'and close. In a grid, the columns in use stay whole '
                    + 'and one empty column stays on their right: the '
                    + 'extension removes no workspace among them and '
                    + 'inserts none. {lock} A fixed number keeps every '
                    + 'workspace in place.'),
                count: _('{n} workspaces: {cols} columns of {rows}.')},
            columns: {key: GRID_COLUMNS_KEY, min: GRID_COLUMNS_MIN,
                max: GRID_COLUMNS_MAX, title: _('Columns'),
                subtitle: _('The rows follow from the number of '
                    + 'workspaces.'),
                note: _('GNOME adds and removes workspaces as windows open '
                    + 'and close. In a grid, the rows in use stay whole and '
                    + 'one empty row stays below them: the extension removes '
                    + 'no workspace among them and inserts none. {lock} A '
                    + 'fixed number keeps every workspace in place.'),
                count: _('{n} workspaces: {rows} rows of {cols}.')},
        };
        const side = () => sides[normalizeFixed(
            settings.get_string(GRID_FIXED_KEY))];
        const sideAdjustment = new Gtk.Adjustment({lower: GRID_ROWS_MIN,
            upper: GRID_ROWS_MAX, step_increment: 1, page_increment: 1});
        const sideRow = new Adw.SpinRow({adjustment: sideAdjustment});
        group.add(sideRow);

        // The prefix switches: each key with its own row, both in one
        // prefix (« R2C3 · ») when both are on.
        const prefixRows = [
            {key: GRID_SHOW_LINE_KEY, row: new Adw.SwitchRow({
                title: _('Show the row number'),
                subtitle: _('Each workspace\'s name starts with its '
                    + 'row, as in « R2 · Workspace 5 »: on the top-bar '
                    + 'label, the menu tiles and the Stream Deck keys.')})},
            {key: GRID_SHOW_COLUMN_KEY, row: new Adw.SwitchRow({
                title: _('Show the column number'),
                subtitle: _('Each workspace\'s name starts with its '
                    + 'column, as in « C2 · Workspace 5 »: on the top-bar '
                    + 'label, the menu tiles and the Stream Deck keys.')})},
        ];
        for (const {row} of prefixRows) group.add(row);

        // The note's {lock}: what runs while the screen is locked, after
        // KEEP_WHEN_LOCKED_KEY.
        const lockNotes = {
            kept: _('While the screen is locked, the extension keeps this '
                + 'rule.'),
            gnome: _('While the screen is locked, GNOME\'s own rule '
                + 'applies.'),
        };
        const keepRow = new Adw.SwitchRow({
            title: _('Keep the workspace layout while the screen is locked'),
            subtitle: _('On: the layout and its workspaces stay as they are '
                + 'while the screen is locked, and nothing of the extension '
                + 'shows on the lock screen. Off: GNOME\'s own layout and '
                + 'rule run while the screen is locked; with dynamic '
                + 'workspaces in a grid, GNOME may remove an empty '
                + 'workspace in the middle and move the windows that '
                + 'follow to other cells.'),
        });
        group.add(keepRow);

        const mutter = systemSettings(Gio, 'org.gnome.mutter');
        const wmPrefs = systemSettings(Gio, WM_PREFS_SCHEMA);
        const fixedRow = new Adw.ActionRow({
            title: _('Dynamic workspaces are on'),
        });
        const fixedBtn = new Gtk.Button({valign: Gtk.Align.CENTER});
        fixedRow.add_suffix(fixedBtn);
        group.add(fixedRow);

        const dynamicRow = new Adw.ActionRow({
            title: _('Fixed workspaces'),
        });
        const dynamicBtn = new Gtk.Button({
            label: _('Back to dynamic workspaces'),
            valign: Gtk.Align.CENTER,
        });
        dynamicRow.add_suffix(dynamicBtn);
        group.add(dynamicRow);

        const state = () => layoutPrefsState({
            mode: settings.get_string(LAYOUT_KEY),
            fixed: settings.get_string(GRID_FIXED_KEY),
            rows: settings.get_int(GRID_ROWS_KEY),
            columns: settings.get_int(GRID_COLUMNS_KEY),
            dynamic: mutter && wmPrefs
                ? mutter.get_boolean('dynamic-workspaces') : null,
            numWorkspaces: wmPrefs?.get_int('num-workspaces') ?? 0,
        });
        const sync = () => {
            const mode = normalizeMode(settings.get_string(LAYOUT_KEY));
            const idx = LAYOUT_MODES.indexOf(mode);
            if (combo.get_selected() !== idx) combo.set_selected(idx);
            combo.set_subtitle(subtitles[mode]);
            const st = state();
            const fixedIdx = GRID_FIXED_MODES.indexOf(st.fixed);
            if (fixedCombo.get_selected() !== fixedIdx)
                fixedCombo.set_selected(fixedIdx);
            const s = sides[st.fixed];
            sideAdjustment.lower = s.min;
            sideAdjustment.upper = s.max;
            sideRow.set_title(s.title);
            sideRow.set_subtitle(s.subtitle);
            if (sideRow.get_value() !== st.span) sideRow.set_value(st.span);
            fixedCombo.set_visible(st.showGrid);
            sideRow.set_visible(st.showGrid);
            for (const {key, row} of prefixRows) {
                row.set_visible(st.showGrid);
                const on = settings.get_boolean(key);
                if (row.get_active() !== on) row.set_active(on);
            }
            const keep = settings.get_boolean(KEEP_WHEN_LOCKED_KEY);
            if (keepRow.get_active() !== keep) keepRow.set_active(keep);
            keepRow.set_visible(mode !== 'horizontal');
            fixedRow.set_visible(st.showFixed);
            fixedRow.set_subtitle(fill(s.note,
                {lock: keep ? lockNotes.kept : lockNotes.gnome}));
            fixedBtn.set_label(fill(
                _('Use {rows} × {cols} fixed workspaces'),
                {rows: st.rows, cols: st.columns}));
            dynamicRow.set_visible(st.showDynamic);
            dynamicRow.set_subtitle(fill(s.count,
                {n: wmPrefs?.get_int('num-workspaces') ?? 0,
                    rows: st.gridRows, cols: st.gridColumns}));
        };
        combo.connect('notify::selected', () => {
            const value = LAYOUT_MODES[combo.get_selected()] ?? 'horizontal';
            if (settings.get_string(LAYOUT_KEY) !== value)
                settings.set_string(LAYOUT_KEY, value);
        });
        fixedCombo.connect('notify::selected', () => {
            const value = GRID_FIXED_MODES[fixedCombo.get_selected()];
            if (value && settings.get_string(GRID_FIXED_KEY) !== value)
                settings.set_string(GRID_FIXED_KEY, value);
        });
        sideRow.connect('notify::value', () => {
            const {key} = side();
            const value = Math.round(sideRow.get_value());
            if (settings.get_int(key) !== value) settings.set_int(key, value);
        });
        for (const {key, row} of prefixRows) {
            row.connect('notify::active', () => {
                const value = row.get_active();
                if (settings.get_boolean(key) !== value)
                    settings.set_boolean(key, value);
            });
        }
        keepRow.connect('notify::active', () => {
            const value = keepRow.get_active();
            if (settings.get_boolean(KEEP_WHEN_LOCKED_KEY) !== value)
                settings.set_boolean(KEEP_WHEN_LOCKED_KEY, value);
        });
        fixedBtn.connect('clicked', () => {
            const st = state();
            useFixedGrid(wmPrefs, mutter, st.rows, st.columns);
        });
        dynamicBtn.connect('clicked',
            () => mutter.set_boolean('dynamic-workspaces', true));

        const sigs = [
            [settings, settings.connect(`changed::${LAYOUT_KEY}`, sync)],
            ...[GRID_FIXED_KEY, GRID_ROWS_KEY, GRID_COLUMNS_KEY,
                GRID_SHOW_LINE_KEY, GRID_SHOW_COLUMN_KEY,
                KEEP_WHEN_LOCKED_KEY].map(key =>
                [settings, settings.connect(`changed::${key}`, sync)]),
        ];
        if (mutter) {
            sigs.push([mutter,
                mutter.connect('changed::dynamic-workspaces', sync)]);
        }
        if (wmPrefs) {
            sigs.push([wmPrefs,
                wmPrefs.connect('changed::num-workspaces', sync)]);
        }
        group.connect('destroy', () => {
            for (const [obj, id] of sigs) obj.disconnect(id);
        });
        sync();
        return group;
    }

    /**
     * The workspaces' names and colours, one row per workspace (see
     * prefsWorkspaceCount for how many). Each name entry writes
     * `workspace-names` of org.gnome.desktop.wm.preferences when applied,
     * the key GNOME shares with the overview and Workspace Indicator; a
     * colour button writes `workspace-colors` as `#rrggbb`, a theme
     * button writes NO_COLOR and a reset button empties that workspace's
     * entry (automatic colour, see lib/workspaces.js). Rows follow
     * both keys while the window is open, except a name being edited.
     * Without the GNOME schema the group only says so.
     */
    _buildWorkspacesGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Workspaces'),
            description: _('Names and colours of the workspaces, shown by '
                + 'the workspaces indicator. The names are GNOME\'s own, '
                + 'shared with the overview and the Workspace Indicator '
                + 'extension; an empty name shows the default one. A '
                + 'workspace without a colour of its own takes the next '
                + 'colour of the palette, in workspace order. The '
                + 'list follows the fixed number of workspaces, or the ones '
                + 'already named or coloured: with dynamic workspaces, the '
                + 'indicator\'s Rename workspaces… dialog reaches every '
                + 'open one.'),
        });
        const wmPrefs = systemSettings(Gio, WM_PREFS_SCHEMA);
        if (!wmPrefs) {
            group.add(new Adw.ActionRow({
                title: _('GNOME workspace settings are not installed'),
            }));
            return group;
        }

        const count = prefsWorkspaceCount(
            wmPrefs.get_int('num-workspaces'),
            wmPrefs.get_strv(NAMES_KEY), settings.get_strv(COLORS_KEY));
        const syncs = [];
        for (let i = 0; i < count; i++)
            syncs.push(this._workspaceRows(group, settings, wmPrefs, i));

        const sigs = [
            [wmPrefs, wmPrefs.connect(`changed::${NAMES_KEY}`,
                () => syncs.forEach(s => s.names()))],
            [settings, settings.connect(`changed::${COLORS_KEY}`,
                () => syncs.forEach(s => s.colors()))],
        ];
        group.connect('destroy', () => {
            for (const [obj, id] of sigs) obj.disconnect(id);
        });
        return group;
    }

    /**
     * The rows of workspace `index` in `group`: an entry for its name,
     * then its colour. Returns {names, colors}, the functions that bring
     * each row back to its key.
     */
    _workspaceRows(group, settings, wmPrefs, index) {
        const title = fill(_('Workspace {n}'), {n: index + 1});
        const nameRow = new Adw.EntryRow({
            title, use_markup: false, show_apply_button: true,
        });
        // A change of the key, from another row or from the Shell, leaves
        // a row holding a pending edit as it is (nameEntrySync).
        const entry = nameEntrySync();
        const names = () => {
            const text = entry.sync(
                storedName(wmPrefs.get_strv(NAMES_KEY), index),
                nameRow.get_text());
            if (text !== null) nameRow.set_text(text);
        };
        nameRow.connect('apply', () => {
            wmPrefs.set_strv(NAMES_KEY, withName(
                wmPrefs.get_strv(NAMES_KEY), index, nameRow.get_text()));
            entry.applied();
            names();
        });
        group.add(nameRow);

        const colorRow = new Adw.ActionRow({
            title: fill(_('Colour of {name}'), {name: title}),
        });
        // Gtk.ColorDialogButton comes with GTK 4.10; Gtk.ColorButton
        // stands in for it on an older GTK.
        const colorBtn = Gtk.ColorDialogButton
            ? new Gtk.ColorDialogButton({
                dialog: new Gtk.ColorDialog({with_alpha: false}),
                valign: Gtk.Align.CENTER})
            : new Gtk.ColorButton({use_alpha: false,
                valign: Gtk.Align.CENTER});
        const themeBtn = new Gtk.ToggleButton({
            icon_name: 'action-unavailable-symbolic',
            tooltip_text: _('Theme colour'),
            valign: Gtk.Align.CENTER,
        });
        const clearBtn = new Gtk.Button({
            icon_name: 'edit-undo-symbolic',
            tooltip_text: _('Automatic (in order)'),
            valign: Gtk.Align.CENTER,
        });
        colorRow.add_suffix(colorBtn);
        colorRow.add_suffix(themeBtn);
        colorRow.add_suffix(clearBtn);
        group.add(colorRow);

        const setColor = color => settings.set_strv(COLORS_KEY,
            withColor(settings.get_strv(COLORS_KEY), index, color));
        // `syncing` drops the notify::rgba and toggled signals the key's
        // own update raises. The theme's colour shows a fully transparent
        // swatch: the dialog has no alpha, so every colour it returns
        // differs from that swatch and raises notify::rgba. An automatic
        // colour shows its effective colour: picking that very colour
        // raises nothing, and the workspace keeps the same colour anyway.
        let syncing = false;
        const colors = () => {
            const stored = storedColor(settings.get_strv(COLORS_KEY), index);
            const color = colorFor(settings.get_strv(COLORS_KEY), index);
            if (stored === NO_COLOR)
                colorRow.set_subtitle(_('Theme colour'));
            else if (stored === '')
                colorRow.set_subtitle(fill(_('Automatic: {color}'),
                    {color: autoColor(index)}));
            else
                colorRow.set_subtitle(fill(_('Custom: {color}'), {color}));
            const rgba = new Gdk.RGBA();
            if (!color) {
                rgba.alpha = 0;
            } else if (!rgba.parse(color)) {
                return;
            }
            syncing = true;
            try {
                colorBtn.set_rgba(rgba);
                themeBtn.set_active(stored === NO_COLOR);
                clearBtn.set_sensitive(stored !== '');
            } finally {
                syncing = false;
            }
        };
        colorBtn.connect('notify::rgba', () => {
            if (!syncing) setColor(rgbaToHex(colorBtn.get_rgba()));
        });
        // Released, the theme button returns the workspace to automatic.
        themeBtn.connect('toggled', () => {
            if (!syncing) setColor(themeBtn.get_active() ? NO_COLOR : '');
        });
        clearBtn.connect('clicked', () => setColor(''));

        names();
        colors();
        return {names, colors};
    }

    /**
     * The `terminal-app` key as a combo row, one entry per value of
     * TERMINAL_APP_CHOICES. Every indicator that opens a terminal reads
     * the key at the click, so a change applies at once. The saved
     * layouts follow (_addLayoutRows).
     */
    _buildTerminalGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Terminals'),
            description: _('Terminal opened by every "open in terminal" '
                + 'action and by the terminals indicator. A terminal that '
                + 'is not installed falls back to automatic.'),
        });
        const labels = {
            'auto': _('Automatic (ptyxis, gnome-terminal, xterm, then kgx)'),
            'ptyxis': 'Ptyxis',
            'gnome-terminal': 'GNOME Terminal',
            'kgx': 'Console (kgx)',
        };
        const model = new Gtk.StringList();
        for (const value of TERMINAL_APP_CHOICES) model.append(labels[value]);
        const row = new Adw.ComboRow({title: _('Terminal application'),
            model});
        const apply = () => {
            const idx = Math.max(0, TERMINAL_APP_CHOICES.indexOf(
                settings.get_string('terminal-app')));
            if (row.get_selected() !== idx) row.set_selected(idx);
        };
        apply();
        row.connect('notify::selected', () => {
            const value = TERMINAL_APP_CHOICES[row.get_selected()] || 'auto';
            if (settings.get_string('terminal-app') !== value)
                settings.set_string('terminal-app', value);
        });
        const sig = settings.connect('changed::terminal-app', apply);
        group.connect('destroy', () => settings.disconnect(sig));
        group.add(row);
        this._addLayoutRows(group, settings);
        return group;
    }

    /**
     * The saved terminal layouts in `group`: a combo row choosing the one
     * restored at login (`terminal-layout-autorestore`, Off = ''), then
     * one row per layout of `terminal-layouts` with a Delete button that
     * asks for a second click within 5 s. Both rebuild when either key
     * changes; a store written by a newer version shows one row and no
     * button. The combo shows Off for a name no layout has, without
     * clearing the key.
     */
    _addLayoutRows(group, settings) {
        const model = new Gtk.StringList();
        const autoRow = new Adw.ComboRow({
            title: _('Restore at login'),
            subtitle: _('Terminal layout restored once when the session '
                + 'starts. Layouts are saved from the terminals menu.'),
            model,
        });
        group.add(autoRow);
        let names = [];
        let rows = [];
        let syncing = false;
        const timers = new Set();
        const clearTimers = () => {
            for (const id of timers) GLib.source_remove(id);
            timers.clear();
        };
        const rebuild = () => {
            const store = parseLayouts(
                settings.get_string('terminal-layouts'));
            names = store.layouts.map(l => l.name);
            const auto = settings.get_string('terminal-layout-autorestore');
            syncing = true;
            try {
                model.splice(0, model.get_n_items(), [_('Off'), ...names]);
                autoRow.set_selected(Math.max(0, names.indexOf(auto) + 1));
            } finally {
                syncing = false;
            }
            clearTimers();
            for (const r of rows) group.remove(r);
            rows = store.newer
                ? [new Adw.ActionRow({title: _('Saved by a newer version '
                    + 'of the extension')})]
                : store.layouts.map(l =>
                    this._layoutRow(l, settings, timers));
            for (const r of rows) group.add(r);
        };
        autoRow.connect('notify::selected', () => {
            if (syncing) return;
            const i = autoRow.get_selected();
            const value = i > 0 ? names[i - 1] ?? '' : '';
            if (settings.get_string('terminal-layout-autorestore') !== value)
                settings.set_string('terminal-layout-autorestore', value);
        });
        const sigs = ['terminal-layouts', 'terminal-layout-autorestore']
            .map(k => settings.connect(`changed::${k}`, rebuild));
        group.connect('destroy', () => {
            clearTimers();
            for (const id of sigs) settings.disconnect(id);
        });
        rebuild();
    }

    /**
     * The row of saved layout `layout`: its name, its window count and
     * when it was saved, and a Delete button. Deleting also clears the
     * restore at login when it names this layout. The button's 5 s timer
     * goes into `timers`, which the caller clears on rebuild.
     */
    _layoutRow(layout, settings, timers) {
        let when = '';
        try {
            when = GLib.DateTime.new_from_iso8601(layout.savedAt, null)
                ?.to_local()?.format('%Y-%m-%d %H:%M') ?? '';
        } catch (_e) {}
        const count = fill(_('{n} window(s)'), {n: layout.windows.length});
        const row = new Adw.ActionRow({title: layout.name,
            subtitle: when ? `${count} · ${when}` : count});
        const del = new Gtk.Button({label: _('Delete'),
            valign: Gtk.Align.CENTER});
        let confirmId = 0;
        del.connect('clicked', () => {
            if (!confirmId) {
                del.set_label(_('Confirm deletion'));
                confirmId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
                    5, () => {
                        timers.delete(confirmId);
                        confirmId = 0;
                        del.set_label(_('Delete'));
                        return GLib.SOURCE_REMOVE;
                    });
                timers.add(confirmId);
                return;
            }
            GLib.source_remove(confirmId);
            timers.delete(confirmId);
            confirmId = 0;
            const res = deleteFromStore(
                settings.get_string('terminal-layouts'), layout.name);
            if (!res) return;
            if (settings.get_string('terminal-layout-autorestore')
                === layout.name)
                settings.set_string('terminal-layout-autorestore', '');
            if (res.removed)
                settings.set_string('terminal-layouts', res.text);
        });
        row.add_suffix(del);
        return row;
    }

    _buildThemingPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Theming'), icon_name: 'preferences-color-symbolic',
        });

        const badgeGroup = new Adw.PreferencesGroup({
            title: _('Badges'),
            description:
                _('Count badges shown beside each top-bar indicator icon.'),
        });
        page.add(badgeGroup);

        const enableRow = new Adw.SwitchRow({
            title: _('Show count badges'),
            subtitle:
                _('Display the number of items beside each indicator icon.'),
        });
        settings.bind('enable-icon-badges', enableRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        badgeGroup.add(enableRow);

        const orientRow = new Adw.ComboRow({
            title: _('Stack direction'),
            subtitle: _('Up to 2 counts, in one rounded group with the '
                + 'icon.\nVertical: stacked right of the icon.\n'
                + 'Horizontal: in a row right of the icon.'),
        });
        const orientModel = new Gtk.StringList();
        orientModel.append(_('Vertical'));
        orientModel.append(_('Horizontal'));
        orientRow.set_model(orientModel);
        const ORIENTATIONS = ['vertical', 'horizontal'];
        const _applyOrient = () => {
            const value = settings.get_string('badge-orientation');
            const idx = Math.max(0, ORIENTATIONS.indexOf(value));
            if (orientRow.get_selected() !== idx) orientRow.set_selected(idx);
        };
        _applyOrient();
        orientRow.connect('notify::selected', () => {
            const value = ORIENTATIONS[orientRow.get_selected()] || 'vertical';
            if (settings.get_string('badge-orientation') !== value)
                settings.set_string('badge-orientation', value);
        });
        settings.connect('changed::badge-orientation', _applyOrient);
        badgeGroup.add(orientRow);

        const group = new Adw.PreferencesGroup({title: _('Icon overrides')});
        page.add(group);

        const indicators = [
            ['controller', 'input-gaming-symbolic'],
            ['pencil',     'document-edit-symbolic'],
            ['media',      'video-x-generic-symbolic'],
            ['erplibre',   'network-server-symbolic'],
            ['network',    'network-wired-symbolic'],
            ['device',     'input-tablet-symbolic'],
            ['terminals',  'utilities-terminal-symbolic'],
        ];

        for (const [id, defaultIcon] of indicators) {
            const row = new Adw.EntryRow({
                title: id,
                text: this._currentOverride(settings, id) || defaultIcon,
            });
            row.connect('changed', () => this._setOverride(settings, id,
                row.get_text()));
            const browse = new Gtk.Button({label: _('Browse…'),
                valign: Gtk.Align.CENTER});
            browse.connect('clicked', () => this._browseSvg(page, path => {
                row.set_text(path);
                this._setOverride(settings, id, path);
            }));
            row.add_suffix(browse);
            group.add(row);
        }
        return page;
    }

    // A file chooser limited to SVG files; `done(path)` gets the choice.
    _browseSvg(parent, done) {
        const dlg = new Gtk.FileChooserNative({
            title: _('Choose an SVG icon'), action: Gtk.FileChooserAction.OPEN,
            accept_label: _('Open'), cancel_label: _('Cancel'),
            modal: true, transient_for: parent.get_root?.(),
        });
        const filter = new Gtk.FileFilter({name: _('SVG images')});
        filter.add_mime_type('image/svg+xml');
        filter.add_pattern('*.svg');
        dlg.add_filter(filter);
        dlg.connect('response', (_d, response) => {
            const path = response === Gtk.ResponseType.ACCEPT
                ? dlg.get_file()?.get_path() : null;
            dlg.destroy();
            if (path) done(path);
        });
        dlg.show();
    }

    _currentOverride(settings, id) {
        try {
            const obj = JSON.parse(
                settings.get_string('icon-overrides') || '{}');
            return obj[id] || '';
        } catch (_e) { return ''; }
    }

    _setOverride(settings, id, value) {
        let obj = {};
        try {
            obj = JSON.parse(settings.get_string('icon-overrides') || '{}');
        } catch (_e) {}
        if (value && value.trim() !== '') obj[id] = value.trim();
        else delete obj[id];
        settings.set_string('icon-overrides', JSON.stringify(obj));
    }

    /**
     * Adds to `group` one row per entry of the JSON list `key` that
     * `keep(entry)` accepts, titled and subtitled by `describe(entry)`
     * ([title, subtitle]), each with a delete button; the rows follow the
     * setting. Editing stays in the indicator's dialog.
     */
    _catalogueRows(settings, group, key, describe, keep = () => true) {
        let rows = [];
        const build = () => {
            for (const r of rows) group.remove(r);
            rows = [];
            parseList(settings.get_string(key)).forEach((entry, index) => {
                if (!keep(entry)) return;
                const [title, subtitle] = describe(entry);
                const row = new Adw.ActionRow({title, subtitle,
                    use_markup: false});
                const del = new Gtk.Button({icon_name: 'user-trash-symbolic',
                    valign: Gtk.Align.CENTER, tooltip_text: _('Delete'),
                    css_classes: ['flat']});
                del.connect('clicked', () => {
                    const list = parseList(settings.get_string(key));
                    list.splice(index, 1);
                    settings.set_string(key, serializeList(list));
                });
                row.add_suffix(del);
                group.add(row);
                rows.push(row);
            });
        };
        settings.connect(`changed::${key}`, build);
        build();
    }

    /**
     * The « Odoo inventory » page: the destinations the inventory service
     * reports to, each with its status, enrollment and removal, then the
     * form that adds one. All of it goes through `inventory`
     * (lib/inventory-prefs.js). While the page is shown, the statuses are
     * read again every POLL_S seconds and the page follows the settings;
     * once hidden it holds no timer and no settings handler. Every row
     * has `use_markup: false`: names, URLs and translations show as
     * written, an `&` included.
     */
    _buildInventoryPage(settings, inventory = new InventoryPrefs({settings})) {
        const page = new Adw.PreferencesPage({
            title: _('Odoo inventory'),
            icon_name: 'network-transmit-receive-symbolic',
        });
        page.add(new Adw.PreferencesGroup({
            title: _('Odoo inventory'),
            description: _('This workstation reports its Stream Decks and '
                + 'its deck service to each Odoo below, which needs the '
                + 'Stream Deck module. The token Odoo returns stays in the '
                + 'GNOME keyring; a key or a password typed here is sent '
                + 'once and never kept.'),
        }));

        const list = new Adw.PreferencesGroup({title: _('Destinations')});
        page.add(list);
        // What a call says once its row has left the list, as a removal
        // does: the destination's name, then the sentence.
        const notice = new Adw.ActionRow({title: '', use_markup: false,
            visible: false});
        const tell = (label, text) => {
            notice.set_title(label);
            notice.set_subtitle(text);
            notice.set_visible(true);
        };
        const empty = new Adw.ActionRow({use_markup: false,
            title: _('No destination yet: add one below.')});
        list.add(notice);
        list.add(empty);
        // A row lives as long as its destination keeps its id, name, URL
        // and database: a call in progress keeps the row, the insensitive
        // buttons and the message line its result goes to.
        const keyOf = d => JSON.stringify([d.id, d.label, d.url, d.db]);
        let rows = [];
        const refresh = () => {
            for (const r of rows) r.refresh();
        };
        const rebuild = () => {
            const wanted = inventory.destinations();
            const keys = new Set(wanted.map(keyOf));
            for (const r of rows.filter(x => !keys.has(x.key))) {
                list.remove(r.widget);
                r.detach();
            }
            const kept = rows.filter(x => keys.has(x.key));
            const byKey = new Map(kept.map(r => [r.key, r]));
            const next = wanted.map(d => byKey.get(keyOf(d)) ??
                {key: keyOf(d), ...this._inventoryRow(inventory, d, tell)});
            // The kept rows stay where they are when the new ones come
            // after them; otherwise every row goes in again, in order.
            const inPlace = kept.every((r, i) => next[i] === r);
            if (!inPlace)
                for (const r of kept) list.remove(r.widget);
            for (const r of inPlace ? next.slice(kept.length) : next)
                list.add(r.widget);
            rows = next;
            empty.set_visible(!rows.length);
            refresh();
        };
        const add = this._inventoryAddGroup(inventory);
        page.add(add.group);

        const handlers = [];
        let timerId = 0;
        const follow = () => {
            if (handlers.length) return false;
            handlers.push(settings.connect('changed::inventory-destinations',
                () => rebuild()));
            handlers.push(settings.connect('changed::instances',
                () => add.reload()));
            handlers.push(settings.connect('changed::inventory-pilot', () => {
                for (const r of rows) r.syncPilot();
                refresh();
            }));
            return true;
        };
        follow();
        rebuild();
        page.connect('map', () => {
            if (follow()) {
                rebuild();
                add.reload();
            } else {
                refresh();
            }
            if (!timerId) {
                timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
                    POLL_S, () => {
                        refresh();
                        return GLib.SOURCE_CONTINUE;
                    });
            }
        });
        page.connect('unmap', () => {
            for (const id of handlers.splice(0)) settings.disconnect(id);
            if (timerId) GLib.source_remove(timerId);
            timerId = 0;
        });
        return page;
    }

    /**
     * The row of destination `dest`: its status, the enrollment method
     * and its fields, and the Enroll, Unenroll and Remove buttons. The
     * pairing code, the key and the password are emptied once their call
     * is over, whatever its outcome. A result goes to the row's message
     * line; once the page has called `detach` (the row left the list, as
     * on a removal), it goes to `tell(label, text)` instead. The « Pilot »
     * switch makes it the one destination whose Odoo may configure the
     * Stream Deck; its pending revision shows with « Apply », or, when Odoo
     * asks at the first pilot report, « Use Odoo's settings » and « Keep my
     * settings »: a click only asks the extension, which applies. Returns
     * `{widget, refresh, detach, syncPilot}`.
     */
    _inventoryRow(inventory, dest, tell) {
        const row = new Adw.ExpanderRow({title: dest.label,
            subtitle: `${dest.url} · ${dest.db}`, use_markup: false});
        const status = new Adw.ActionRow({title: _('Not enrolled'),
            use_markup: false});
        row.add_row(status);

        const methods = new Gtk.StringList();
        for (const label of [_('Pairing code'), _('API key'),
            _('Login and password')])
            methods.append(label);
        const method = new Adw.ComboRow({
            title: _('Enrollment method'),
            subtitle: _('Odoo gives a pairing code under Stream Deck › My '
                + 'workstations › Add a workstation.'),
            model: methods, use_markup: false,
        });
        row.add_row(method);
        const code = new Adw.EntryRow({title: _('Pairing code'),
            use_markup: false});
        const key = new Adw.PasswordEntryRow({title: _('API key'),
            use_markup: false});
        const login = new Adw.EntryRow({title: _('Login'),
            use_markup: false});
        const password = new Adw.PasswordEntryRow({title: _('Password'),
            use_markup: false});
        const fields = [[code], [key], [login, password]];
        for (const w of fields.flat()) row.add_row(w);
        const showMethod = () => {
            const chosen = method.get_selected();
            fields.forEach((ws, i) => ws.forEach(w => w.set_visible(
                i === chosen)));
        };
        method.connect('notify::selected', showMethod);
        showMethod();

        const message = new Adw.ActionRow({title: '', use_markup: false,
            visible: false});
        let attached = true;
        const say = text => {
            if (attached) {
                message.set_title(text);
                message.set_visible(text !== '');
            } else if (text !== '') {
                tell(dest.label, text);
            }
        };
        const enroll = new Gtk.Button({label: _('Enroll'),
            valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
        const unenroll = new Gtk.Button({label: _('Unenroll'),
            valign: Gtk.Align.CENTER});
        const remove = new Gtk.Button({label: _('Remove'),
            valign: Gtk.Align.CENTER, css_classes: ['destructive-action']});
        const actions = new Adw.ActionRow({title: _('Enrollment'),
            use_markup: false});
        for (const b of [enroll, unenroll, remove]) actions.add_suffix(b);
        row.add_row(actions);
        row.add_row(message);

        const pilot = new Adw.SwitchRow({title: _('Pilot'),
            subtitle: _('This Odoo may configure the Stream Deck of this '
                + 'workstation, never without your click. One destination at '
                + 'most.'),
            use_markup: false, active: inventory.pilot() === dest.id});
        let syncing = false;
        pilot.connect('notify::active', () => {
            if (!syncing) inventory.setPilot(dest.id, pilot.get_active());
        });
        const syncPilot = () => {
            syncing = true;
            try {
                pilot.set_active(inventory.pilot() === dest.id);
            } finally {
                syncing = false;
            }
        };
        row.add_row(pilot);

        const config = new Adw.ActionRow({title: '', use_markup: false,
            visible: false});
        const button = (label, css) => new Gtk.Button({label,
            valign: Gtk.Align.CENTER, visible: false,
            css_classes: css ? [css] : []});
        const applyButton = button(_('Apply'), 'suggested-action');
        const takeButton = button(_('Use Odoo\'s settings'),
            'suggested-action');
        const keepButton = button(_('Keep my settings'));
        for (const b of [applyButton, takeButton, keepButton])
            config.add_suffix(b);
        row.add_row(config);
        let pendingRevision = null;
        applyButton.connect('clicked', () =>
            inventory.requestApply(dest.id, pendingRevision));
        takeButton.connect('clicked', () =>
            inventory.requestApply(dest.id, pendingRevision));
        keepButton.connect('clicked', () =>
            inventory.requestApply(dest.id, pendingRevision, true));
        const showPending = p => {
            pendingRevision = p?.revision ?? null;
            const asking = !!p && p.ask.length > 0;
            config.set_visible(!!p);
            applyButton.set_visible(!!p && !asking);
            takeButton.set_visible(asking);
            keepButton.set_visible(asking);
            if (!p) return;
            config.set_title(asking
                ? _('Odoo asks: keep your settings or use Odoo\'s? ({keys})')
                    .replace('{keys}', p.ask.join(', '))
                : _('Stream Deck configuration, revision {n}: {keys}')
                    .replace('{n}', String(p.revision))
                    .replace('{keys}', p.keys.join(', ')));
        };

        const refresh = () => {
            inventory.status(dest.id).then(st => {
                if (!st) return;
                const t = statusText(st);
                status.set_title(t.title);
                status.set_subtitle(t.subtitle);
            }).catch(e => console.log(`[ERPLibreHome:prefs] ${e.message}`));
            inventory.pendingConfig(dest.id).then(showPending)
                .catch(e => console.log(`[ERPLibreHome:prefs] ${e.message}`));
        };
        // Runs `call()` with the buttons insensitive, then shows what
        // `said(result)` returns and the status read again.
        const run = async (call, said) => {
            const buttons = [enroll, unenroll, remove];
            for (const b of buttons) b.set_sensitive(false);
            say('');
            try {
                say(said(await call()));
            } finally {
                for (const b of buttons) b.set_sensitive(true);
                refresh();
            }
        };

        enroll.connect('clicked', () => {
            run(() => inventory.enroll(dest.id, {
                method: ENROLL_METHODS[method.get_selected()],
                code: code.get_text(), key: key.get_text(),
                login: login.get_text(), password: password.get_text(),
            }).finally(() => {
                for (const w of [code, key, password]) w.set_text('');
            }), r => (r.ok
                ? _('Enrolled: the extension reports within a few seconds.')
                : messageFor(r.error)));
        });
        const unenrolled = r => {
            if (!r.ok) return messageFor(r.error);
            if (r.revoked) return _('Unenrolled: Odoo revoked the token.');
            if (r.error) {
                return `${_('The token is forgotten here, but Odoo did not '
                    + 'confirm: revoke this workstation in Odoo.')} ${
                    messageFor(r.error)}`;
            }
            return _('Not enrolled: there was no token to revoke.');
        };
        unenroll.connect('clicked', () => {
            run(() => inventory.unenroll(dest.id), unenrolled);
        });
        // The destination is gone even when the keyring failed: its token
        // may then stay there, out of reach of any Unenroll button.
        const removed = r => {
            if (!r.removed) return messageFor(r.error);
            const said = [_('Destination removed.')];
            if (r.ok) {
                said.push(unenrolled(r));
            } else {
                said.push(messageFor(r.error),
                    _('Its token may remain there: delete it from the '
                        + 'keyring.'));
                if (!r.revoked) {
                    said.push(_('If this workstation was enrolled there, '
                        + 'revoke it in Odoo.'));
                }
            }
            return said.join(' ');
        };
        // A first click asks for a second one within 5 s.
        let confirmId = 0;
        remove.connect('clicked', () => {
            if (!confirmId) {
                remove.set_label(_('Confirm removal'));
                confirmId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
                    5, () => {
                        confirmId = 0;
                        remove.set_label(_('Remove'));
                        return GLib.SOURCE_REMOVE;
                    });
                return;
            }
            GLib.source_remove(confirmId);
            confirmId = 0;
            remove.set_label(_('Remove'));
            run(() => inventory.remove(dest.id), removed);
        });
        const detach = () => {
            attached = false;
        };
        return {widget: row, refresh, detach, syncPilot};
    }

    /**
     * The form that adds a destination: an instance of the `instances`
     * key or any Odoo by its URL, the database and an optional name; a
     * refusal is explained under the form. Returns `{group, reload}`,
     * `reload` listing the instances again.
     */
    _inventoryAddGroup(inventory) {
        const group = new Adw.PreferencesGroup({
            title: _('Add a destination'),
            description: _('Plain HTTP is accepted only to this machine (a '
                + 'local instance, an SSH tunnel); use https anywhere else.'),
        });
        const source = new Adw.ComboRow({title: _('Odoo instance'),
            use_markup: false});
        const url = new Adw.EntryRow({title: _('URL (https://…)'),
            use_markup: false});
        const db = new Adw.EntryRow({title: _('Database'), use_markup: false});
        const label = new Adw.EntryRow({title: _('Name (optional)'),
            use_markup: false});
        const message = new Adw.ActionRow({title: '', use_markup: false,
            visible: false});
        const addButton = new Gtk.Button({label: _('Add'),
            valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
        const addRow = new Adw.ActionRow({title: _('Add this destination'),
            use_markup: false});
        addRow.add_suffix(addButton);
        for (const w of [source, url, db, label, addRow, message])
            group.add(w);

        let instances = [];
        let filled = false;
        const chosen = () => {
            const i = source.get_selected();
            return i > 0 ? instances[i - 1] ?? null : null;
        };
        const onSource = () => {
            const instance = chosen();
            if (instance) {
                url.set_text(instance.url);
                filled = true;
            } else if (filled) {
                url.set_text('');
                filled = false;
            }
            url.set_sensitive(!instance);
        };
        const reload = () => {
            instances = inventory.instances();
            const model = new Gtk.StringList();
            model.append(_('Other, by URL'));
            for (const i of instances) model.append(i.name);
            source.set_model(model);
            source.set_selected(0);
            onSource();
        };
        source.connect('notify::selected', onSource);
        reload();

        addButton.connect('clicked', () => {
            const r = inventory.add({instanceId: chosen()?.id ?? null,
                url: url.get_text(), db: db.get_text(),
                label: label.get_text()});
            if (!r.ok) {
                message.set_title(messageFor(r.reason));
                message.set_visible(true);
                return;
            }
            message.set_visible(false);
            for (const w of [db, label]) w.set_text('');
            source.set_selected(0);
            url.set_text('');
            filled = false;
        });
        return {group, reload};
    }

    _buildNetworkPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Network'), icon_name: 'network-wired-symbolic',
        });
        const opts = new Adw.PreferencesGroup({title: _('Options')});
        const userRow = new Adw.EntryRow({title: _('SSH user (empty = $USER)')});
        settings.bind('network-ssh-user', userRow, 'text',
            Gio.SettingsBindFlags.DEFAULT);
        opts.add(userRow);
        const sshRow = new Adw.SwitchRow({title: _('Read ~/.ssh/config')});
        settings.bind('network-read-ssh-config', sshRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        opts.add(sshRow);
        const nmapRow = new Adw.SwitchRow({title: _('Use nmap if available')});
        settings.bind('network-use-nmap', nmapRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        opts.add(nmapRow);
        const refreshRow = new Adw.SpinRow({
            title: _('Auto-refresh (seconds, 0 = off)'),
            adjustment: new Gtk.Adjustment({lower: 0, upper: 86400,
                step_increment: 60}),
        });
        settings.bind('network-auto-refresh-sec', refreshRow, 'value',
            Gio.SettingsBindFlags.DEFAULT);
        opts.add(refreshRow);
        const openScanRow = new Adw.SpinRow({
            title: _('Scan on menu open after (seconds, 0 = every open)'),
            subtitle: _('Within this time the menu shows the last results; '
                + 'Refresh scan scans at once.'),
            adjustment: new Gtk.Adjustment({lower: 0, upper: 86400,
                step_increment: 600}),
        });
        settings.bind('network-open-scan-age-sec', openScanRow, 'value',
            Gio.SettingsBindFlags.DEFAULT);
        opts.add(openScanRow);
        page.add(opts);

        const cidrsGroup = new Adw.PreferencesGroup({
            title: _('CIDR ranges'),
            description: _('Empty list = auto-detect from the default route.'),
        });
        page.add(cidrsGroup);
        const addRow = new Adw.EntryRow({title: _('Add a range (a.b.c.d/n)'),
            show_apply_button: true});
        addRow.connect('apply', () => {
            const cidr = addRow.get_text().trim();
            // An invalid range stays in the field, to be corrected.
            if (!isValidCidrV4(cidr)) return;
            const list = settings.get_strv('network-cidrs');
            if (!list.includes(cidr))
                settings.set_strv('network-cidrs', [...list, cidr]);
            addRow.set_text('');
        });
        cidrsGroup.add(addRow);
        let rows = [];
        const build = () => {
            for (const r of rows) cidrsGroup.remove(r);
            rows = settings.get_strv('network-cidrs').map(cidr => {
                const row = new Adw.ActionRow({title: cidr,
                    use_markup: false});
                const del = new Gtk.Button({icon_name: 'user-trash-symbolic',
                    valign: Gtk.Align.CENTER, tooltip_text: _('Delete'),
                    css_classes: ['flat']});
                del.connect('clicked', () => settings.set_strv(
                    'network-cidrs', settings.get_strv('network-cidrs')
                        .filter(c => c !== cidr)));
                row.add_suffix(del);
                cidrsGroup.add(row);
                return row;
            });
        };
        settings.connect('changed::network-cidrs', build);
        build();
        return page;
    }

    _buildErpLibrePage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('ERPLibre'), icon_name: 'network-server-symbolic',
        });
        const detect = new Adw.PreferencesGroup({title: _('Local detection')});
        const autoRow = new Adw.SwitchRow({
            title: _('Auto-detect local instances'),
        });
        settings.bind('erplibre-auto-detect', autoRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        detect.add(autoRow);
        const patternRow = new Adw.EntryRow({title: _('Local search pattern')});
        settings.bind('erplibre-local-pattern', patternRow, 'text',
            Gio.SettingsBindFlags.DEFAULT);
        detect.add(patternRow);
        page.add(detect);

        const remotes = new Adw.PreferencesGroup({
            title: _('Remote instances'),
            description: _('Edit via the Add instance dialog from the panel button.'),
        });
        page.add(remotes);
        this._catalogueRows(settings, remotes, 'instances',
            e => [e.name || e.url || '?', e.url || ''],
            e => e.type !== 'local');
        return page;
    }

    _buildFilmPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Media'), icon_name: 'video-x-generic-symbolic',
        });
        const group = new Adw.PreferencesGroup({
            title: _('Media catalogue'),
            description: _('Edit via the Add media dialog from the panel '
                + 'button.'),
        });
        page.add(group);
        this._catalogueRows(settings, group, 'media',
            e => [e.name || e.url || '?', e.url || '']);

        const importGroup = new Adw.PreferencesGroup({
            title: _('Import from Firefox'),
            description: _('Scan every running Firefox profile\'s open '
                + 'tabs and add YouTube URLs as new film entries '
                + '(requires python3-lz4).'),
        });
        const importRow = new Adw.ActionRow({
            title: _('Import YouTube tabs'),
            subtitle: _('Click to scan now'),
        });
        const importBtn = new Gtk.Button({
            label: _('Import'),
            valign: Gtk.Align.CENTER,
            css_classes: ['suggested-action'],
        });
        importBtn.connect('clicked',
            () => this._runFirefoxImport(settings, importBtn));
        importRow.add_suffix(importBtn);
        importGroup.add(importRow);
        page.add(importGroup);
        return page;
    }

    _runFirefoxImport(settings, button) {
        const ext = this.dir?.get_path?.()
            || this.metadata?.path
            || this.path
            || '.';
        const helper = `${ext}/scripts/firefox_youtube_tabs.py`;
        button.set_sensitive(false);
        button.set_label(_('Scanning…'));
        try {
            const proc = Gio.Subprocess.new(
                ['python3', helper],
                Gio.SubprocessFlags.STDOUT_PIPE
                    | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                let stdout = '', stderr = '', ok = true;
                try {
                    [, stdout, stderr] = p.communicate_utf8_finish(res);
                    ok = p.get_successful();
                } catch (e) {
                    ok = false;
                    stderr = e.message || String(e);
                }
                this._applyFirefoxImport(settings, button,
                    ok, stdout, stderr);
            });
        } catch (e) {
            button.set_sensitive(true);
            button.set_label(_('Import'));
            this._showImportToast(button,
                _('Spawn failed: {err}').replace('{err}', e.message || e));
        }
    }

    _applyFirefoxImport(settings, button, ok, stdout, stderr) {
        button.set_sensitive(true);
        button.set_label(_('Import'));
        if (!ok) {
            this._showImportToast(button,
                _('Helper failed: {err}')
                    .replace('{err}', (stderr || '').slice(0, 200)));
            return;
        }
        let entries;
        try {
            entries = JSON.parse(stdout || '[]');
        } catch (_e) {
            this._showImportToast(button,
                _('Helper output not JSON — see prefs Log'));
            return;
        }
        if (!Array.isArray(entries) || !entries.length) {
            this._showImportToast(button,
                stderr.includes('python3-lz4 not installed')
                    ? _('Install python3-lz4: sudo apt install python3-lz4')
                    : _('No YouTube tabs found in Firefox session.'));
            return;
        }
        const films = parseList(settings.get_string('media'));
        // Dedupe on the canonical URL form so the same YouTube video
        // imported twice — once as youtu.be/X, once as
        // www.youtube.com/watch?v=X&t=42s — only lands once.
        const existing = new Set(
            films.map(f => normaliseMediaUrl(f.url || '')));
        let added = 0;
        for (const e of entries) {
            const url = String(e.url || '').trim();
            if (!url) continue;
            const key = normaliseMediaUrl(url);
            if (existing.has(key)) continue;
            const name = String(e.title || url).slice(0, 80);
            films.push(defaultFilmEntry({name, url}));
            existing.add(key);
            added += 1;
        }
        if (added > 0) {
            settings.set_string('media', serializeList(films));
        }
        const skipped = entries.length - added;
        let toast = _('Imported {n} films').replace('{n}', added);
        if (skipped > 0) {
            toast += ' '
                + _('({n} duplicates skipped)').replace('{n}', skipped);
        }
        this._showImportToast(button, toast);
    }

    _showImportToast(button, message) {
        // Walk up to find the Adw.ToastOverlay or the prefs window
        // (which has add_toast on its child PreferencesWindow).
        let widget = button;
        while (widget) {
            if (typeof widget.add_toast === 'function') {
                widget.add_toast(new Adw.Toast({title: message,
                    timeout: 5}));
                return;
            }
            widget = widget.get_parent ? widget.get_parent() : null;
        }
        // Fallback: log to stderr; user can also see in Activity Log.
        console.log(`[ERPLibreHome:prefs] ${message}`);
    }

    _buildLogPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Log'),
            icon_name: 'document-properties-symbolic',
        });
        // Adw.PreferencesPage clamps its content to ~600 px so the
        // typical settings UI stays readable on wide monitors. The
        // log viewer, however, benefits from every available pixel
        // (long timestamps + messages otherwise wrap into a tall
        // unreadable column). Walk the realised tree and bump the
        // first Adw.Clamp we find to a near-infinite max so the
        // viewer expands to the full window width.
        page.connect('realize', () => this._widenAdwClamp(page));

        const group = new Adw.PreferencesGroup({
            title: _('Recent activity'),
            description: _('Last 200 entries from '
                + '$XDG_STATE_HOME/erplibre-home/log.jsonl'),
        });

        const buf = new Gtk.TextBuffer();
        const view = new Gtk.TextView({
            buffer: buf,
            editable: false,
            monospace: true,
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
            top_margin: 6, bottom_margin: 6,
            left_margin: 6, right_margin: 6,
            hexpand: true,
        });
        const scroll = new Gtk.ScrolledWindow({
            hexpand: true, vexpand: true,
            min_content_height: 320,
            child: view,
        });

        const refreshLog = async () => {
            try {
                const entries = await readLogTail(200);
                if (!entries.length) {
                    buf.set_text(_('(empty)'), -1);
                    return;
                }
                const text = entries.map(e => {
                    const t = new Date(e.ts || 0).toLocaleString();
                    return `${t}  ${(e.level || '').padEnd(5)}  ${e.source}: `
                        + `${e.message}`;
                }).join('\n');
                buf.set_text(text, -1);
                const end = buf.get_end_iter();
                view.scroll_to_iter(end, 0, false, 0, 0);
            } catch (e) {
                buf.set_text(_('Failed to read log: {err}')
                    .replace('{err}', e.message || e), -1);
            }
        };

        const row = new Adw.ActionRow({title: _('Activity log')});
        const refreshBtn = new Gtk.Button({
            label: _('Refresh'),
            valign: Gtk.Align.CENTER,
        });
        refreshBtn.connect('clicked', () => refreshLog());
        const clearBtn = new Gtk.Button({
            label: _('Clear'),
            valign: Gtk.Align.CENTER,
            css_classes: ['destructive-action'],
        });
        clearBtn.connect('clicked', async () => {
            await clearLog();
            await refreshLog();
        });
        row.add_suffix(refreshBtn);
        row.add_suffix(clearBtn);
        group.add(row);

        const viewerGroup = new Adw.PreferencesGroup();
        viewerGroup.add(scroll);

        page.add(group);
        page.add(viewerGroup);

        // Initial fill on first display.
        refreshLog();
        return page;
    }

    _buildPencilPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Pencil'),
            icon_name: 'document-edit-symbolic',
        });
        const cmdGroup = new Adw.PreferencesGroup({
            title: _('Default command'),
        });
        const cmdRow = new Adw.EntryRow({
            title: _('Default claude command'),
        });
        settings.bind('terminal-claude-cmd', cmdRow, 'text',
            Gio.SettingsBindFlags.DEFAULT);
        cmdGroup.add(cmdRow);
        page.add(cmdGroup);

        const pathsGroup = new Adw.PreferencesGroup({
            title: _('Paths'),
            description: _('Add folders… adds several at once, labelled '
                + 'by their names; Add path… in the Pencil menu adds one '
                + 'with a label of your choice.'),
        });
        const addFolders = new Gtk.Button({label: _('Add folders…'),
            valign: Gtk.Align.CENTER});
        addFolders.connect('clicked', () => this._addFolders(page, settings));
        pathsGroup.set_header_suffix(addFolders);
        page.add(pathsGroup);
        this._catalogueRows(settings, pathsGroup, 'paths',
            e => [e.label || e.path || '?', e.path || '']);
        return page;
    }

    /**
     * Opens a folder chooser that accepts several folders; each one the
     * `paths` setting does not hold yet becomes an entry labelled by its
     * folder name (addFolderEntries). A dismissed chooser, or one that
     * fails, changes nothing.
     */
    _addFolders(page, settings) {
        const dialog = new Gtk.FileDialog({title: _('Choose folders'),
            modal: true});
        dialog.select_multiple_folders(page.get_root() ?? null, null,
            (dlg, res) => {
                let files;
                try {
                    files = dlg.select_multiple_folders_finish(res);
                } catch (_e) {
                    return;
                }
                const folders = [];
                for (let i = 0; i < (files?.get_n_items() ?? 0); i++) {
                    const path = files.get_item(i)?.get_path();
                    if (path) folders.push(path);
                }
                const list = parseList(settings.get_string('paths'));
                const next = addFolderEntries(list, folders);
                if (next.length !== list.length)
                    settings.set_string('paths', serializeList(next));
            });
    }
}
