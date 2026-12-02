import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tileBox, keepInside, TilePlacement, focusedWindowRect, SETTLE_MS,
    MAX_REAPPLY} from '../../lib/tile-window.js';
import {mutterWindow} from './gjs-fake.js';

const Meta = {MaximizeFlags: {HORIZONTAL: 1, VERTICAL: 2, BOTH: 3}};
const WA = {x: 0, y: 32, width: 1920, height: 1048};

/**
 * GLib's sources, run by hand: `sources` holds {id, ms, fn, removed};
 * idle_add is a source of ms -1. `stale` records the ids removed that
 * GLib no longer knows (fired or removed before), for which it logs a
 * critical.
 */
function fakeGLib() {
    let next = 0;
    const sources = [];
    const stale = [];
    const add = (ms, fn) => {
        sources.push({id: ++next, ms, fn, removed: false});
        return next;
    };
    return {
        sources,
        stale,
        PRIORITY_DEFAULT: 0,
        SOURCE_REMOVE: false,
        timeout_add: (_p, ms, fn) => add(ms, fn),
        idle_add: (_p, fn) => add(-1, fn),
        source_remove: id => {
            const s = sources.find(x => x.id === id);
            if (!s || s.removed) stale.push(id);
            if (s) s.removed = true;
        },
        /** Runs the live sources of `ms` once, in order. */
        fire(ms) {
            for (const s of sources.filter(x => x.ms === ms && !x.removed)) {
                s.removed = true;
                s.fn();
            }
        },
        live: () => sources.filter(x => !x.removed),
    };
}

function place(win, box, workArea = WA) {
    const GLib = fakeGLib();
    const reasons = [];
    const p = new TilePlacement(win, box, workArea, {Meta, GLib},
        reason => reasons.push(reason));
    p.start();
    return {p, GLib, done: () => reasons.length, reasons};
}

/**
 * Every source the placement left, fired in time order, until none is
 * live: a last check that applies the box again adds one more.
 */
function settleAll(GLib) {
    for (let round = 0; round < 10 && GLib.live().length; round++) {
        GLib.fire(-1);
        for (const ms of SETTLE_MS) {
            GLib.fire(ms);
            GLib.fire(-1);
        }
    }
}

// ---------------------------------------------------------------- tileBox

test('tileBox gives the box of the picked cells', () => {
    assert.deepEqual(tileBox(WA, 2, 2, 1, 0, 1, 1),
        {x: 960, y: 32, width: 960, height: 1048});
    assert.deepEqual(tileBox(WA, 4, 2, 0, 0, 0, 0),
        {x: 0, y: 32, width: 480, height: 524});
});

test('tileBox takes the corners in either order', () => {
    assert.deepEqual(tileBox(WA, 5, 3, 3, 2, 1, 0),
        tileBox(WA, 5, 3, 1, 0, 3, 2));
});

test('tileBox shares the edge of adjacent boxes and ends on the area', () => {
    // 1048 / 3 rows is not whole: the boxes of rows 0 and 1 meet.
    const top = tileBox(WA, 1, 3, 0, 0, 0, 0);
    const mid = tileBox(WA, 1, 3, 0, 1, 0, 1);
    const low = tileBox(WA, 1, 3, 0, 2, 0, 2);
    assert.equal(top.y + top.height, mid.y);
    assert.equal(mid.y + mid.height, low.y);
    assert.equal(low.y + low.height, WA.y + WA.height);
    // Seven columns over 1920 px: every edge meets the next.
    for (let c = 0; c < 6; c++) {
        const a = tileBox(WA, 7, 1, c, 0, c, 0);
        const b = tileBox(WA, 7, 1, c + 1, 0, c + 1, 0);
        assert.equal(a.x + a.width, b.x, `column ${c}`);
    }
});

test('tileBox clamps a corner outside the grid to its last cell', () => {
    // A touch point of a 4x2 deck arrives as key 8 or 9: row 2.
    assert.deepEqual(tileBox(WA, 4, 2, 0, 0, 1, 2),
        tileBox(WA, 4, 2, 0, 0, 1, 1));
    assert.deepEqual(tileBox(WA, 4, 2, -3, -1, 9, 9),
        {x: 0, y: 32, width: 1920, height: 1048});
});

