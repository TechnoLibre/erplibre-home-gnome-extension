// The « Workspace layout » group of prefs.js on recording Adw and Gtk
// widgets this file installs, and the translations of its strings.
import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fake, makeSettings} from './gjs-fake.js';

// ------------------------------------------- recording Adw and Gtk widgets

// A widget keeps its constructor props, its children, its signal
// handlers and the state the group changes; a spin row its value, a
// switch row its state.
function widgetClass(kind) {
    return class {
        constructor(props = {}) {
            this.kind = kind;
            this.props = {...props};
            this.children = [];
            this.handlers = [];
            this.strings = [];
            this.visible = true;
            this.selected = 0;
            this.value = props.adjustment?.props?.lower ?? 0;
            this.active = !!props.active;
        }
        add(c) { this.children.push(c); }
        add_suffix(c) { this.children.push(c); }
        append(s) { this.strings.push(s); }
        connect(signal, cb) {
            this.handlers.push({signal, cb});
            return this.handlers.length;
        }
        disconnect(id) { this.handlers[id - 1] = {signal: null, cb: null}; }
        emit(signal, ...args) {
            for (const h of [...this.handlers])
                if (h.signal === signal) h.cb(this, ...args);
        }
        set_visible(v) { this.visible = v; }
        set_title(t) { this.props.title = t; }
        set_subtitle(t) { this.props.subtitle = t; }
        set_label(t) { this.props.label = t; }
        get_selected() { return this.selected; }
        set_selected(i) {
            this.selected = i;
            this.emit('notify::selected');
        }
        get_active() { return this.active; }
        set_active(v) {
            if (this.active === v) return;
            this.active = v;
            this.emit('notify::active');
        }
        get_value() { return this.value; }
        set_value(v) {
            if (this.value === v) return;
            this.value = v;
            this.emit('notify::value');
        }
    };
}

function widgetModule(prefix) {
    return new Proxy({}, {
        get: (t, k) => (typeof k === 'string'
            ? (t[k] ??= widgetClass(`${prefix}.${k}`)) : undefined),
    });
}

globalThis.__gjsFake.gi.Adw = widgetModule('Adw');
globalThis.__gjsFake.gi.Gtk = widgetModule('Gtk');

const {default: Prefs} = await import('../../prefs.js');
const {setGettext} = await import('../../lib/i18n.js');

let settings;

beforeEach(() => {
    fake.reset();
    settings = makeSettings({'workspace-layout': 'grid'});
    fake.settings = settings;
    setGettext(null);
});

function group() {
    return new Prefs({uuid: 'erplibre-home@technolibre.ca'})
        ._buildWorkspaceLayoutGroup(settings);
}

function find(g, kind, title) {
    const found = g.children.filter(w => w.kind === kind
        && (title === undefined || w.props.title === title));
    assert.equal(found.length, 1, `${kind} "${title}": ${found.length}`);
    return found[0];
}

function spin(g) {
    return find(g, 'Adw.SpinRow');
}

test('the grid fixes its rows by default, in a single spin row', () => {
    const g = group();
    const fix = find(g, 'Adw.ComboRow', 'Fix');
    assert.deepEqual(fix.props.model.strings,
        ['Number of rows', 'Number of columns']);
    assert.equal(fix.get_selected(), 0);
    const row = spin(g);
    assert.equal(row.props.title, 'Rows');
    assert.equal(row.props.subtitle,
        'The columns follow from the number of workspaces.');
    assert.equal(row.get_value(), 2);
    assert.ok(fix.visible && row.visible);
});

test('the spin row writes the key of the fixed side only', () => {
    const g = group();
    const row = spin(g);
    row.set_value(3);
    assert.equal(settings.get_int('workspace-grid-rows'), 3);
    assert.equal(settings.get_int('workspace-grid-columns'), 2);
    find(g, 'Adw.ComboRow', 'Fix').set_selected(1);
    assert.equal(settings.get_string('workspace-grid-fixed'), 'columns');
    assert.equal(row.props.title, 'Columns');
    assert.equal(row.props.subtitle,
        'The rows follow from the number of workspaces.');
    // The row shows the columns key, which the switch left as it was.
    assert.equal(row.get_value(), 2);
    assert.equal(settings.get_int('workspace-grid-rows'), 3);
    row.set_value(4);
    assert.equal(settings.get_int('workspace-grid-columns'), 4);
    assert.equal(settings.get_int('workspace-grid-rows'), 3);
    // A key written elsewhere moves the combo and the row.
    settings.set_string('workspace-grid-fixed', 'rows');
    assert.equal(find(g, 'Adw.ComboRow', 'Fix').get_selected(), 0);
    assert.equal(row.get_value(), 3);
    settings.set_int('workspace-grid-rows', 5);
    assert.equal(row.get_value(), 5);
});

