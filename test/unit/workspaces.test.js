// The workspaces indicator: the pure helpers of lib/workspaces.js, then
// indicators/workspaces.js on the fakes of gjs-fake.js.
import {test, beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {fake, makeSettings, schemaDefaults, settle, workspaceManager}
    from './gjs-fake.js';
import {MAX_TILE_LABEL, MAX_WORKSPACE_LABEL, MAX_WORKSPACES, NO_COLOR,
    WORKSPACE_PALETTE, autoColor, colorFor, isPaletteColor, labelStyle,
    nameEntrySync, nameFor, normalizeColor, prefsWorkspaceCount,
    storedColor,
    rgbaToHex, storedName, swatchStyle, systemSettings, tileStyle,
    truncateTo, withColor, withName}
    from '../../lib/workspaces.js';
import {SCHEMA_KEYS, exportSettingsAsObj} from '../../lib/settings.js';

// After gjs-fake.js: the indicator imports gi:// modules statically.
const {indicatorDescriptor} = await import('../../indicators/workspaces.js');
const PopupMenu = await import('resource:///org/gnome/shell/ui/popupMenu.js');

const WM = 'org.gnome.desktop.wm.preferences';

beforeEach(() => fake.reset());
afterEach(() => { delete globalThis.global; });

// ------------------------------------------------------------- helpers

test('nameFor: the stored name, trimmed, else Workspace N from 1', () => {
    assert.equal(nameFor(['  Mail ', 'Code'], 0), 'Mail');
    assert.equal(nameFor(['Mail', ''], 1), 'Workspace 2');
    assert.equal(nameFor(['Mail', '   '], 1), 'Workspace 2');
    assert.equal(nameFor(['Mail'], 3), 'Workspace 4');
    assert.equal(nameFor(null, 0), 'Workspace 1');
    assert.equal(nameFor([42], 0), 'Workspace 1');
});

test('storedName gives only what is stored', () => {
    assert.equal(storedName([' Mail '], 0), 'Mail');
    assert.equal(storedName(['Mail'], 2), '');
    assert.equal(storedName(undefined, 0), '');
});

test('withName pads with empty names, as Mutter writes the key', () => {
    // Index = workspace index: naming the third one keeps two unnamed
    // entries before it.
    assert.deepEqual(withName([], 2, 'Docs'), ['', '', 'Docs']);
    assert.deepEqual(withName(['Mail'], 1, ' Code '), ['Mail', 'Code']);
});

test('withName drops the trailing empty names, never the others', () => {
    assert.deepEqual(withName(['Mail', 'Code', 'Docs'], 2, ''),
        ['Mail', 'Code']);
    assert.deepEqual(withName(['Mail', '', 'Docs'], 2, '  '), ['Mail']);
    assert.deepEqual(withName(['', 'Code'], 1, ''), []);
    assert.deepEqual(withName(['', 'Code'], 0, ''), ['', 'Code']);
});

test('withName keeps the other entries and copies the list', () => {
    const names = ['Mail', 'Code', 'Docs', 'Chat'];
    assert.deepEqual(withName(names, 1, 'Build'),
        ['Mail', 'Build', 'Docs', 'Chat']);
    assert.deepEqual(names, ['Mail', 'Code', 'Docs', 'Chat']);
    assert.deepEqual(withName([null, 'Code'], 1, 'X'), ['', 'X']);
});

test('withName ignores an index out of range', () => {
    assert.deepEqual(withName(['Mail'], -1, 'X'), ['Mail']);
    assert.deepEqual(withName(['Mail'], MAX_WORKSPACES, 'X'), ['Mail']);
    assert.deepEqual(withName(['Mail'], 1.5, 'X'), ['Mail']);
});

test('a colour normalises to lowercase #rrggbb', () => {
    assert.equal(normalizeColor('#62A0EA'), '#62a0ea');
    assert.equal(normalizeColor(' #abc '), '#aabbcc');
});

test('anything that is not #rgb or #rrggbb gives the theme colour', () => {
    for (const bad of ['', 'red', '62a0ea', '#62a0eaff', '#12345',
        'rgb(1,2,3)', '#ggg', '#fff; font-size: 99px', null, 42])
        assert.equal(normalizeColor(bad), '', String(bad));
});

test('autoColor takes the palette in workspace order, then again', () => {
    const n = WORKSPACE_PALETTE.length;
    assert.equal(autoColor(0), WORKSPACE_PALETTE[0].color);
    assert.equal(autoColor(1), WORKSPACE_PALETTE[1].color);
    assert.equal(autoColor(n), WORKSPACE_PALETTE[0].color);
    assert.equal(autoColor(n + 2), WORKSPACE_PALETTE[2].color);
    assert.equal(autoColor(-1), WORKSPACE_PALETTE[0].color);
    assert.equal(autoColor(undefined), WORKSPACE_PALETTE[0].color);
});

test('storedColor: a colour, NO_COLOR, or \'\' for automatic', () => {
    assert.equal(storedColor(['', '#F66151'], 1), '#f66151');
    assert.equal(storedColor([' None '], 0), NO_COLOR);
    assert.equal(storedColor(['red'], 0), '');
    assert.equal(storedColor([], 3), '');
});

test('colorFor gives the colour drawn: own, automatic or the theme\'s',
    () => {
        assert.equal(colorFor(['', '#F66151'], 1), '#f66151');
        assert.equal(colorFor(['', 'red'], 1), autoColor(1));
        assert.equal(colorFor([], 5), autoColor(5));
        assert.equal(colorFor(null, 0), autoColor(0));
        assert.equal(colorFor([NO_COLOR], 0), '');
        assert.equal(colorFor(['NONE'], 0), '');
    });

test('withColor stores a colour, NO_COLOR, or automatic', () => {
    assert.deepEqual(withColor([], 1, '#ABC'), ['', '#aabbcc']);
    assert.deepEqual(withColor(['#62a0ea', '#aabbcc'], 1, 'nope'),
        ['#62a0ea']);
    assert.deepEqual(withColor(['#62a0ea'], 0, ''), []);
    assert.deepEqual(withColor([], 2, ' None '), ['', '', NO_COLOR]);
    assert.deepEqual(withColor([NO_COLOR], 0, ''), []);
    assert.deepEqual(withColor([NO_COLOR], 0, '#fff'), ['#ffffff']);
});

test('isPaletteColor: only a colour of the palette', () => {
    assert.ok(isPaletteColor(WORKSPACE_PALETTE[3].color.toUpperCase()));
    assert.ok(!isPaletteColor('#123456'));
    assert.ok(!isPaletteColor(''));
    assert.ok(!isPaletteColor(NO_COLOR));
});

test('the label style is bold, coloured only by a valid colour', () => {
    assert.equal(labelStyle(''), 'font-weight: bold;');
    assert.equal(labelStyle('#F66151'), 'font-weight: bold; color: #f66151;');
    assert.equal(labelStyle('red; font-size: 99px'), 'font-weight: bold;');
    assert.equal(swatchStyle('#ABC'), 'color: #aabbcc;');
    assert.equal(swatchStyle('x'), '');
});

test('truncateTo cuts to its length in code points, \'…\' last', () => {
    const M = MAX_WORKSPACE_LABEL;
    const shown = truncateTo('x'.repeat(M + 10), M);
    assert.equal([...shown].length, M);
    assert.ok(shown.endsWith('…'));
    const exact = 'é'.repeat(M);
    assert.equal(truncateTo(exact, M), exact);
    assert.equal([...truncateTo('é'.repeat(M) + '🖥', M)].length, M);
    assert.equal(truncateTo(null, M), '');
    // Below 1 counts as 1: a cut text keeps its '…'.
    assert.equal(truncateTo('Mail', 0), '…');
});

test('the palette holds distinct, valid colours', () => {
    assert.ok(WORKSPACE_PALETTE.length >= 6);
    const colors = WORKSPACE_PALETTE.map(p => p.color);
    assert.equal(new Set(colors).size, colors.length);
    for (const {name, color} of WORKSPACE_PALETTE) {
        assert.equal(normalizeColor(color), color, name);
        assert.ok(name, color);
    }
});

test('rgbaToHex turns a Gdk.RGBA into #rrggbb', () => {
    assert.equal(rgbaToHex({red: 1, green: 0, blue: 0.5, alpha: 0.2}),
        '#ff0080');
    assert.equal(rgbaToHex({red: 2, green: -1, blue: NaN}), '#ff0000');
    assert.equal(rgbaToHex(), '#000000');
});

test('prefsWorkspaceCount: the largest known count, at least 4', () => {
    assert.equal(prefsWorkspaceCount(4, [], []), 4);
    assert.equal(prefsWorkspaceCount(2, ['a'], []), 4);
    assert.equal(prefsWorkspaceCount(6, ['a'], []), 6);
    assert.equal(prefsWorkspaceCount(1, ['a', 'b', 'c', 'd', 'e'], []), 5);
    assert.equal(prefsWorkspaceCount(1, [], new Array(7).fill('')), 7);
    assert.equal(prefsWorkspaceCount(99, null, null), MAX_WORKSPACES);
    assert.equal(prefsWorkspaceCount(undefined, undefined, undefined), 4);
});

test('nameEntrySync: a pending edit survives a change of the key', () => {
    const e = nameEntrySync();
    assert.equal(e.sync('Mail', ''), 'Mail');
    assert.equal(e.sync('Mail', 'Mail'), null);
    // Text typed and not applied: a new stored name leaves it.
    assert.equal(e.sync('Other', 'Draft'), null);
    assert.equal(e.sync('', 'Draft'), null);
    // Typed back to the shown name: no edit pending any more.
    assert.equal(e.sync('Other', 'Mail'), 'Other');
    // Once applied, the stored name wins again.
    assert.equal(e.sync('Code', 'Draft2'), null);
    e.applied();
    assert.equal(e.sync('Draft2', 'Draft2'), null);
    assert.equal(e.sync('Code', 'Draft2'), 'Code');
});

test('systemSettings: looked up first, null without the schema', () => {
    assert.equal(systemSettings(undefined, 'org.example.none'), null);
    const made = [];
    const gio = {
        SettingsSchemaSource: {get_default: () => ({
            lookup: id => (id === 'org.example.ok' ? {id} : null)})},
        Settings: class {
            constructor(props) { made.push(props); }
        },
    };
    assert.equal(systemSettings(gio, 'org.example.none'), null);
    assert.equal(made.length, 0);
    assert.ok(systemSettings(gio, 'org.example.ok'));
    assert.deepEqual(made, [{settings_schema: {id: 'org.example.ok'}}]);
});

test('the schema keys of the workspaces indicator and their defaults', () => {
    const keys = schemaDefaults();
    assert.deepEqual(keys.get('enable-workspaces'), {type: 'b', value: true});
    assert.deepEqual(keys.get('workspace-colors'), {type: 'as', value: []});
});

test('the workspace colours stay out of the git sync', () => {
    assert.ok(!SCHEMA_KEYS.includes('workspace-colors'));
    const out = exportSettingsAsObj(makeSettings({
        'workspace-colors': ['#62a0ea']}));
    assert.ok(!('workspace-colors' in out.settings));
});

// ------------------------------------------------------------ indicator

function mount({count = 3, active = 0, names = [], settings = {}} = {}) {
    fake.settings = makeSettings(settings);
    fake.schemas[WM]?.set_strv('workspace-names', names);
    const wm = workspaceManager({count, active});
    globalThis.global = {workspace_manager: wm, get_current_time: () => 77};
    const extension = {getSettings: () => fake.settings};
    let prefsOpened = 0;
    const ind = indicatorDescriptor.ctor(
        {extension, openPrefs: () => prefsOpened++});
    const label = fake.widgets.find(w => w.type === 'Label').widget;
    return {ind, wm, label, prefsOpened: () => prefsOpened};
}

function item(ind, text) {
    const found = ind.menu.items.find(i => i.text === text);
    assert.ok(found, `menu item ${text}`);
    return found;
}

/** The workspace tiles of the menu, workspace 0 first. */
function tiles(ind) {
    return ind._tiles;
}

/** The texts the menu shows for the workspaces, in order. */
function wsTexts(ind) {
    return tiles(ind).map(t => t.label.get_text());
}

/** What the screen reader hears for each tile: the prefix, the whole name. */
function wsNames(ind) {
    return tiles(ind).map(t => t.button.accessible_name);
}

/** The [row, col] of each tile, in workspace order. */
function cells(ind) {
    return tiles(ind).map(t => [t.row, t.col]);
}

function colorItems(ind) {
    return item(ind, 'Workspace colour').menu.items;
}

test('the descriptor: id workspaces, enabled by default', () => {
    assert.equal(indicatorDescriptor.id, 'workspaces');
    assert.equal(indicatorDescriptor.displayName, 'Workspaces');
    assert.equal(indicatorDescriptor.defaultEnabled, true);
});

test('the label shows the active workspace, default name when unnamed',
    () => {
        const {label, wm} = mount({names: ['Mail', 'Code'], active: 1});
        assert.equal(label.get_text(), 'Code');
        wm.set_active(2);
        assert.equal(label.get_text(), 'Workspace 3');
        assert.equal(label.get_style(), labelStyle(autoColor(2)));
    });

test('the label follows the GNOME names and our colours live', () => {
    const {label} = mount({names: ['Mail']});
    fake.schemas[WM].set_strv('workspace-names', ['Inbox']);
    assert.equal(label.get_text(), 'Inbox');
    fake.settings.set_strv('workspace-colors', ['#57E389']);
    assert.equal(label.get_style(), labelStyle('#57e389'));
    fake.settings.set_strv('workspace-colors', ['not a colour']);
    assert.equal(label.get_style(), labelStyle(autoColor(0)));
    fake.settings.set_strv('workspace-colors', [NO_COLOR]);
    assert.equal(label.get_style(), labelStyle(''));
});

test('the menu draws every workspace as a tile, the active one filled',
    () => {
        const {ind, wm} = mount({names: ['Mail', '', 'Docs'], active: 1});
        assert.deepEqual(wsTexts(ind), ['Mail', 'Workspace 2', 'Docs']);
        const a = autoColor;
        assert.deepEqual(tiles(ind).map(t => t.button.get_style()),
            [tileStyle(a(0), false), tileStyle(a(1), true),
                tileStyle(a(2), false)]);
        wm.set_active(2);
        assert.equal(tiles(ind)[2].button.get_style(), tileStyle(a(2), true));
        assert.equal(tiles(ind)[1].button.get_style(),
            tileStyle(a(1), false));
    });

test('each tile is framed in its workspace colour', () => {
    const {ind} = mount({settings:
        {'workspace-colors': ['', '#f66151', NO_COLOR]}});
    assert.deepEqual(tiles(ind).map(t => t.button.get_style()),
        [tileStyle(autoColor(0), true), tileStyle('#f66151', false),
            tileStyle('', false)]);
});

test('a long name is cut on its tile, whole for the screen reader', () => {
    const long = 'Customer support queue';
    const {ind} = mount({names: [long]});
    assert.equal(tiles(ind)[0].label.get_text(), truncateTo(long, MAX_TILE_LABEL));
    assert.equal(tiles(ind)[0].button.accessible_name, long);
});

test('clicking a tile switches to it', () => {
    const {ind, wm, label} = mount({names: ['Mail', 'Code']});
    const before = tiles(ind)[1];
    before.button.emit('clicked');
    assert.deepEqual(wm.activations, [77]);
    assert.equal(wm.active, 1);
    assert.equal(label.get_text(), 'Code');
    // Same count and placement: the tiles are updated in place.
    assert.equal(tiles(ind)[1], before);
});

test('the tiles follow workspaces added and removed', () => {
    const {ind, wm} = mount({count: 2});
    wm.set_count(4);
    assert.equal(tiles(ind).length, 4);
    wm.set_count(1);
    assert.deepEqual(wsTexts(ind), ['Workspace 1']);
});

test('the tiles are laid out as Mutter lays out the workspaces', () => {
    const {ind, wm} = mount({count: 4});
    // GNOME's own layout: one row.
    assert.deepEqual(cells(ind), [[0, 0], [0, 1], [0, 2], [0, 3]]);
    const grid = ind._tilesGrid;
    wm.override_workspace_layout(0, true, -1, 1);
    assert.deepEqual(cells(ind), [[0, 0], [1, 0], [2, 0], [3, 0]]);
    // A new placement rebuilds the grid; the old one is destroyed.
    assert.equal(grid.destroyed, true);
    assert.notEqual(ind._tilesGrid, grid);
    wm.override_workspace_layout(0, false, 2, 2);
    assert.deepEqual(cells(ind), [[0, 0], [0, 1], [1, 0], [1, 1]]);
});

test('a grid of fixed rows is drawn column by column, as Mutter fills it',
    () => {
        const {ind, wm} = mount({count: 6, settings: {
            'workspace-layout': 'grid', 'workspace-grid-fixed': 'rows'}});
        // What the layout controller writes for 2 rows and 6 workspaces.
        wm.override_workspace_layout(0, true, 2, 3);
        assert.deepEqual(cells(ind),
            [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2], [1, 2]]);
        // Mutter's rows and columns do not change between a 2 x 3 grid
        // filled by columns and one filled by rows: the keys are followed.
        const grid = ind._tilesGrid;
        fake.settings.set_string('workspace-grid-fixed', 'columns');
        assert.deepEqual(cells(ind),
            [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]]);
        assert.equal(grid.destroyed, true);
        fake.settings.set_string('workspace-grid-fixed', 'rows');
        fake.settings.set_string('workspace-layout', 'horizontal');
        assert.deepEqual(cells(ind),
            [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]]);
        ind.destroy();
        assert.equal(fake.settings.handlers.filter(h => [
            'changed::workspace-layout', 'changed::workspace-grid-fixed']
            .includes(h.signal)).length, 0);
    });