test('tileBox refuses a grid without a cell and what is not an integer',
    () => {
        for (const args of [[0, 2, 0, 0, 0, 0], [4, 0, 0, 0, 0, 0],
            [-1, 2, 0, 0, 0, 0], [4, 2, 0.5, 0, 1, 1],
            [4, 2, 0, 0, NaN, 1], [4, 2, '0', 0, 1, 1]])
            assert.equal(tileBox(WA, ...args), null, JSON.stringify(args));
    });

// ------------------------------------------------------------- keepInside

test('keepInside moves a rect past the right and bottom edges back', () => {
    assert.deepEqual(keepInside({x: 1680, y: 556, width: 400, height: 600},
        WA), {x: 1520, y: 480});
    assert.deepEqual(keepInside({x: 10, y: 40, width: 400, height: 600}, WA),
        {x: 10, y: 40});
    // Larger than the area: its top-left edge on the area's.
    assert.deepEqual(keepInside({x: 50, y: 50, width: 3000, height: 2000},
        WA), {x: 0, y: 32});
});

// --------------------------------------------------------- TilePlacement

test('a window that fits ends on its box', () => {
    const win = mutterWindow();
    const box = tileBox(WA, 4, 2, 2, 1, 3, 1);
    const {GLib, done, reasons} = place(win, box);
    assert.deepEqual(win.rect, box);
    settleAll(GLib);
    assert.deepEqual(win.rect, box);
    assert.equal(done(), 1);
    assert.deepEqual(reasons, ['settled']);
    assert.deepEqual(GLib.live(), []);
    assert.deepEqual(GLib.stale, []);
    assert.equal(win.handlers.size, 0);
});

test('a window larger than its box stays inside the work area', () => {
    // A cell of an 8x4 grid is 240 px wide; the client needs 360 px.
    const win = mutterWindow({minWidth: 360, minHeight: 300});
    const box = tileBox(WA, 8, 4, 7, 3, 7, 3);
    const {GLib} = place(win, box);
    settleAll(GLib);
    assert.deepEqual(win.rect, {x: 1560, y: 780, width: 360, height: 300});
    assert.deepEqual(GLib.stale, []);
});

test('a window its client keeps larger moves inside once, no back and forth',
    () => {
        const win = mutterWindow({minWidth: 360, minHeight: 300});
        const box = tileBox(WA, 8, 4, 7, 3, 7, 3);
        const {GLib} = place(win, box);
        settleAll(GLib);
        // Every move after the first application: the box's position is
        // never asked again once the window went inside the work area.
        const moves = win.calls.filter(c => c[0] === 'move_frame')
            .map(c => `${c[2]},${c[3]}`);
        const inside = moves.indexOf('1560,780');
        assert.ok(inside > 0, moves.join(' '));
        assert.ok(!moves.slice(inside).includes(`${box.x},${box.y}`),
            moves.join(' '));
        const resizes = win.calls.filter(c => c[0] === 'move_resize_frame');
        assert.ok(resizes.length <= 2, resizes.length);
    });

test('a resize the client acknowledges later is checked, not guessed',
    () => {
        // Leaving fullscreen: the old frame covers the whole monitor,
        // above the work area; the box's resize waits for the client.
        const win = mutterWindow({fullscreen: true, deferResize: true,
            rect: {x: 0, y: 0, width: 1920, height: 1080},
            saved: {x: 0, y: 0, width: 1920, height: 1080}});
        const box = tileBox(WA, 2, 1, 1, 0, 1, 0);
        const {GLib} = place(win, box);
        win.ack();
        settleAll(GLib);
        assert.deepEqual(win.rect, box);
        assert.deepEqual(GLib.stale, []);
    });

test('a last check that applies the box again is followed by one more',
    () => {
        const win = mutterWindow({flags: 3, lateRestore: true,
            rect: {...WA}});
        const box = tileBox(WA, 2, 2, 0, 0, 0, 0);
        const {GLib, done} = place(win, box);
        GLib.fire(SETTLE_MS[0]);
        // The restore lands just before the last check, ahead of the
        // idle check its size change queued.
        win.ack();
        GLib.fire(SETTLE_MS[SETTLE_MS.length - 1]);
        assert.deepEqual(win.rect, box);
        assert.equal(done(), 0);
        settleAll(GLib);
        assert.deepEqual(win.rect, box);
        assert.equal(done(), 1);
        assert.deepEqual(GLib.live(), []);
        assert.deepEqual(GLib.stale, []);
    });

