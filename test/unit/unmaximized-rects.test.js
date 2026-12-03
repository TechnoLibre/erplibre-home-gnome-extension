import {test} from 'node:test';
import assert from 'node:assert/strict';
import {UnmaximizedRects} from '../../lib/unmaximized-rects.js';

/** An object whose connect/disconnect keep the handlers by signal. */
function emitter(obj) {
    const handlers = new Map();
    let next = 1;
    obj.handlers = handlers;
    obj.connect = (signal, cb) => {
        handlers.set(next, [signal, cb]);
        return next++;
    };
    obj.disconnect = id => { handlers.delete(id); };
    obj.emit = (signal, ...args) => {
        for (const [s, cb] of [...handlers.values()])
            if (s === signal) cb(obj, ...args);
    };
    return obj;
}

/** A Meta.Window with a frame, maximize flags and a fullscreen state. */
function metaWindow(rect, flags = 0) {
    return emitter({rect: {...rect}, flags, fullscreen: false,
        get_frame_rect() { return {...this.rect}; },
        get_maximize_flags() { return this.flags; },
        is_fullscreen() { return this.fullscreen; }});
}

const R = (x, y, width, height) => ({x, y, width, height});

test('the last frame out of the maximized state is the one kept', () => {
    const w = metaWindow(R(10, 20, 640, 480));
    const display = emitter({});
    const rects = new UnmaximizedRects(display, () => [w]);
    rects.start();
    assert.deepEqual(rects.get(w), {x: 10, y: 20, w: 640, h: 480});
    w.rect = R(30, 40, 800, 600);
    w.emit('size-changed');
    assert.deepEqual(rects.get(w), {x: 30, y: 40, w: 800, h: 600});
    // Maximized: its frame changes, the kept one does not.
    w.flags = 3;
    w.rect = R(0, 0, 1920, 1080);
    w.emit('size-changed');
    w.emit('position-changed');
    assert.deepEqual(rects.get(w), {x: 30, y: 40, w: 800, h: 600});
    // Nor while tiled (maximized one way) or fullscreen.
    w.flags = 2;
    w.rect = R(0, 0, 960, 1080);
    w.emit('size-changed');
    w.flags = 0;
    w.fullscreen = true;
    w.emit('size-changed');
    assert.deepEqual(rects.get(w), {x: 30, y: 40, w: 800, h: 600});
});

test('a window maximized from the start has no frame until it leaves', () => {
    const display = emitter({});
    const rects = new UnmaximizedRects(display, () => []);
    rects.start();
    const w = metaWindow(R(0, 0, 1920, 1080), 3);
    display.emit('window-created', w);
    assert.equal(rects.get(w), null);
    w.flags = 0;
    w.rect = R(5, 5, 500, 400);
    w.emit('size-changed');
    assert.deepEqual(rects.get(w), {x: 5, y: 5, w: 500, h: 400});
    // A frame without a size is not one.
    w.rect = R(5, 5, 0, 0);
    w.emit('size-changed');
    assert.deepEqual(rects.get(w), {x: 5, y: 5, w: 500, h: 400});
});

test('a window gone is forgotten, stop disconnects everything', () => {
    const a = metaWindow(R(1, 1, 100, 100));
    const b = metaWindow(R(2, 2, 200, 200));
    const display = emitter({});
    const rects = new UnmaximizedRects(display, () => [a, b]);
    rects.start();
    rects.start();
    assert.equal(display.handlers.size, 1);
    assert.equal(a.handlers.size, 3);
    a.emit('unmanaged');
    assert.equal(rects.get(a), null);
    assert.equal(a.handlers.size, 0);
    rects.stop();
    assert.equal(display.handlers.size, 0);
    assert.equal(b.handlers.size, 0);
    assert.equal(rects.get(b), null);
});

test('a window whose getters throw is followed without a frame', () => {
    const w = emitter({get_frame_rect: () => { throw new Error('demo'); },
        get_maximize_flags: () => 0});
    const rects = new UnmaximizedRects(emitter({}), () => {
        throw new Error('demo');
    });
    rects.start();
    rects._watch(w);
    assert.equal(rects.get(w), null);
    rects.stop();
});

/** metaWindow on monitor `monitor` of `areas` (index -> work area). */
function onMonitor(rect, flags, areas, monitor) {
    const w = metaWindow(rect, flags);
    w.monitor = monitor;
    w.get_monitor = () => w.monitor;
    w.get_work_area_current_monitor = () => areas[w.monitor] ?? null;
    return w;
}

test('a maximized window moved to another monitor keeps its place there',
    () => {
        const areas = [R(0, 32, 1920, 1048), R(1920, 0, 2560, 1440)];
        const w = onMonitor(R(100, 132, 800, 600), 0, areas, 0);
        const rects = new UnmaximizedRects(emitter({}), () => [w]);
        rects.start();
        w.flags = 3;
        w.rect = R(0, 32, 1920, 1048);
        w.emit('size-changed');
        // Moved maximized to the second monitor: the frame follows it,
        // at the same offset from the work area's origin.
        w.monitor = 1;
        w.rect = R(1920, 0, 2560, 1440);
        w.emit('position-changed');
        assert.deepEqual(rects.get(w), {x: 2020, y: 100, w: 800, h: 600});
        // A monitor whose work area cannot be read drops the frame.
        w.monitor = 2;
        w.emit('position-changed');
        assert.equal(rects.get(w), null);
        // Out of the maximized state, the frame is seen again.
        w.flags = 0;
        w.monitor = 1;
        w.rect = R(2000, 50, 700, 500);
        w.emit('size-changed');
        assert.deepEqual(rects.get(w), {x: 2000, y: 50, w: 700, h: 500});
    });