test('the dynamic note and the fixed count follow the fixed side', () => {
    const g = group();
    const note = find(g, 'Adw.ActionRow', 'Dynamic workspaces are on');
    assert.match(note.props.subtitle, /one empty column stays on their right/);
    // 4 workspaces (GNOME's default count) in 2 rows: 2 x 2.
    const button = note.children[0];
    assert.equal(button.props.label, 'Use 2 × 2 fixed workspaces');
    settings.set_int('workspace-grid-rows', 3);
    assert.equal(button.props.label, 'Use 3 × 2 fixed workspaces');
    settings.set_string('workspace-grid-fixed', 'columns');
    assert.match(note.props.subtitle, /one empty row stays below them/);
    assert.equal(button.props.label, 'Use 2 × 2 fixed workspaces');

    fake.schemas['org.gnome.mutter'].set_boolean('dynamic-workspaces', false);
    fake.schemas['org.gnome.desktop.wm.preferences']
        .set_int('num-workspaces', 6);
    const fixed = find(g, 'Adw.ActionRow', 'Fixed workspaces');
    assert.ok(fixed.visible && !note.visible);
    assert.equal(fixed.props.subtitle, '6 workspaces: 3 rows of 2.');
    settings.set_string('workspace-grid-fixed', 'rows');
    assert.equal(fixed.props.subtitle, '6 workspaces: 2 columns of 3.');
});

test('outside the grid the fixed side and its size are hidden', () => {
    settings.set_string('workspace-layout', 'vertical');
    const g = group();
    assert.ok(!find(g, 'Adw.ComboRow', 'Fix').visible);
    assert.ok(!spin(g).visible);
    settings.set_string('workspace-layout', 'grid');
    assert.ok(find(g, 'Adw.ComboRow', 'Fix').visible);
});

test('the row and column switches keep their titles, grid only', () => {
    const g = group();
    const line = find(g, 'Adw.SwitchRow', 'Show the row number');
    const column = find(g, 'Adw.SwitchRow', 'Show the column number');
    assert.match(line.props.subtitle, /« R2 · Workspace 5 »/);
    assert.match(column.props.subtitle, /« C2 · Workspace 5 »/);
    for (const row of [line, column]) {
        assert.ok(row.visible);
        assert.equal(row.get_active(), false);
    }
    // The fixed side changes neither switch.
    settings.set_string('workspace-grid-fixed', 'columns');
    assert.equal(line.props.title, 'Show the row number');
    assert.equal(column.props.title, 'Show the column number');
    settings.set_string('workspace-layout', 'horizontal');
    assert.ok(!line.visible && !column.visible);
    settings.set_string('workspace-layout', 'grid');
    assert.ok(line.visible && column.visible);
    // After the spin row, the row switch first.
    assert.equal(g.children.indexOf(line), 3);
    assert.equal(g.children.indexOf(column), 4);
});

test('each prefix switch writes its own key and follows it', () => {
    const g = group();
    for (const [title, key] of [
        ['Show the row number', 'workspace-grid-show-line'],
        ['Show the column number', 'workspace-grid-show-column']]) {
        const row = find(g, 'Adw.SwitchRow', title);
        row.set_active(true);
        assert.equal(settings.get_boolean(key), true, key);
        settings.set_boolean(key, false);
        assert.equal(row.get_active(), false, key);
    }
    find(g, 'Adw.SwitchRow', 'Show the column number').set_active(true);
    assert.equal(settings.get_boolean('workspace-grid-show-line'), false);
});

const KEEP_TITLE = 'Keep the workspace layout while the screen is locked';

test('the lock switch writes keep-active-when-locked, on by default', () => {
    const g = group();
    const row = find(g, 'Adw.SwitchRow', KEEP_TITLE);
    assert.equal(row.get_active(), true);
    assert.match(row.props.subtitle, /^On: .* Off: /);
    assert.match(row.props.subtitle, /nothing of the extension shows on the lock screen/);
    assert.match(row.props.subtitle, /remove an empty workspace in the middle/);
    row.set_active(false);
    assert.equal(settings.get_boolean('keep-active-when-locked'), false);
    settings.set_boolean('keep-active-when-locked', true);
    assert.equal(row.get_active(), true);
    // After the prefix switches, before the dynamic note.
    const line = find(g, 'Adw.SwitchRow', 'Show the column number');
    assert.equal(g.children.indexOf(row), g.children.indexOf(line) + 1);
});

test('the lock switch shows for the vertical layout and the grid only',
    () => {
        const g = group();
        const row = find(g, 'Adw.SwitchRow', KEEP_TITLE);
        assert.ok(row.visible);
        settings.set_string('workspace-layout', 'vertical');
        assert.ok(row.visible);
        settings.set_string('workspace-layout', 'horizontal');
        assert.ok(!row.visible);
    });

