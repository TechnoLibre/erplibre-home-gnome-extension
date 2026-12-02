// lib/monitor-info.js on plain fakes of Mutter's monitor manager.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {describeMonitor, monitorManagerOf, monitorsFromCount,
    monitorsFromManager} from '../../lib/monitor-info.js';

const monitor = (connector, extra = {}) => ({
    get_connector: () => connector,
    get_vendor: () => 'TST',
    get_product: () => '0x0001',
    get_serial: () => '0x00000000',
    get_display_name: () => `Demo ${connector}`,
    is_builtin: () => connector.startsWith('eDP'),
    ...extra,
});

test('each logical monitor lists its physical monitors, by number', () => {
    const manager = {get_logical_monitors: () => [
        {get_number: () => 1, get_monitors: () => [monitor('HDMI-1'),
            monitor('DP-1')]},
        {get_number: () => 0, get_monitors: () => [monitor('eDP-1')]},
    ]};
    const screens = monitorsFromManager(manager);
    assert.deepEqual(screens.map(s => s.index), [0, 1]);
    assert.deepEqual(screens[0].monitors, [{connector: 'eDP-1',
        vendor: 'TST', product: '0x0001', serial: '0x00000000',
        displayName: 'Demo eDP-1', builtin: true}]);
    assert.deepEqual(screens[1].monitors.map(m => m.connector),
        ['HDMI-1', 'DP-1']);
});

test('a Mutter without a getter gives null for it', () => {
    const m = describeMonitor({get_connector: () => 'DP-2',
        get_display_name: () => { throw new Error('gone'); }});
    assert.deepEqual(m, {connector: 'DP-2', vendor: null, product: null,
        serial: null, displayName: null, builtin: false});
});

test('without get_number, the position stands for the index', () => {
    const screens = monitorsFromManager({get_logical_monitors: () => [
        {get_monitors: () => [monitor('DP-1')]}, {get_monitors: () => null}]});
    assert.deepEqual(screens.map(s => [s.index, s.monitors.length]),
        [[0, 1], [1, 0]]);
});

test('a manager without logical monitors gives none', () => {
    assert.deepEqual(monitorsFromManager({}), []);
    assert.deepEqual(monitorsFromManager(null), []);
    assert.deepEqual(monitorsFromManager({get_logical_monitors: () => 'x'}),
        []);
});

test('the count fallback names the indexes only', () => {
    assert.deepEqual(monitorsFromCount(2),
        [{index: 0, monitors: []}, {index: 1, monitors: []}]);
    assert.deepEqual(monitorsFromCount(undefined), []);
});

test('the manager comes from global.backend, else Meta.MonitorManager',
    () => {
        const fromBackend = {};
        const legacy = {};
        assert.equal(monitorManagerOf(
            {backend: {get_monitor_manager: () => fromBackend}},
            {MonitorManager: {get: () => legacy}}), fromBackend);
        assert.equal(monitorManagerOf({},
            {MonitorManager: {get: () => legacy}}), legacy);
        assert.equal(monitorManagerOf(undefined, undefined), null);
    });
