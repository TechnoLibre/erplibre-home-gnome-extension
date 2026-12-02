// The preferences window prefs.js builds, on the recording Adw and Gtk of
// prefs-widgets.js.
import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fake, makeSettings, settle} from './gjs-fake.js';
import {made, resetMade, tree, texts} from './prefs-widgets.js';

const {default: Prefs} = await import('../../prefs.js');
const {setGettext} = await import('../../lib/i18n.js');

const METADATA = JSON.parse(readFileSync(
    new URL('../../metadata.json', import.meta.url), 'utf8'));

let settings;

beforeEach(() => {
    fake.reset();
    settings = makeSettings();
    fake.settings = settings;
    resetMade();
    setGettext(null);
});

/** The pages of a window filled by prefs.js, by title. */
function fill() {
    const pages = [];
    new Prefs({...METADATA, path: fake.root})
        .fillPreferencesWindow({add: p => pages.push(p)});
    return Object.fromEntries(pages.map(p => [p.props.title, p]));
}

function find(root, kind, text) {
    const found = tree(root).filter(w => w.kind === kind &&
        (text === undefined || texts(w).includes(text)));
    assert.equal(found.length, 1, `${kind} "${text}": ${found.length}`);
    return found[0];
}

const IDS = ['controller', 'pencil', 'media', 'erplibre', 'network',
    'device', 'terminals', 'workspaces', 'summary'];

test('the Buttons page has one SwitchRow per indicator, bound', () => {
    const {Buttons} = fill();
    // The page also holds the workspace layout's switches: count the rows
    // bound to an enable-<id> key.
    const rows = tree(Buttons).filter(w => w.kind === 'Adw.SwitchRow');
    const indicatorRows = rows.filter(r => settings.bindings.some(b =>
        b.object === r && b.key.startsWith('enable-')));
    assert.equal(indicatorRows.length, IDS.length);
    for (const id of IDS) {
        const b = settings.bindings.find(x => x.key === `enable-${id}`);
        assert.ok(b, id);
        assert.ok(rows.includes(b.object), `${id} bound to its row`);
        assert.equal(b.property, 'active');
    }
});

test('a drop on the order list rewrites button-order', () => {
    const {Buttons} = fill();
    const list = find(Buttons, 'Gtk.ListBox');
    const names = () => list.children.map(r => r.props.name);
    assert.deepEqual(names(), settings.get_strv('button-order'));
    // Drop « pencil » on the row of « device ».
    const target = list.children[names().indexOf('device')].controllers
        .find(c => c.kind === 'Gtk.DropTarget');
    assert.equal(target.emit('drop', 'pencil'), true);
    const order = settings.get_strv('button-order');
    assert.equal(order.indexOf('pencil'), names().indexOf('pencil'));
    assert.ok(order.indexOf('pencil') < order.indexOf('device'));
    assert.deepEqual(names(), order, 'the list is rebuilt in that order');
    assert.equal(list.children[0].controllers
        .find(c => c.kind === 'Gtk.DropTarget').emit('drop', 42), false);
});

test('the Pencil, ERPLibre and Network keys are bound', () => {
    fill();
    const bound = Object.fromEntries(settings.bindings
        .map(b => [b.key, b.property]));
    assert.deepEqual({
        'terminal-claude-cmd': bound['terminal-claude-cmd'],
        'erplibre-auto-detect': bound['erplibre-auto-detect'],
        'erplibre-local-pattern': bound['erplibre-local-pattern'],
        'network-ssh-user': bound['network-ssh-user'],
        'network-read-ssh-config': bound['network-read-ssh-config'],
        'network-use-nmap': bound['network-use-nmap'],
        'network-auto-refresh-sec': bound['network-auto-refresh-sec'],
        'network-open-scan-age-sec': bound['network-open-scan-age-sec'],
    }, {
        'terminal-claude-cmd': 'text',
        'erplibre-auto-detect': 'active',
        'erplibre-local-pattern': 'text',
        'network-ssh-user': 'text',
        'network-read-ssh-config': 'active',
        'network-use-nmap': 'active',
        'network-auto-refresh-sec': 'value',
        'network-open-scan-age-sec': 'value',
    });
});

test('the About page shows the version of metadata.json', () => {
    const {About} = fill();
    const row = find(About, 'Adw.ActionRow', 'Version');
    assert.equal(row.props.subtitle, String(METADATA.version));
});

