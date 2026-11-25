import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {fake} from './gjs-fake.js';
import {requireProgram, resetProgramNotices} from '../../lib/programs.js';

beforeEach(() => {
    fake.reset();
    resetProgramNotices();
});

test('requireProgram finds a program on PATH, notifies nothing', async () => {
    fake.programs = ['mpv'];
    const notes = [];
    assert.equal(await requireProgram('mpv',
        {notify: (...n) => notes.push(n)}), true);
    assert.deepEqual(notes, []);
});

test('a missing program is notified once per session, per name',
    async () => {
        const notes = [];
        const notify = (...n) => notes.push(n);
        for (let i = 0; i < 3; i++) {
            assert.equal(await requireProgram('xdotool',
                {notify, title: 'T', hint: 'install xdotool'}), false);
        }
        assert.equal(await requireProgram('nc', {notify}), false);
        assert.deepEqual(notes, [['T', 'install xdotool'],
            ['ERPLibre Home', 'nc is missing']]);
        resetProgramNotices();
        await requireProgram('xdotool', {notify});
        assert.equal(notes.length, 3, 'a new session notifies again');
    });

test('a throwing notify does not break the probe', async () => {
    assert.equal(await requireProgram('kgx', {notify: () => {
        throw new Error('no tray');
    }}), false);
});
