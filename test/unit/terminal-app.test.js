// lib/terminal-app.js: which terminal starts, with which argv, and which
// windows are terminal windows.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TERMINAL_APPS, TERMINAL_APP_CHOICES, TERMINAL_ORDER,
    buildNewTerminalArgv, buildTabArgv, describeWindow, pickTerminal,
    terminalAppOf, terminalDisplayName}
    from '../../lib/terminal-app.js';

const having = (...names) => name => names.includes(name);

test('auto takes ptyxis, then gnome-terminal, then xterm, then kgx', () => {
    assert.equal(pickTerminal('auto', having('ptyxis', 'kgx')), 'ptyxis');
    assert.equal(pickTerminal('auto', having('kgx', 'gnome-terminal')),
        'gnome-terminal');
    assert.equal(pickTerminal('auto', having('kgx', 'xterm')), 'xterm');
    assert.equal(pickTerminal('auto', having('kgx')), 'kgx');
    assert.deepEqual(TERMINAL_ORDER,
        ['ptyxis', 'gnome-terminal', 'xterm', 'kgx']);
});

test('a named terminal wins when installed, auto applies otherwise', () => {
    assert.equal(pickTerminal('kgx', having('ptyxis', 'kgx')), 'kgx');
    assert.equal(pickTerminal('gnome-terminal', having('ptyxis')), 'ptyxis');
    // xterm is tried by auto, never a choice of the key.
    assert.equal(pickTerminal('xterm', having('kgx')), 'kgx');
});

test('no terminal installed gives null; a failing lookup counts as none',
    () => {
        assert.equal(pickTerminal('auto', having()), null);
        assert.equal(pickTerminal('ptyxis', () => {
            throw new Error('boom');
        }), null);
    });

test('the key choices are auto and the three terminals', () => {
    assert.deepEqual(TERMINAL_APP_CHOICES, ['auto', ...TERMINAL_APPS]);
    assert.deepEqual(TERMINAL_APPS, ['ptyxis', 'gnome-terminal', 'kgx']);
});

test('a new terminal window opens in the folder given', () => {
    assert.deepEqual(buildNewTerminalArgv({terminal: 'ptyxis', cwd: '/w d'}),
        ['ptyxis', '--new-window', '--working-directory=/w d']);
    assert.deepEqual(
        buildNewTerminalArgv({terminal: 'gnome-terminal', cwd: '/w'}),
        ['gnome-terminal', '--window', '--working-directory=/w']);
    assert.deepEqual(buildNewTerminalArgv({terminal: 'kgx', cwd: '/w'}),
        ['kgx', '--working-directory=/w']);
});

test('xterm gets a cd with the folder quoted', () => {
    assert.deepEqual(buildNewTerminalArgv({terminal: 'xterm', cwd: "/a'b"}),
        ['xterm', '-e', `bash -c "cd '/a'\\''b' && exec bash -l"`]);
});

test('terminal windows are told by wm_class or application id', () => {
    const cases = [
        [['org.gnome.Ptyxis'], 'ptyxis'],
        [['Ptyxis'], 'ptyxis'],
        [['org.gnome.Ptyxis.Devel'], 'ptyxis'],
        [['Gnome-terminal', 'org.gnome.Terminal'], 'gnome-terminal'],
        [['gnome-terminal-server'], 'gnome-terminal'],
        [['org.gnome.Console'], 'kgx'],
        [['kgx'], 'kgx'],
        [[null, null, 'org.gnome.Ptyxis'], 'ptyxis'],
        [['firefox', 'org.mozilla.firefox'], null],
        [['org.gnome.Nautilus'], null],
        [[], null],
    ];
    for (const [ids, app] of cases)
        assert.equal(terminalAppOf(...ids), app, JSON.stringify(ids));
});

test('display names of the terminals', () => {
    assert.equal(terminalDisplayName('ptyxis'), 'Ptyxis');
    assert.equal(terminalDisplayName('kgx'), 'Console');
    assert.equal(terminalDisplayName('other'), 'other');
});

test('describeWindow reads a Meta.Window, missing getters giving null',
    () => {
        const ws = {index: () => 2};
        const full = describeWindow({
            get_stable_sequence: () => 17,
            get_title: () => 'make: ~/proj',
            get_wm_class: () => 'org.gnome.Ptyxis',
            get_pid: () => 4100,
            get_workspace: () => ws,
            is_on_all_workspaces: () => false,
            get_monitor: () => 1,
            get_user_time: () => 99,
        });
        assert.deepEqual(full, {id: 17, title: 'make: ~/proj',
            app: 'ptyxis', pid: 4100, workspace: 2, sticky: false,
            monitorIndex: 1, userTime: 99});
        const bare = describeWindow({get_wm_class: () => {
            throw new Error('gone');
        }});
        assert.deepEqual(bare, {id: null, title: '', app: null, pid: null,
            workspace: null, sticky: false, monitorIndex: null,
            userTime: 0});
    });

test('a window on every workspace has no workspace index', () => {
    const w = describeWindow({get_workspace: () => ({index: () => 0}),
        is_on_all_workspaces: () => true});
    assert.equal(w.workspace, null);
    assert.equal(w.sticky, true);
});

test('a window on a secondary screen is not taken as sticky', () => {
    // Workspaces on the primary screen only: Mutter shows the window on
    // every workspace without the window asking for it.
    const w = describeWindow({get_workspace: () => null,
        is_on_all_workspaces: () => true,
        is_always_on_all_workspaces: () => true});
    assert.equal(w.workspace, null);
    assert.equal(w.sticky, false);
});

test('ptyxis and kgx have a tab command of their own', () => {
    assert.deepEqual(buildTabArgv({terminal: 'ptyxis', cwd: '/srv/a b'}),
        ['ptyxis', '--tab', '--working-directory=/srv/a b']);
    assert.deepEqual(buildTabArgv({terminal: 'kgx', cwd: '/srv/a b'}),
        ['kgx', '--tab', '--working-directory=/srv/a b']);
    for (const t of ['gnome-terminal', 'xterm'])
        assert.equal(buildTabArgv({terminal: t, cwd: '/x'}), null, t);
});