test('a grid can prefix the label with the row of the fixed rows', () => {
    const {ind, wm, label} = mount({count: 6, active: 3, settings: {
        'workspace-layout': 'grid', 'workspace-grid-fixed': 'rows'}});
    // What the layout controller writes for 2 rows and 6 workspaces.
    wm.override_workspace_layout(0, true, 2, 3);
    assert.equal(label.get_text(), 'Workspace 4');
    fake.settings.set_boolean('workspace-grid-show-line', true);
    assert.equal(label.get_text(), 'R2 · Workspace 4');
    wm.set_active(4);
    assert.equal(label.get_text(), 'R1 · Workspace 5');
    // Each tile carries its own line under the same key.
    assert.deepEqual(wsNames(ind), ['R1 · Workspace 1', 'R2 · Workspace 2',
        'R1 · Workspace 3', 'R2 · Workspace 4', 'R1 · Workspace 5',
        'R2 · Workspace 6']);
    // On the tile, an unnamed workspace shows its number after the
    // prefix rather than its default name cut to MAX_TILE_LABEL.
    assert.equal(wsTexts(ind)[3], 'R2 · 4');
    fake.settings.set_boolean('workspace-grid-show-line', false);
    assert.equal(label.get_text(), 'Workspace 5');
    assert.equal(wsTexts(ind)[4], 'Workspace 5');
});