test('the dynamic note says which rule runs while locked, after the key',
    () => {
        const g = group();
        const note = find(g, 'Adw.ActionRow', 'Dynamic workspaces are on');
        assert.match(note.props.subtitle,
            /inserts none\. While the screen is locked, the extension keeps this rule\. A fixed number/);
        settings.set_boolean('keep-active-when-locked', false);
        assert.match(note.props.subtitle,
            /inserts none\. While the screen is locked, GNOME's own rule applies\. A fixed number/);
        settings.set_string('workspace-grid-fixed', 'columns');
        assert.match(note.props.subtitle,
            /While the screen is locked, GNOME's own rule applies\./);
        assert.ok(!note.props.subtitle.includes('{lock}'));
    });

test('the group lets go of the settings when it is destroyed', () => {
    const before = settings.handlers.length;
    const g = group();
    assert.ok(settings.handlers.length > before);
    g.emit('destroy');
    assert.equal(settings.handlers.length, before);
});

// ------------------------------------------------------------ catalogs

function catalog(rel) {
    const text = fs.readFileSync(new URL(`../../${rel}`, import.meta.url),
        'utf8');
    const out = new Map();
    const str = s => [...s.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
        .map(m => JSON.parse(`"${m[1]}"`)).join('');
    const re = /^msgid ((?:"(?:[^"\\]|\\.)*"\s*\n?)+)msgstr ((?:"(?:[^"\\]|\\.)*"\s*\n?)+)/gm;
    for (const m of text.matchAll(re)) out.set(str(m[1]), str(m[2]));
    return out;
}

/** The `_('…')` strings of `src`, adjacent literals joined by `+`. */
function msgids(src) {
    const re = /\b_\(\s*((?:'(?:[^'\\]|\\.)*'\s*\+?\s*)+)\)/g;
    return [...src.matchAll(re)].map(m => [...m[1].matchAll(
        /'((?:[^'\\]|\\.)*)'/g)].map(x => x[1].replace(/\\'/g, '\''))
        .join(''));
}

test('every string of the layout group has its French translation', () => {
    const prefs = fs.readFileSync(new URL('../../prefs.js', import.meta.url),
        'utf8');
    const start = prefs.indexOf('    _buildWorkspaceLayoutGroup(');
    assert.ok(start > 0);
    const end = prefs.indexOf('\n    _build', start + 10);
    const ids = new Set(msgids(prefs.slice(start, end)));
    assert.ok(ids.size > 20, `${ids.size} strings`);
    const fr = catalog('po/fr.po');
    const en = catalog('po/en.po');
    const pot = catalog('po/erplibre-home.pot');
    for (const id of ids) {
        assert.ok(fr.get(id) && fr.get(id) !== id, `fr: ${id}`);
        assert.equal(en.get(id), id, `en: ${id}`);
        assert.ok(pot.has(id), `pot: ${id}`);
    }
    assert.equal(fr.get('Fix'), 'Fixer');
    assert.equal(fr.get('Number of rows'), 'Nombre de lignes');
    assert.equal(fr.get('Rows'), 'Lignes');
    assert.equal(fr.get('Show the row number'),
        'Afficher le numéro de ligne');
    assert.equal(fr.get('Show the column number'),
        'Afficher le numéro de colonne');
    assert.equal(fr.get(KEEP_TITLE),
        'Garder la disposition pendant le verrouillage');
    // The note's placeholder survives the translation.
    for (const [id, text] of fr)
        if (id.includes('{lock}')) assert.ok(text.includes('{lock}'), id);
});

test('the row and column prefix of the top-bar label is translated', () => {
    const fr = catalog('po/fr.po');
    const en = catalog('po/en.po');
    const pot = catalog('po/erplibre-home.pot');
    const src = fs.readFileSync(new URL('../../lib/workspace-snapshot.js',
        import.meta.url), 'utf8');
    const ids = msgids(src);
    for (const id of ['R{row}C{column}', 'R{row}', 'C{column}']) {
        assert.ok(ids.includes(id), `label: ${id}`);
        assert.equal(en.get(id), id, `en: ${id}`);
        assert.ok(pot.has(id), `pot: ${id}`);
    }
    // A row is a « ligne » in French; a column stays C.
    assert.equal(fr.get('R{row}C{column}'), 'L{row}C{column}');
    assert.equal(fr.get('R{row}'), 'L{row}');
    assert.equal(fr.get('C{column}'), 'C{column}');
    for (const id of ['R{n} · {name}', 'C{n} · {name}'])
        assert.ok(!pot.has(id), `gone: ${id}`);
});