test('a fullscreen window leaves fullscreen and takes its box', () => {
    const win = mutterWindow({fullscreen: true,
        rect: {x: 0, y: 0, width: 1920, height: 1080}});
    const box = tileBox(WA, 2, 1, 0, 0, 0, 0);
    place(win, box);
    assert.deepEqual(win.calls[0], ['unmake_fullscreen']);
    assert.deepEqual(win.rect, box);
});

test('a maximized window whose restore arrives late ends on its box', () => {
    const win = mutterWindow({flags: 3, lateRestore: true,
        rect: {...WA}});
    const box = tileBox(WA, 2, 1, 1, 0, 1, 0);
    const {GLib} = place(win, box);
    assert.deepEqual(win.calls[0], ['unmaximize']);
    assert.deepEqual(win.rect, box);
    // The client acknowledges the restored size after the box's.
    win.ack();
    assert.deepEqual(win.rect, {x: 300, y: 200, width: 1000, height: 700});
    // The size change queues a check, which applies the box again.
    GLib.fire(-1);
    assert.deepEqual(win.rect, box);
    settleAll(GLib);
    assert.deepEqual(win.rect, box);
});

test('a window that is not maximized is not unmaximized', () => {
    const win = mutterWindow();
    place(win, tileBox(WA, 2, 2, 0, 0, 0, 0));
    assert.ok(!win.calls.some(c => c[0] === 'unmaximize'
        || c[0] === 'unmake_fullscreen'));
});

test('the box is applied again at most MAX_REAPPLY times', () => {
    const win = mutterWindow({minWidth: 1000});
    const box = tileBox(WA, 4, 1, 3, 0, 3, 0);
    const {GLib} = place(win, box);
    settleAll(GLib);
    const resizes = win.calls.filter(c => c[0] === 'move_resize_frame');
    assert.ok(resizes.length <= 1 + MAX_REAPPLY, resizes.length);
    assert.deepEqual(win.rect, {x: 920, y: 32, width: 1000, height: 1048});
});

test('a window gone ends the placement without touching it', () => {
    const win = mutterWindow();
    const {GLib, done, reasons} = place(win, tileBox(WA, 2, 2, 0, 0, 0, 0));
    win.alive = false;
    const before = win.calls.length;
    GLib.fire(SETTLE_MS[0]);
    assert.equal(win.calls.length, before);
    assert.equal(done(), 1);
    assert.deepEqual(reasons, ['gone']);
    assert.deepEqual(GLib.live(), []);
});

test('cancel releases the signal and the sources once', () => {
    const win = mutterWindow();
    const {p, GLib, done, reasons} = place(win,
        tileBox(WA, 2, 2, 0, 0, 0, 0));
    assert.equal(win.handlers.size, 1);
    p.cancel();
    p.cancel();
    assert.equal(done(), 1);
    assert.deepEqual(reasons, ['cancelled']);
    assert.equal(win.handlers.size, 0);
    assert.deepEqual(GLib.live(), []);
});

// ------------------------------------------------------ focusedWindowRect

test('focusedWindowRect answers the frame and its monitor work area', () => {
    const win = mutterWindow({rect: {x: 10, y: 40, width: 640, height: 480},
        flags: 2});
    assert.deepEqual(focusedWindowRect(win), {
        ok: true, id: '42',
        window: {x: 10, y: 40, width: 640, height: 480},
        workArea: {x: 0, y: 32, width: 1920, height: 1048},
        monitor: 1, maximized: 2, fullscreen: false,
    });
});

test('focusedWindowRect answers ok false without a window or on a throw',
    () => {
        assert.deepEqual(focusedWindowRect(null), {ok: false});
        const win = mutterWindow();
        win.get_frame_rect = () => { throw new Error('gone'); };
        assert.deepEqual(focusedWindowRect(win), {ok: false});
    });