test('the tiles carry the column prefix of fixed columns, and follow the keys',
    () => {
        const {ind, wm} = mount({count: 4, active: 0, settings: {
            'workspace-layout': 'grid', 'workspace-grid-fixed': 'columns',
            'workspace-grid-show-column': true}});
        wm.override_workspace_layout(0, false, 2, 2);
        assert.deepEqual(wsNames(ind), ['C1 · Workspace 1',
            'C2 · Workspace 2', 'C1 · Workspace 3', 'C2 · Workspace 4']);
        // Both switches: the row and the column in one prefix.
        fake.settings.set_boolean('workspace-grid-show-line', true);
        assert.deepEqual(wsNames(ind), ['R1C1 · Workspace 1',
            'R1C2 · Workspace 2', 'R2C1 · Workspace 3',
            'R2C2 · Workspace 4']);
        assert.equal(wsTexts(ind)[3], 'R2C2 · 4');
        // Out of the grid, the tiles drop the prefix with the label.
        fake.settings.set_string('workspace-layout', 'horizontal');
        assert.deepEqual(wsTexts(ind), ['Workspace 1', 'Workspace 2',
            'Workspace 3', 'Workspace 4']);
    });

test('a tile\'s prefix counts within its length, never cut', () => {
    const long = 'Customer support queue';
    const {ind, wm} = mount({count: 4, names: ['', long], settings: {
        'workspace-layout': 'grid', 'workspace-grid-fixed': 'rows',
        'workspace-grid-show-line': true}});
    wm.override_workspace_layout(0, true, 2, 2);
    // The prefix counts within MAX_TILE_LABEL: 5 for it, 9 for the name.
    assert.equal(tiles(ind)[1].label.get_text(), 'R2 · Customer…');
    assert.equal([...tiles(ind)[1].label.get_text()].length, MAX_TILE_LABEL);
    assert.equal(tiles(ind)[1].button.accessible_name, `R2 · ${long}`);
    // The unnamed one beside it shows its number; the screen reader still
    // hears its default name.
    assert.equal(tiles(ind)[0].label.get_text(), 'R1 · 1');
    assert.equal(tiles(ind)[0].button.accessible_name, 'R1 · Workspace 1');
});