/** The Reset button of the Advanced page and its confirmation. */
function pressReset() {
    const {Advanced} = fill();
    const button = find(Advanced, 'Gtk.Button', 'Reset');
    const before = made.length;
    button.emit('clicked');
    const dialog = made.slice(before).find(w =>
        w.kind === 'Adw.AlertDialog');
    assert.ok(dialog, 'a confirmation opens');
    return dialog;
}

test('Reset to defaults asks first; Cancel resets nothing', () => {
    settings.set_string('terminal-claude-cmd', 'claude --continue');
    const dialog = pressReset();
    assert.equal(settings.get_string('terminal-claude-cmd'),
        'claude --continue', 'nothing reset before the answer');
    assert.ok(dialog.calls.some(c => c[0] === 'present'));
    dialog.emit('response', 'cancel');
    assert.equal(settings.get_string('terminal-claude-cmd'),
        'claude --continue');
});

test('Reset to defaults resets once confirmed', () => {
    settings.set_string('terminal-claude-cmd', 'claude --continue');
    pressReset().emit('response', 'reset');
    assert.equal(settings.get_string('terminal-claude-cmd'),
        'claude --resume');
});

test('Sync now pulls, imports, then commits and pushes', async () => {
    const repo = join(fake.root, 'sync');
    mkdirSync(repo);
    writeFileSync(join(repo, 'erplibre-home.json'), JSON.stringify({
        schema_version: 2, settings: {paths: '[{"path": "/theirs"}]'}}));
    settings.set_string('git-sync-path', repo);
    const {Sync} = fill();
    find(Sync, 'Gtk.Button', 'Sync now').emit('clicked');
    await settle();
    const git = fake.spawned.map(s => s.argv)
        .filter(a => a[0] === 'git' || a[0] === 'bash');
    assert.deepEqual(git[0], ['git', '-C', repo, 'pull', '--rebase',
        '--strategy-option=theirs']);
    assert.equal(git[1][0], 'bash');
    assert.match(git[1][2], /git add -A && git commit/);
    assert.equal(settings.get_string('paths'), '[{"path": "/theirs"}]');
    const written = JSON.parse(readFileSync(join(repo, 'erplibre-home.json'),
        'utf8'));
    assert.equal(written.settings.paths, '[{"path": "/theirs"}]');
});

test('Sync now without a repository path runs nothing', async () => {
    const {Sync} = fill();
    const button = find(Sync, 'Gtk.Button', 'Sync now');
    button.emit('clicked');
    await settle();
    assert.deepEqual(fake.spawned.filter(s => s.argv[0] === 'git'), []);
});

test('a failed Sync now pull aborts the rebase and commits nothing',
    async () => {
        const repo = join(fake.root, 'sync');
        mkdirSync(repo);
        settings.set_string('git-sync-path', repo);
        fake.onSpawn = argv => (argv[3] === 'pull' ? {exit: 1} : {});
        const {Sync} = fill();
        find(Sync, 'Gtk.Button', 'Sync now').emit('clicked');
        await settle();
        assert.deepEqual(fake.spawned.map(s => s.argv), [
            ['git', '-C', repo, 'pull', '--rebase', '--strategy-option=theirs'],
            ['git', '-C', repo, 'rebase', '--abort']]);
    });

test('the window has no Device page and binds no device key', () => {
    const calls = [];
    globalThis.__gjsFake.gi.Gio.DBus.session = {
        call: (...args) => calls.push(args.slice(0, 4))};
    const pages = fill();
    assert.equal(pages.Device, undefined);
    assert.ok(!Object.values(pages).some(p =>
        p.props.icon_name === 'input-tablet-symbolic'));
    assert.equal(settings.bindings.find(b =>
        b.key === 'device-auto-refresh-sec'), undefined);
    assert.deepEqual(calls, [], 'the extension is not asked for its decks');
});

