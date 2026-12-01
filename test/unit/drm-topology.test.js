// lib/drm-topology.js: DRM connector names, EDID identities, the monitor
// to connector match and the pci.ids lookup. Every id below is invented.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gpuLabel, kernelToMutterConnector, matchConnector,
    parseConnectorDir, parseEdidIds, parseUevent, pciIdOf, pciIdsLookup}
    from '../../lib/drm-topology.js';
import {edid} from './terminal-fixtures.js';

test('connector directories split into card and kernel name', () => {
    assert.deepEqual(parseConnectorDir('card1-HDMI-A-1'),
        {card: 'card1', kernelConn: 'HDMI-A-1'});
    assert.deepEqual(parseConnectorDir('card0-eDP-1'),
        {card: 'card0', kernelConn: 'eDP-1'});
    for (const other of ['card1', 'renderD128', 'version', ''])
        assert.equal(parseConnectorDir(other), null, other);
});

test('Mutter spells HDMI-A as HDMI, the others alike', () => {
    assert.equal(kernelToMutterConnector('HDMI-A-1'), 'HDMI-1');
    assert.equal(kernelToMutterConnector('DP-2'), 'DP-2');
    assert.equal(kernelToMutterConnector('eDP-1'), 'eDP-1');
    assert.equal(kernelToMutterConnector('DVI-D-1'), 'DVI-D-1');
    assert.equal(kernelToMutterConnector('Unknown-1'), 'None-1');
});

test('EDID ids are written as Mutter writes them', () => {
    assert.deepEqual(parseEdidIds(edid({vendor: 'TST', product: 0x0abc,
        serial: 0x01020304})), {vendor: 'TST', product: '0x0abc',
        serial: '0x01020304', name: '', serialText: ''});
});

test('EDID descriptors give the monitor name and serial text', () => {
    const ids = parseEdidIds(edid({descriptors: [
        {tag: 0xfc, text: 'Demo 27'}, {tag: 0xff, text: 'SN0001'}]}));
    assert.equal(ids.name, 'Demo 27');
    assert.equal(ids.serialText, 'SN0001');
});

test('a short or headerless EDID is no identity', () => {
    assert.equal(parseEdidIds(new Uint8Array(64)), null);
    assert.equal(parseEdidIds(new Uint8Array(128)), null);
    assert.equal(parseEdidIds(null), null);
});

const conn = (card, kernelConn, ids = null, status = 'connected') =>
    ({card, kernelConn, status, enabled: 'enabled', edid: ids});

test('the EDID match wins over the name', () => {
    const ids = parseEdidIds(edid({vendor: 'TST', product: 0x0001}));
    const list = [conn('card0', 'DP-1'), conn('card1', 'DP-3', ids)];
    const r = matchConnector({connector: 'DP-1', vendor: 'TST',
        product: '0x0001', serial: '0x00000000'}, list);
    assert.equal(r.match, 'edid');
    assert.equal(r.connector.card, 'card1');
});

test('Mutter may name the monitor by its EDID name and serial text', () => {
    const ids = parseEdidIds(edid({vendor: 'TST', descriptors: [
        {tag: 0xfc, text: 'Demo 27'}, {tag: 0xff, text: 'SN0001'}]}));
    const r = matchConnector({connector: 'HDMI-1', vendor: 'TST',
        product: 'Demo 27', serial: 'SN0001'}, [conn('card2', 'HDMI-A-1', ids)]);
    assert.equal(r.match, 'edid');
});

test('without an EDID match, the name decides, HDMI-A renamed', () => {
    const r = matchConnector({connector: 'HDMI-1'},
        [conn('card0', 'HDMI-A-1'), conn('card0', 'DP-1')]);
    assert.deepEqual(r, {match: 'name', connector: conn('card0', 'HDMI-A-1')});
});

test('a disconnected connector never matches', () => {
    const r = matchConnector({connector: 'DP-1'},
        [conn('card0', 'DP-1', null, 'disconnected')]);
    assert.equal(r.match, 'none');
});

test('one name on two cards is ambiguous', () => {
    const r = matchConnector({connector: 'DP-1'},
        [conn('card0', 'DP-1'), conn('card1', 'DP-1')]);
    assert.deepEqual(r, {match: 'ambiguous', connector: null});
});

test('one EDID on two cards is narrowed by the connector name', () => {
    // Two monitors of one model, serial left at zero, on two GPUs.
    const ids = parseEdidIds(edid({vendor: 'TST', product: 0x0001}));
    const list = [conn('card0', 'DP-1', ids), conn('card1', 'HDMI-A-1', ids)];
    const mon = {vendor: 'TST', product: '0x0001', serial: '0x00000000'};
    assert.deepEqual(matchConnector({...mon, connector: 'HDMI-1'}, list),
        {match: 'edid', connector: list[1]});
    assert.deepEqual(matchConnector({...mon, connector: 'DP-1'}, list),
        {match: 'edid', connector: list[0]});
    // A name that narrows nothing leaves the EDID match ambiguous.
    assert.deepEqual(matchConnector({...mon, connector: 'DP-9'}, list),
        {match: 'ambiguous', connector: null});
});

const PCI_IDS = [
    '# comment line',
    'abcc  Other Vendor',
    '\t0101  Other GPU',
    'abcd  Example Graphics Inc.',
    '\t0100  Example GPU 100',
    '\t\tabcd 0001  Example GPU 100 board',
    '\t0101  Example GPU 101 [Mobile]',
    'abce  Next Vendor',
    '\t0102  Not ours',
].join('\n');

test('pci.ids gives the vendor and device names', () => {
    assert.deepEqual(pciIdsLookup(PCI_IDS, 'ABCD', '0101'),
        {vendorName: 'Example Graphics Inc.',
            deviceName: 'Example GPU 101 [Mobile]'});
});

test('an unknown device keeps the vendor; the lookup stops at the next '
    + 'vendor', () => {
    assert.deepEqual(pciIdsLookup(PCI_IDS, 'abcd', '0102'),
        {vendorName: 'Example Graphics Inc.', deviceName: null});
    assert.deepEqual(pciIdsLookup(PCI_IDS, 'ffff', '0100'),
        {vendorName: null, deviceName: null});
    assert.deepEqual(pciIdsLookup(null, 'abcd', '0100'),
        {vendorName: null, deviceName: null});
});

test('uevent lines and the PCI id they carry', () => {
    const ev = parseUevent('DRIVER=exgpu\nPCI_ID=ABCD:0100\n'
        + 'PCI_SLOT_NAME=0000:00:02.0\n');
    assert.equal(ev.DRIVER, 'exgpu');
    assert.deepEqual(pciIdOf(ev), {vendor: 'abcd', device: '0100'});
    // A USB display adapter has a driver and no PCI id.
    assert.equal(pciIdOf(parseUevent('DRIVER=exusb\n')), null);
});

test('the GPU label: name, then driver and slot', () => {
    assert.equal(gpuLabel({card: 'card1', driver: 'exgpu',
        slot: '0000:00:02.0', pciId: {vendor: 'abcd', device: '0100'},
        deviceName: 'Example GPU 100'}),
    'Example GPU 100 (exgpu, 0000:00:02.0)');
    assert.equal(gpuLabel({card: 'card1', driver: 'exgpu', slot: null,
        pciId: {vendor: 'abcd', device: '0100'}}), 'PCI abcd:0100 (exgpu)');
    assert.equal(gpuLabel({card: 'card3', driver: 'exusb'}),
        'card3 (exusb)');
    assert.equal(gpuLabel(null), '');
});