test('the row and column prefixes do not depend on the fixed side', () => {
    const {wm, label} = mount({count: 6, active: 3, settings: {
        'workspace-layout': 'grid', 'workspace-grid-fixed': 'columns',
        'workspace-grid-show-line': true}});
    wm.override_workspace_layout(0, false, 3, 2);
    assert.equal(label.get_text(), 'R2 · Workspace 4');
    fake.settings.set_boolean('workspace-grid-show-line', false);
    fake.settings.set_boolean('workspace-grid-show-column', true);
    assert.equal(label.get_text(), 'C2 · Workspace 4');
    fake.settings.set_boolean('workspace-grid-show-line', true);
    assert.equal(label.get_text(), 'R2C2 · Workspace 4');
});

test('a grid can prefix the label with its cell, after the fixed side',
    () => {
        const {wm, label} = mount({count: 6, active: 3, settings: {
            'workspace-layout': 'grid', 'workspace-grid-fixed': 'columns',
            'workspace-grid-show-line': true,
            'workspace-grid-show-column': true}});
        wm.override_workspace_layout(0, false, 3, 2);
        assert.equal(label.get_text(), 'R2C2 · Workspace 4');
        // The fixed side switches: the label follows the key at once,
        // then Mutter's new layout.
        fake.settings.set_string('workspace-grid-fixed', 'rows');
        assert.equal(label.get_text(), 'R1C2 · Workspace 4');
        wm.override_workspace_layout(0, true, 2, 3);
        assert.equal(label.get_text(), 'R2C2 · Workspace 4');
        // Out of the grid, no prefix.
        fake.settings.set_string('workspace-layout', 'vertical');
        assert.equal(label.get_text(), 'Workspace 4');
    });

