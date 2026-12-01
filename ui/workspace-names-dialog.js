import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {_} from '../lib/i18n.js';
import {trackDialog} from './open-dialogs.js';
import {verticalBoxProps} from '../lib/shell-compat.js';

// See indicators/controller.js for the rationale of the random suffix.
const _GTYPE_SUFFIX = Math.floor(Math.random() * 1e9).toString(36);

/**
 * One entry per workspace, to rename several of them without switching.
 * `rows` is [{label, value, hint}]: `label` titles the entry, `value`
 * fills it, `hint` shows while it is empty. Save calls `onConfirm` with
 * the texts trimmed, in the order of `rows`; Cancel calls nothing.
 */
export const WorkspaceNamesDialog = GObject.registerClass(
{GTypeName: `SDT_WorkspaceNamesDialog_${_GTYPE_SUFFIX}`},
class WorkspaceNamesDialog extends ModalDialog {
    _init({title = _('Rename workspaces'), rows = [], onConfirm} = {}) {
        super._init({styleClass: 'erplibre-home-dialog'});
        trackDialog(this);
        this._onConfirm = onConfirm;

        const box = new St.BoxLayout({...verticalBoxProps(St, Clutter),
            style: 'spacing: 8px; min-width: 360px;'});
        this.contentLayout.add_child(box);

        box.add_child(new St.Label({text: title,
            style: 'font-weight: bold;'}));

        this._entries = rows.map(({label, value = '', hint = ''}) => {
            box.add_child(new St.Label({text: label}));
            const entry = new St.Entry({
                hint_text: hint,
                text: value,
                x_expand: true,
            });
            box.add_child(entry);
            return entry;
        });

        this.setButtons([
            {label: _('Cancel'), action: () => this.close(),
             key: Clutter.KEY_Escape},
            {label: _('Save'), action: () => this._save(),
             default: true},
        ]);

        this.connect('opened', () => this._entries[0]?.grab_key_focus());
    }

    _save() {
        const texts = this._entries.map(e => e.get_text().trim());
        try { this._onConfirm?.(texts); } catch (_e) {}
        this.close();
    }
});
