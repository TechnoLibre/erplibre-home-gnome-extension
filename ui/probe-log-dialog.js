import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {_} from '../lib/i18n.js';
import {trackDialog} from './open-dialogs.js';
import {verticalBoxProps} from '../lib/shell-compat.js';
import {entryHeadline, payloadText} from '../lib/probe-log.js';

// See indicators/controller.js for the rationale of the random suffix.
const _GTYPE_SUFFIX = Math.floor(Math.random() * 1e9).toString(36);

// Text colour of a state or a severity; `ok` and `info` keep the theme's.
const COLORS = {broken: '#e01b24', degraded: '#ff7800', unknown: '#9a9996'};

/**
 * The translated word of each wire value of a state or a severity
 * (lib/probe-log.js STATES and SEVERITIES). The wire values stay
 * untranslated in the payload; only the dialog and the copied text
 * show these words.
 */
function stateWords() {
    return {
        ok: _('ok'), degraded: _('degraded'), broken: _('broken'),
        unknown: _('unknown'), info: _('info'),
    };
}

function colored(severity) {
    const color = COLORS[severity];
    return color ? ` color: ${color};` : '';
}

/**
 * A label of plain text: `clutter_text` never parses markup, so a
 * payload's `<b>` shows as typed. `wrap` lets long text break across
 * lines instead of widening the dialog.
 */
function plainLabel(text, style, wrap = true) {
    const label = new St.Label({text, style});
    try {
        label.clutter_text.use_markup = false;
        if (wrap) {
            label.clutter_text.line_wrap = true;
            label.clutter_text.ellipsize = 0;
        }
    } catch (_e) {}
    return label;
}

/**
 * The log of one probe (ShowProbeLog) or the alert history of every
 * probe (ShowAlertHistory). `value` is a parsed payload of
 * lib/probe-log.js `parsePayload`: the title in bold, the state and the
 * summary of a probe, then the entries newest first, each a headline and
 * its detail in monospace, in a scrolled list. Copy puts payloadText()
 * on the clipboard; Close (the default, also on Escape) closes.
 */
export const ProbeLogDialog = GObject.registerClass(
{GTypeName: `SDT_ProbeLogDialog_${_GTYPE_SUFFIX}`},
class ProbeLogDialog extends ModalDialog {
    _init({value} = {}) {
        super._init({styleClass: 'erplibre-home-dialog'});
        trackDialog(this);
        this._value = value;
        this._words = stateWords();

        const box = new St.BoxLayout({...verticalBoxProps(St, Clutter),
            style: 'spacing: 8px; min-width: 520px; max-width: 760px;'});
        this.contentLayout.add_child(box);

        box.add_child(plainLabel(value.title || _('Alert history'),
            'font-weight: bold;'));
        if (value.state) {
            box.add_child(plainLabel(
                _('State: {state}').replace('{state}',
                    this._words[value.state] ?? value.state),
                `font-weight: bold;${colored(value.state)}`));
        }
        if (value.summary)
            box.add_child(plainLabel(value.summary, ''));

        const scroll = new St.ScrollView({
            x_expand: true, y_expand: true,
            style: 'min-height: 240px; max-height: 480px;'
                + ' background: rgba(0,0,0,0.10); border-radius: 6px;',
        });
        const list = new St.BoxLayout({...verticalBoxProps(St, Clutter),
            x_expand: true, style: 'padding: 6px; spacing: 6px;'});
        // GNOME 46+: ScrollView.set_child; GNOME 45: add_actor.
        if (typeof scroll.set_child === 'function')
            scroll.set_child(list);
        else if (typeof scroll.add_child === 'function')
            scroll.add_child(list);
        else
            scroll.add_actor(list);
        box.add_child(scroll);

        if (value.entries.length === 0)
            list.add_child(plainLabel(_('No entries.'), 'opacity: 0.7;'));
        for (const entry of value.entries) {
            list.add_child(plainLabel(entryHeadline(entry, this._words),
                `font-weight: bold;${colored(entry.severity)}`));
            if (entry.detail) {
                list.add_child(plainLabel(entry.detail,
                    'font-family: monospace; font-size: 0.9em;'
                    + ' padding-left: 16px;'));
            }
        }
        if (value.dropped > 0) {
            box.add_child(plainLabel(_('{n} entries not shown.')
                .replace('{n}', String(value.dropped)), 'opacity: 0.7;'));
        }

        this.setButtons([
            {label: _('Copy'), action: () => this.copy()},
            {label: _('Close'), action: () => this.close(),
             key: Clutter.KEY_Escape, default: true},
        ]);
    }

    /** The log as plain text, as Copy puts it on the clipboard. */
    text() {
        return payloadText(this._value, {
            state: _('State: {state}'),
            noEntries: _('No entries.'),
            dropped: _('{n} entries not shown.'),
            words: this._words,
        });
    }

    /** What Copy does: the log on the clipboard; the dialog stays open. */
    copy() {
        St.Clipboard.get_default().set_text(
            St.ClipboardType.CLIPBOARD, this.text());
    }
});
