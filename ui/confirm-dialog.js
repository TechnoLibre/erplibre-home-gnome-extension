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
 * A yes/no question before a destructive action: `title` in bold, `body`
 * below it, then Cancel (the default, also on Escape) and `confirmLabel`.
 * `onConfirm` runs only on `confirmLabel`, after the dialog closes.
 */
export const ConfirmDialog = GObject.registerClass(
{GTypeName: `SDT_ConfirmDialog_${_GTYPE_SUFFIX}`},
class ConfirmDialog extends ModalDialog {
    _init({title = '', body = '', confirmLabel = _('Close'),
        onConfirm} = {}) {
        super._init({styleClass: 'erplibre-home-dialog'});
        trackDialog(this);
        this._onConfirm = onConfirm;

        const box = new St.BoxLayout({...verticalBoxProps(St, Clutter),
            style: 'spacing: 8px; min-width: 360px; max-width: 560px;'});
        this.contentLayout.add_child(box);
        box.add_child(new St.Label({text: title,
            style: 'font-weight: bold;'}));
        if (body) {
            const label = new St.Label({text: body});
            label.clutter_text.line_wrap = true;
            box.add_child(label);
        }

        this.setButtons([
            {label: _('Cancel'), action: () => this.close(),
             key: Clutter.KEY_Escape, default: true},
            {label: confirmLabel, action: () => this.confirm()},
        ]);
    }

    /** What the confirm button does: close, then run onConfirm. */
    confirm() {
        this.close();
        try { this._onConfirm?.(); } catch (_e) {}
    }
});