test('the line prefix follows the count and the size of the fixed side',
    () => {
        const {ind, wm, label} = mount({count: 4, active: 3, settings: {
            'workspace-layout': 'grid', 'workspace-grid-fixed': 'rows',
            'workspace-grid-show-line': true}});
        wm.override_workspace_layout(0, true, 2, 2);
        assert.equal(label.get_text(), 'R2 · Workspace 4');
        // A workspace past Mutter's grid extends its last column.
        wm.set_count(5);
        wm.set_active(4);
        assert.equal(label.get_text(), 'R1 · Workspace 5');
        wm.override_workspace_layout(0, true, 3, 2);
        assert.equal(label.get_text(), 'R2 · Workspace 5');
        // Each layout key refreshes the label; destroy() lets go of them.
        const keys = ['workspace-grid-rows', 'workspace-grid-columns',
            'workspace-grid-show-line', 'workspace-grid-show-column'];
        for (const k of keys)
            assert.ok(fake.settings.handlers.some(h =>
                h.signal === `changed::${k}`), k);
        ind.destroy();
        assert.equal(fake.settings.handlers.filter(h =>
            keys.some(k => h.signal === `changed::${k}`)).length, 0);
    });

test('the top-bar prefix counts within its length, never cut', () => {
    const long = 'x'.repeat(MAX_WORKSPACE_LABEL + 10);
    const {wm, label} = mount({count: 4, active: 1, names: ['', long],
        settings: {'workspace-layout': 'grid',
            'workspace-grid-fixed': 'rows', 'workspace-grid-show-line': true}});
    wm.override_workspace_layout(0, true, 2, 2);
    assert.equal(label.get_text(),
        `R2 · ${'x'.repeat(MAX_WORKSPACE_LABEL - 6)}…`);
    assert.equal([...label.get_text()].length, MAX_WORKSPACE_LABEL);
});

test('the trailing empty workspace of dynamic workspaces is dimmed', () => {
    const {ind, wm} = mount({count: 3});
    wm.workspaces[0].windows.push({is_on_all_workspaces: () => false});
    wm.set_count(3);
    assert.equal(tiles(ind)[2].button.opacity, 128);
    assert.equal(tiles(ind)[0].button.opacity, 255);
    // A window on every workspace does not make it a used one.
    wm.workspaces[2].windows.push({is_on_all_workspaces: () => true});
    wm.set_count(3);
    assert.equal(tiles(ind)[2].button.opacity, 128);
    wm.workspaces[2].windows.push({is_on_all_workspaces: () => false});
    wm.set_count(3);
    assert.equal(tiles(ind)[2].button.opacity, 255);
});

test('fixed workspaces: the last one is not dimmed', () => {
    fake.schemas['org.gnome.mutter'].set_boolean('dynamic-workspaces', false);
    const {ind} = mount({count: 3});
    assert.equal(tiles(ind)[2].button.opacity, 255);
});