test('Theming: a Browse button sets an SVG as the icon', () => {
    const {Theming} = fill();
    const browse = tree(Theming).filter(w => w.kind === 'Gtk.Button' &&
        texts(w).includes('Browse…'));
    assert.equal(browse.length, 7, 'one per indicator');
    const before = made.length;
    browse[1].emit('clicked');
    const chooser = made.slice(before).find(w =>
        w.kind === 'Gtk.FileChooserNative');
    assert.ok(chooser, 'a file chooser opens');
    assert.ok(chooser.calls.some(c => c[0] === 'add_filter'),
        'limited to SVG');
    chooser.get_file = () => ({get_path: () => '/opt/icons/pen.svg'});
    chooser.emit('response', -3);
    assert.deepEqual(JSON.parse(settings.get_string('icon-overrides')),
        {pencil: '/opt/icons/pen.svg'});
});

test('Network: the CIDR ranges are added and removed in the page', () => {
    const {Network} = fill();
    const add = find(Network, 'Adw.EntryRow', 'Add a range (a.b.c.d/n)');
    add.set_text('10.4.4.0/24');
    add.emit('apply');
    add.set_text('not a range');
    add.emit('apply');
    assert.deepEqual(settings.get_strv('network-cidrs'), ['10.4.4.0/24']);
    assert.equal(add.get_text(), 'not a range', 'kept to correct');
    add.set_text('10.5.5.0/24');
    add.emit('apply');
    assert.deepEqual(settings.get_strv('network-cidrs'),
        ['10.4.4.0/24', '10.5.5.0/24']);
    const row = find(Network, 'Adw.ActionRow', '10.4.4.0/24');
    row.children.find(c => c.kind === 'Gtk.Button').emit('clicked');
    assert.deepEqual(settings.get_strv('network-cidrs'), ['10.5.5.0/24']);
});

/** A Gio.File of `path`, as a folder chooser returns it. */
const gioFile = path => ({get_path: () => path});

/**
 * Clicks `button`, then answers the Gtk.FileDialog it opens: `method`
 * must have been called on it, and its _finish returns `answer` (the
 * paths, one or several), or throws as a dismissed dialog does when
 * `answer` is null.
 */
function answerFileDialog(button, method, answer) {
    const before = made.length;
    button.emit('clicked');
    const dialog = made.slice(before).find(w => w.kind === 'Gtk.FileDialog');
    assert.ok(dialog, 'a file dialog opens');
    const call = dialog.calls.find(c => c[0] === method);
    assert.ok(call, `${method} is called`);
    dialog[`${method}_finish`] = () => {
        if (answer === null) throw new Error('Dismissed by user');
        if (method === 'select_folder') return gioFile(answer);
        return {get_n_items: () => answer.length,
            get_item: i => gioFile(answer[i])};
    };
    call.at(-1)(dialog, {});
}

test('Paths: the group says what Add folders… and Add path… add', () => {
    const {Pencil} = fill();
    const {description} = find(Pencil, 'Adw.PreferencesGroup', 'Paths')
        .props;
    assert.match(description, /^Add folders… adds several at once/);
    assert.match(description, /Add path… in the Pencil menu adds one/);
    assert.doesNotMatch(description, /Edit via/);
});

test('Paths: Add folders… adds one entry per chosen folder, none twice',
    () => {
        settings.set_string('paths', JSON.stringify([
            {id: 'p1', label: 'Lab', path: '/srv/lab'}]));
        const {Pencil} = fill();
        const add = find(Pencil, 'Gtk.Button', 'Add folders…');
        answerFileDialog(add, 'select_multiple_folders',
            ['/srv/alpha', '/srv/lab', '/srv/beta']);
        const paths = () => JSON.parse(settings.get_string('paths'));
        assert.deepEqual(paths().map(e => [e.label, e.path]), [
            ['Lab', '/srv/lab'], ['alpha', '/srv/alpha'],
            ['beta', '/srv/beta']]);
        assert.ok(find(Pencil, 'Adw.ActionRow', 'beta'), 'the list follows');

        answerFileDialog(add, 'select_multiple_folders', null);
        assert.equal(paths().length, 3, 'a dismissed chooser adds nothing');
        answerFileDialog(add, 'select_multiple_folders', ['/srv/alpha/']);
        assert.equal(paths().length, 3, 'a known folder is not added again');
    });

