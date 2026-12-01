import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TRACKER_REASONS, trackerIndicator, trackerStatus, addTrackerTimer}
    from '../../lib/tracker-status.js';

// A Tracker extension as Main.extensionManager.lookup() gives it: `state`
// the Shell's ExtensionState, the indicator under stateObj._indicator.
function tracker({state = 1, timers = [], add = undefined} = {}) {
    const indicator = {_timers: timers};
    if (add !== undefined)
        indicator._addNewTimer = add;
    return {state, stateObj: {_indicator: indicator}};
}

test('an enabled Tracker gives its timers and no reason', () => {
    const ext = tracker({timers: [
        {id: 't1', name: 'Write', running: true, timeElapsed: 12.6},
        {id: 't2', running: 0}]});
    assert.deepEqual(trackerStatus(ext), {ok: true, reason: '', state: 1,
        timers: [
            {id: 't1', name: 'Write', running: true, elapsed: 13},
            {id: 't2', name: '', running: false, elapsed: 0}]});
});

test('each failure has its own reason, never an empty list alone', () => {
    const cases = [
        [null, 'tracker_absent', -1],
        [tracker({state: 2}), 'tracker_disabled', 2],
        [tracker({state: 6}), 'tracker_disabled', 6],
        [tracker({state: 3}), 'tracker_error', 3],
        [tracker({state: 4}), 'tracker_error', 4],
        [{state: 1, stateObj: {}}, 'tracker_api_changed', 1],
        [{state: 1, stateObj: {_indicator: {timers: []}}},
            'tracker_api_changed', 1],
        [{state: 1}, 'tracker_api_changed', 1],
    ];
    for (const [ext, reason, state] of cases) {
        assert.deepEqual(trackerStatus(ext),
            {ok: false, reason, state, timers: []}, reason);
        assert.ok(TRACKER_REASONS.includes(reason));
    }
});

test('a stateObj getter that throws reads as a changed API', () => {
    const ext = {state: 1, get stateObj() { throw new Error('gone'); }};
    assert.equal(trackerIndicator(ext).reason, 'tracker_api_changed');
});

test('adding a timer gives the id of the timer that appeared', () => {
    const timers = [{id: 'old'}];
    const ext = tracker({timers, add: () => timers.push({id: 'new'})});
    const res = addTrackerTimer(ext);
    assert.equal(res.ok, true);
    assert.equal(res.reason, '');
    assert.equal(res.id, 'new');
    assert.equal(res.timer, timers[1]);
});

test('adding fails with the reason of the Tracker state', () => {
    assert.equal(addTrackerTimer(null).reason, 'tracker_absent');
    assert.equal(addTrackerTimer(tracker({state: 2, add: () => {}})).reason,
        'tracker_disabled');
    // No _addNewTimer, one that throws, one that adds nothing.
    for (const add of [undefined, () => { throw new Error('x'); }, () => {}]) {
        assert.deepEqual(addTrackerTimer(tracker({add})),
            {ok: false, reason: 'tracker_api_changed', id: '', timer: null});
    }
});