test('Rename current workspace writes GNOME\'s workspace-names', () => {
    const {ind, label} = mount({names: ['Mail'], active: 2});
    item(ind, 'Rename current workspace…').activate();
    const dlg = fake.dialogs.at(-1);
    assert.ok(dlg.opened);
    const entry = fake.widgets.filter(w => w.type === 'Entry').at(-1);
    assert.equal(entry.props.text, '');
    assert.equal(entry.props.hint_text, 'Workspace 3');
    entry.widget.set_text('  Docs  ');
    dlg.buttons.find(b => b.default).action();
    assert.deepEqual(fake.schemas[WM].get_strv('workspace-names'),
        ['Mail', '', 'Docs']);
    assert.equal(label.get_text(), 'Docs');
});

test('an empty rename returns the workspace to its default name', () => {
    const {ind, label} = mount({names: ['Mail', 'Code'], active: 1});
    item(ind, 'Rename current workspace…').activate();
    const entry = fake.widgets.filter(w => w.type === 'Entry').at(-1);
    assert.equal(entry.props.text, 'Code');
    entry.widget.set_text('');
    fake.dialogs.at(-1).buttons.find(b => b.default).action();
    assert.deepEqual(fake.schemas[WM].get_strv('workspace-names'), ['Mail']);
    assert.equal(label.get_text(), 'Workspace 2');
});

test('Rename workspaces renames them all without switching', () => {
    const {ind, wm} = mount({names: ['Mail', 'Code'], count: 3});
    item(ind, 'Rename workspaces…').activate();
    const dlg = fake.dialogs.at(-1);
    assert.ok(dlg.opened);
    const entries = fake.widgets.filter(w => w.type === 'Entry');
    assert.deepEqual(entries.map(e => e.props.text), ['Mail', 'Code', '']);
    assert.deepEqual(entries.map(e => e.props.hint_text),
        ['Workspace 1', 'Workspace 2', 'Workspace 3']);
    entries[1].widget.set_text('');
    entries[2].widget.set_text(' Docs ');
    dlg.buttons.find(b => b.default).action();
    assert.deepEqual(fake.schemas[WM].get_strv('workspace-names'),
        ['Mail', '', 'Docs']);
    assert.equal(wm.active, 0);
    assert.deepEqual(wm.activations, []);
});

test('Rename workspaces keeps the names beyond the current count', () => {
    const {ind} = mount({names: ['a', 'b', 'c', 'd', 'e'], count: 2});
    item(ind, 'Rename workspaces…').activate();
    const entries = fake.widgets.filter(w => w.type === 'Entry');
    assert.equal(entries.length, 2);
    entries[0].widget.set_text('A');
    fake.dialogs.at(-1).buttons.find(b => b.default).action();
    assert.deepEqual(fake.schemas[WM].get_strv('workspace-names'),
        ['A', 'b', 'c', 'd', 'e']);
});

test('the colour sub-menu: automatic, theme, palette, then Custom…', () => {
    const {ind} = mount();
    assert.deepEqual(colorItems(ind).map(i => i.text),
        ['', '', ...WORKSPACE_PALETTE.map(() => ''), '']);
    // The entries are base items: their titles are St labels.
    const titles = ind._colorItems.map(c => c.item);
    assert.equal(titles.length, WORKSPACE_PALETTE.length + 2);
    assert.deepEqual(ind._colorItems.map(c => c.color),
        ['', NO_COLOR, ...WORKSPACE_PALETTE.map(p => p.color)]);
    assert.equal(colorItems(ind).at(-1), ind._customItem.item);
});

test('the colour sub-menu colours the active workspace only', () => {
    const {ind, label, wm} = mount({active: 1});
    const items = colorItems(ind);
    assert.equal(items.length, WORKSPACE_PALETTE.length + 3);
    assert.equal(items[0].ornament, PopupMenu.Ornament.CHECK);
    // The automatic entry shows the colour it gives the active workspace.
    assert.equal(ind._colorItems[0].swatch.get_style(),
        swatchStyle(autoColor(1)));
    items[3].activate();
    const picked = WORKSPACE_PALETTE[1].color;
    assert.deepEqual(fake.settings.get_strv('workspace-colors'),
        ['', picked]);
    assert.equal(label.get_style(), labelStyle(picked));
    assert.equal(items[3].ornament, PopupMenu.Ornament.CHECK);
    assert.equal(items[0].ornament, PopupMenu.Ornament.NONE);
    // Another workspace has its own colour, the automatic one here.
    wm.set_active(0);
    assert.equal(label.get_style(), labelStyle(autoColor(0)));
    assert.equal(items[0].ornament, PopupMenu.Ornament.CHECK);
    assert.equal(ind._colorItems[0].swatch.get_style(),
        swatchStyle(autoColor(0)));
    wm.set_active(1);
    items[1].activate();
    assert.deepEqual(fake.settings.get_strv('workspace-colors'),
        ['', NO_COLOR]);
    assert.equal(label.get_style(), labelStyle(''));
    assert.equal(items[1].ornament, PopupMenu.Ornament.CHECK);
    items[0].activate();
    assert.deepEqual(fake.settings.get_strv('workspace-colors'), []);
});

