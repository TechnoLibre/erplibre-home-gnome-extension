import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {_} from '../lib/i18n.js';
import {verticalBoxProps} from '../lib/shell-compat.js';

// See indicators/controller.js for the rationale of the random suffix.
const _GTYPE_SUFFIX = Math.floor(Math.random() * 1e9).toString(36);

/**
 * A read-only modal: `title`, then one line per [label, value] of `rows`
 * (kept in `_rows`), then `text` when given, in a monospace block that
 * keeps its line breaks. One Close button.
 */
export const DetailsDialog = GObject.registerClass(
{GTypeName: `SDT_DetailsDialog_${_GTYPE_SUFFIX}`},
class DetailsDialog extends ModalDialog {
    _init({title, rows = [], text = ''} = {}) {
        super._init({styleClass: 'erplibre-home-dialog'});
        this._rows = rows.map(([k, v]) => [String(k), String(v)]);
        this._text = text;

        const box = new St.BoxLayout({...verticalBoxProps(St, Clutter),
            style: 'spacing: 6px; min-width: 360px;'});
        this.contentLayout.add_child(box);
        box.add_child(new St.Label({text: title,
            style: 'font-weight: bold;'}));
        for (const [k, v] of this._rows) {
            const line = new St.BoxLayout({style: 'spacing: 8px;'});
            line.add_child(new St.Label({text: `${k}:`,
                style: 'opacity: 0.7;'}));
            line.add_child(new St.Label({text: v}));
            box.add_child(line);
        }
        if (text) {
            const view = new St.ScrollView({style: 'max-height: 480px;'});
            const label = new St.Label({text,
                style: 'font-family: monospace; font-size: 0.85em;'});
            // The child API of St.ScrollView differs across Shell versions.
            if (typeof view.set_child === 'function') view.set_child(label);
            else if (typeof view.add_child === 'function') view.add_child(label);
            else view.add_actor(label);
            box.add_child(view);
        }

        this.setButtons([
            {label: _('Close'), action: () => this.close(),
                key: Clutter.KEY_Escape, default: true},
        ]);
    }
});
