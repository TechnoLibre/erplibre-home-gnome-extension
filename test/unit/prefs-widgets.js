/**
 * Recording Adw, Gtk and Gdk modules for the preferences, installed over
 * the loose ones of gjs-fake.js: import this module after gjs-fake.js and
 * before prefs.js.
 *
 * Every widget built lands in `made`, in order, and keeps its
 * constructor props, its children, its signal handlers (`emit(signal)`
 * runs them), its event controllers and the state the page changes. A
 * method the class does not define records its call in `calls` and
 * returns undefined, so the page builds whole.
 */
import {loose} from './gjs-fake.js';

export const made = [];

/** Forgets the widgets built so far. */
export function resetMade() {
    made.length = 0;
}

function widgetClass(kind) {
    return class {
        constructor(props = {}) {
            this.kind = kind;
            this.props = {...props};
            this.children = [];
            this.handlers = [];
            this.controllers = [];
            this.strings = [];
            this.calls = [];
            this.text = props.text ?? '';
            this.visible = props.visible ?? true;
            this.sensitive = props.sensitive ?? true;
            this.selected = props.selected ?? 0;
            this.active = props.active ?? false;
            this.model = props.model ?? null;
            const proxy = new Proxy(this, {
                get(t, k) {
                    if (k in t || typeof k !== 'string' || k === 'then')
                        return t[k];
                    return (...args) => { t.calls.push([k, ...args]); };
                },
            });
            made.push(proxy);
            return proxy;
        }
        add(c) { this.children.push(c); }
        add_row(c) { this.children.push(c); }
        add_suffix(c) { this.children.push(c); }
        add_prefix(c) { this.children.push(c); }
        set_child(c) { this.children = [c]; }
        set_header_suffix(c) { this.children.push(c); }
        append(x) {
            if (typeof x === 'string') this.strings.push(x);
            else this.children.push(x);
        }
        remove(c) { this.children = this.children.filter(x => x !== c); }
        get_first_child() { return this.children[0] ?? null; }
        add_controller(c) { this.controllers.push(c); }
        get_string(i) { return this.strings[i] ?? null; }
        get_n_items() { return this.strings.length; }
        connect(signal, cb) {
            this.handlers.push({signal, cb});
            return this.handlers.length;
        }
        disconnect(id) { this.handlers[id - 1] = {signal: null, cb: null}; }
        emit(signal, ...args) {
            let out;
            for (const h of [...this.handlers])
                if (h.signal === signal) out = h.cb(this, ...args);
            return out;
        }
        get_text() { return this.text; }
        set_text(t) { this.text = t; }
        set_visible(v) { this.visible = v; }
        set_sensitive(v) { this.sensitive = v; }
        set_title(t) { this.props.title = t; }
        set_subtitle(t) { this.props.subtitle = t; }
        set_label(t) { this.props.label = t; }
        set_description(t) { this.props.description = t; }
        get_selected() { return this.selected; }
        set_selected(i) {
            this.selected = i;
            this.emit('notify::selected');
        }
        set_model(m) { this.model = m; }
        get_active() { return this.active; }
        set_active(v) {
            if (this.active === v) return;
            this.active = v;
            this.emit('notify::active');
        }
    };
}

function widgetModule(prefix, extra = {}) {
    return new Proxy(extra, {
        get: (t, k) => (typeof k === 'string'
            ? (t[k] ??= widgetClass(`${prefix}.${k}`)) : undefined),
    });
}

globalThis.__gjsFake.gi.Adw = widgetModule('Adw', {
    ResponseAppearance: {DEFAULT: 0, SUGGESTED: 1, DESTRUCTIVE: 2},
});
globalThis.__gjsFake.gi.Gtk = widgetModule('Gtk', {
    SelectionMode: {NONE: 0},
    Align: {CENTER: 3},
    ResponseType: {ACCEPT: -3, CANCEL: -6},
    FileChooserAction: {OPEN: 0, SAVE: 1},
    WrapMode: {WORD_CHAR: 3},
});
globalThis.__gjsFake.gi.Gdk = loose();

/** The widgets under `w`, depth first, `w` included. */
export function tree(w) {
    return [w, ...w.children.flatMap(tree)];
}

/** The texts a widget shows: title, label, subtitle, description. */
export function texts(w) {
    return [w.props.title, w.props.label, w.props.subtitle,
        w.props.description].filter(x => typeof x === 'string');
}