test('a colour out of the palette ticks Custom… and shows it', () => {
    const {ind} = mount({settings: {'workspace-colors': ['#123456']}});
    const custom = ind._customItem;
    assert.equal(custom.item.ornament, PopupMenu.Ornament.CHECK);
    assert.equal(custom.swatch.get_style(), swatchStyle('#123456'));
    assert.ok(ind._colorItems.every(c =>
        c.item.ornament === PopupMenu.Ornament.NONE));
    fake.settings.set_strv('workspace-colors', [WORKSPACE_PALETTE[0].color]);
    assert.equal(custom.item.ornament, PopupMenu.Ornament.NONE);
    assert.equal(custom.swatch.get_style(), swatchStyle(''));
});

/** mount() with an extension path, a display and an activation spy. */
function mountPicker(opts = {}) {
    const m = mount(opts);
    const display = {handlers: [], connect(signal, cb) {
        this.handlers.push({signal, cb});
        return this.handlers.length;
    }, disconnect(id) { this.handlers.splice(id - 1, 1, null); }};
    globalThis.global.display = display;
    m.ind._extension = {path: '/ext', _activateWindow: w => {
        m.activated.push(w);
        return true;
    }};
    m.activated = [];
    m.display = display;
    return m;
}

/**
 * A Meta.Window stand-in of WM_CLASS `id`. With `late`, the id is null
 * until show() emits 'shown', as on Wayland where the app id arrives
 * after 'window-created'. connect/disconnect keep `handlers`.
 */
function pickerWindow(id = 'ca.technolibre.ErplibreHome.PickColor',
    {late = false} = {}) {
    let shown = !late;
    const win = {
        handlers: [],
        get_wm_class: () => (shown ? id : null),
        make_above() { win.above = true; },
        connect(signal, cb) {
            win.handlers.push({signal, cb});
            return win.handlers.length;
        },
        disconnect(id_) { win.handlers.splice(id_ - 1, 1, null); },
        show() {
            shown = true;
            for (const h of win.handlers.filter(Boolean)) {
                if (h.signal === 'shown') h.cb(win);
            }
        },
    };
    return win;
}

/** The fallback timers the picker armed and has not removed. */
function liveTimers() {
    return fake.timeouts.filter(t => !t.removed);
}

test('Custom… runs the chooser and colours the workspace of the click',
    async () => {
        fake.programs = ['gjs'];
        fake.onSpawn = () => ({stdout: '#ABCDEF\n'});
        const {ind, wm, activated, display} = mountPicker(
            {names: ['', 'Code'], active: 1});
        ind._customItem.item.activate();
        // Its window is raised and focused as it appears; others are not.
        const live = display.handlers.filter(Boolean);
        assert.equal(live.length, 1);
        const other = pickerWindow('org.gnome.Nautilus');
        live[0].cb(display, other);
        other.show();
        // Its id is unset at creation, as on Wayland: examined once shown.
        const win = pickerWindow(undefined, {late: true});
        live[0].cb(display, win);
        assert.deepEqual(activated, []);
        win.show();
        assert.deepEqual(activated, [win]);
        assert.ok(win.above);
        win.show();
        assert.deepEqual(activated, [win]);
        // A switch before the answer does not move the colour.
        wm.set_active(0);
        await settle();
        assert.deepEqual(fake.spawned.at(-1).argv, ['/usr/bin/gjs', '-m',
            '/ext/tools/pick-color.js', autoColor(1), 'Colour of Code']);
        assert.deepEqual(fake.settings.get_strv('workspace-colors'),
            ['', '#abcdef']);
        assert.equal(display.handlers.filter(Boolean).length, 0);
        assert.equal(win.handlers.filter(Boolean).length, 0);
        assert.equal(liveTimers().length, 0);
        assert.equal(ind._picker, null);
    });

test('a chooser window that never emits shown is examined after a delay',
    async () => {
        fake.programs = ['gjs'];
        fake.onSpawn = () => ({hang: true});
        const {ind, activated, display} = mountPicker();
        ind._customItem.item.activate();
        const created = display.handlers.filter(Boolean)[0].cb;
        const win = pickerWindow(undefined, {late: true});
        created(display, win);
        const pending = liveTimers();
        assert.equal(pending.length, 1);
        assert.equal(pending[0].ms, 1000);
        // Its id has arrived meanwhile, without a 'shown'.
        win.get_wm_class = () => 'ca.technolibre.ErplibreHome.PickColor';
        pending[0].fn();
        pending[0].removed = true;  // GLib.SOURCE_REMOVE
        assert.deepEqual(activated, [win]);
        // A window still open at destroy() leaves no timer nor handler.
        created(display, pickerWindow(undefined, {late: true}));
        assert.equal(liveTimers().length, 1);
        ind.destroy();
        await settle();
        assert.equal(liveTimers().length, 0);
    });

