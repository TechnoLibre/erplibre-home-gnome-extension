import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {trackDialog, closeOpenDialogs, openDialogCount}
    from '../../ui/open-dialogs.js';

/** A dialog that records its close and fires its 'destroy' handlers. */
function dialog({throws = false} = {}) {
    const handlers = [];
    return {
        closed: 0,
        connect(signal, cb) { handlers.push({signal, cb}); return 1; },
        close() {
            this.closed++;
            if (throws) throw new Error('disposed');
        },
        destroy() {
            for (const h of handlers.filter(x => x.signal === 'destroy'))
                h.cb(this);
        },
    };
}

beforeEach(() => closeOpenDialogs());

test('trackDialog returns the dialog and counts it as open', () => {
    const d = dialog();
    assert.equal(trackDialog(d), d);
    assert.equal(openDialogCount(), 1);
});

test('a destroyed dialog leaves the set and is not closed again', () => {
    const gone = dialog();
    const open = dialog();
    trackDialog(gone);
    trackDialog(open);
    gone.destroy();
    assert.equal(openDialogCount(), 1);
    assert.equal(closeOpenDialogs(), 1);
    assert.equal(gone.closed, 0);
    assert.equal(open.closed, 1);
});

test('closeOpenDialogs closes them all, a throwing one included', () => {
    const a = trackDialog(dialog({throws: true}));
    const b = trackDialog(dialog());
    assert.equal(closeOpenDialogs(), 2);
    assert.equal(a.closed, 1);
    assert.equal(b.closed, 1);
    assert.equal(openDialogCount(), 0);
    assert.equal(closeOpenDialogs(), 0);
});