test('Sync: Browse… writes the chosen folder to git-sync-path', () => {
    const {Sync} = fill();
    const row = find(Sync, 'Adw.EntryRow',
        'Sync repo path (must contain a git repo)');
    const browse = row.children.find(c => c.kind === 'Gtk.Button');
    assert.deepEqual(texts(browse), ['Browse…'], 'a suffix of the path row');
    answerFileDialog(browse, 'select_folder', '/srv/sync-repo');
    assert.equal(settings.get_string('git-sync-path'), '/srv/sync-repo');
    answerFileDialog(browse, 'select_folder', null);
    assert.equal(settings.get_string('git-sync-path'), '/srv/sync-repo',
        'a dismissed chooser changes nothing');
});

test('Sync: Browse… opens on the current git-sync-path, if a folder',
    () => {
        const {Sync} = fill();
        const browse = find(Sync, 'Adw.EntryRow',
            'Sync repo path (must contain a git repo)')
            .children.find(c => c.kind === 'Gtk.Button');
        const initial = () => {
            const before = made.length;
            browse.emit('clicked');
            const call = made.slice(before)
                .find(w => w.kind === 'Gtk.FileDialog')
                .calls.find(c => c[0] === 'set_initial_folder');
            return call ? call[1].get_path() : null;
        };
        assert.equal(initial(), null, 'empty: GTK chooses');
        const repo = join(fake.root, 'sync-repo');
        mkdirSync(repo, {recursive: true});
        settings.set_string('git-sync-path', repo);
        assert.equal(initial(), repo);
        settings.set_string('git-sync-path', join(fake.root, 'missing'));
        assert.equal(initial(), null, 'a missing folder: GTK chooses');
    });

test('Paths, Media and Remote instances list their entries to delete',
    () => {
        settings.set_string('paths', JSON.stringify([
            {id: 'p1', label: 'Lab', path: '/srv/lab'},
            {id: 'p2', label: '', path: '/srv/other'}]));
        settings.set_string('media', JSON.stringify([
            {id: 'm1', name: 'Film', url: 'https://v.test/1'}]));
        settings.set_string('instances', JSON.stringify([
            {id: 'r1', type: 'remote', name: 'Prod', url: 'https://erp.test'},
            {id: 'local:/srv/erp', type: 'local', name: 'Mine',
                local_path: '/srv/erp'}]));
        const pages = fill();
        const del = (page, title) => find(pages[page], 'Adw.ActionRow', title)
            .children.find(c => c.kind === 'Gtk.Button');
        assert.equal(find(pages.Pencil, 'Adw.ActionRow', 'Lab')
            .props.subtitle, '/srv/lab');
        del('Pencil', 'Lab').emit('clicked');
        assert.deepEqual(JSON.parse(settings.get_string('paths'))
            .map(p => p.id), ['p2']);
        del('Media', 'Film').emit('clicked');
        assert.equal(settings.get_string('media'), '[]');
        del('ERPLibre', 'Prod').emit('clicked');
        assert.deepEqual(JSON.parse(settings.get_string('instances'))
            .map(i => i.id), ['local:/srv/erp'], 'a local override stays');
        // The lists follow the settings.
        assert.equal(tree(pages.Pencil).filter(w => w.kind === 'Adw.ActionRow'
            && texts(w).includes('Lab')).length, 0);
    });

test('Advanced holds the automatic hot reload, each switch bound', () => {
    const {Advanced} = fill();
    const group = find(Advanced, 'Adw.PreferencesGroup',
        'Automatic hot reload');
    assert.match(group.props.description, /only a login reads in metadata/);
    const rows = {
        'Reload on a new commit': 'auto-reload-on-commit',
        'Run the unit tests before loading': 'auto-reload-run-tests',
        'Remove the older reload copies': 'auto-reload-clean',
    };
    for (const [title, key] of Object.entries(rows)) {
        const row = find(group, 'Adw.SwitchRow', title);
        assert.ok(group.children.includes(row), title);
        // Each subtitle says what « On » and « Off » do.
        assert.match(row.props.subtitle, /^On: .* Off: /, title);
        const b = settings.bindings.filter(x => x.object === row);
        assert.deepEqual(b.map(x => [x.key, x.property]).sort(),
            (key === 'auto-reload-on-commit' ? [[key, 'active']]
                : [['auto-reload-on-commit', 'sensitive'], [key, 'active']])
                .sort(),
            title);
    }
    assert.equal(settings.get_boolean('auto-reload-on-commit'), false);
    assert.equal(settings.get_boolean('auto-reload-run-tests'), false);
    assert.equal(settings.get_boolean('auto-reload-clean'), true);
});