test('the answer of the chooser follows its workspace, dropped once gone',
    async () => {
        fake.programs = ['gjs'];
        fake.onSpawn = () => ({stdout: '#abcdef\n'});
        const {ind, wm} = mountPicker({count: 4, active: 2});
        // A workspace before it goes while the chooser is open.
        ind._customItem.item.activate();
        wm.workspaces.splice(1, 1);
        wm.active = 1;
        await settle();
        assert.deepEqual(fake.settings.get_strv('workspace-colors'),
            ['', '#abcdef']);
        // The workspace itself goes: the answer is dropped.
        fake.settings.set_strv('workspace-colors', []);
        ind._customItem.item.activate();
        wm.workspaces.splice(1, 1);
        await settle();
        assert.deepEqual(fake.settings.get_strv('workspace-colors'), []);
    });

test('a cancelled or invalid answer of the chooser changes nothing',
    async () => {
        fake.programs = ['gjs'];
        const {ind} = mountPicker({settings: {'workspace-colors': ['#123456']}});
        fake.onSpawn = () => ({exit: 1});
        ind._customItem.item.activate();
        await settle();
        fake.onSpawn = () => ({stdout: 'red; font-size: 99px'});
        ind._customItem.item.activate();
        await settle();
        assert.equal(fake.spawned.length, 2);
        assert.equal(fake.spawned[0].argv[3], '#123456');
        assert.deepEqual(fake.settings.get_strv('workspace-colors'),
            ['#123456']);
    });

test('one chooser at a time; destroy() kills the open one', async () => {
    fake.programs = ['gjs'];
    fake.onSpawn = () => ({hang: true});
    const {ind, activated} = mountPicker();
    ind._customItem.item.activate();
    await settle();
    const win = pickerWindow();
    globalThis.global.get_window_actors = () => [
        {get_meta_window: () => win},
        {get_meta_window: () => pickerWindow('org.gnome.Terminal')}];
    ind._customItem.item.activate();
    await settle();
    assert.equal(fake.spawned.length, 1);
    assert.deepEqual(activated, [win]);
    ind.destroy();
    await settle();
    assert.equal(fake.spawned[0].killed, true);
    assert.deepEqual(fake.settings.get_strv('workspace-colors'), []);
});

test('Custom… without gjs says so and runs nothing', () => {
    const {ind} = mountPicker();
    ind._customItem.item.activate();
    assert.equal(fake.spawned.length, 0);
    assert.equal(fake.notified.length, 1);
});

test('Open prefs calls openPrefs', () => {
    const {ind, prefsOpened} = mount();
    item(ind, '⚙ Open prefs').activate();
    assert.equal(prefsOpened(), 1);
});

test('destroy disconnects from the settings and the workspace manager',
    () => {
        const {ind, wm} = mount();
        assert.ok(wm.handlers.length >= 4);
        assert.ok(fake.schemas[WM].handlers.length >= 1);
        ind.destroy();
        assert.equal(wm.handlers.length, 0);
        assert.equal(fake.schemas[WM].handlers.length, 0);
        assert.equal(fake.schemas['org.gnome.mutter'].handlers.length, 0);
        assert.equal(fake.settings.handlers.filter(h =>
            h.signal === 'changed::workspace-colors').length, 0);
    });

test('without a workspace manager the label shows the first workspace',
    () => {
        fake.settings = makeSettings();
        const ind = indicatorDescriptor.ctor(
            {extension: {getSettings: () => fake.settings}});
        const label = fake.widgets.find(w => w.type === 'Label').widget;
        assert.equal(label.get_text(), 'Workspace 1');
        assert.equal(tiles(ind).length, 1);
    });

test('without the GNOME schema the names fall back to the defaults', () => {
    delete fake.schemas[WM];
    const {ind, label} = mount({count: 2});
    assert.equal(label.get_text(), 'Workspace 1');
    item(ind, 'Rename current workspace…').activate();
    assert.equal(fake.dialogs.length, 0);
});

test('a tile style frames in the colour and fills the active one', () => {
    assert.match(tileStyle('#F66151', false), /border: 2px solid #f66151;/);
    assert.doesNotMatch(tileStyle('#f66151', false), /background-color/);
    assert.match(tileStyle('#f66151', true),
        /background-color: rgba\(246, 97, 81, 0\.35\); font-weight: bold;/);
    // The theme's colour, and anything that is not a colour, frame in grey.
    assert.equal(tileStyle('red; font-size: 99px', false),
        tileStyle('', false));
    assert.match(tileStyle('', true), /rgba\(255, 255, 255, 0\.2\)/);
});

test('a tile name is cut to MAX_TILE_LABEL characters', () => {
    const shown = truncateTo('x'.repeat(MAX_TILE_LABEL + 3), MAX_TILE_LABEL);
    assert.equal([...shown].length, MAX_TILE_LABEL);
    assert.ok(shown.endsWith('…'));
    assert.equal(truncateTo('Mail', MAX_TILE_LABEL), 'Mail');
});

test('the colour chooser parses, and names the id the indicator matches',
    async () => {
        const {execFileSync} = await import('node:child_process');
        const {readFileSync} = await import('node:fs');
        const tool = new URL('../../tools/pick-color.js', import.meta.url);
        execFileSync(process.execPath, ['--check', tool.pathname]);
        const id = /const APP_ID = '([^']+)';/.exec(
            readFileSync(tool, 'utf8'))?.[1];
        assert.ok(id);
        const ind = readFileSync(new URL('../../indicators/workspaces.js',
            import.meta.url), 'utf8');
        assert.ok(ind.includes(`const _PICKER_APP_ID = '${id}';`));
    });
