/**
 * Which GPU drives which monitor: the DRM connectors of /sys/class/drm,
 * the EDID they expose, and the PCI names of pci.ids. Pure: every
 * function takes text, bytes or plain objects, so node unit tests drive
 * them with fixtures; lib/terminal-probe.js does the reading.
 *
 * What this gives is the SCANOUT GPU, the one whose connector the
 * monitor is plugged into. On a host with several GPUs a window can be
 * rendered on another one and copied over, which nothing here sees.
 */

/**
 * `card1-HDMI-A-1` → {card: 'card1', kernelConn: 'HDMI-A-1'}; null for a
 * name that is not a connector (`card1`, `renderD128`, `version`).
 */
export function parseConnectorDir(name) {
    const m = /^(card\d+)-(.+)$/.exec(String(name ?? ''));
    return m ? {card: m[1], kernelConn: m[2]} : null;
}

/*
 * Connector type names of the kernel that Mutter spells differently. The
 * other types (DP, eDP, VGA, DVI-D, LVDS, DSI…) carry the same name on
 * both sides.
 */
const MUTTER_TYPE_NAMES = {'HDMI-A': 'HDMI', 'Unknown': 'None',
    'Writeback': 'WRITEBACK'};

/**
 * The name Mutter gives the kernel connector `kernelConn` on Wayland:
 * `HDMI-A-1` → `HDMI-1`; a name whose type is spelled alike is returned
 * as it is. On X11 the names come from XRandR and follow no such rule.
 */
export function kernelToMutterConnector(kernelConn) {
    const m = /^(.*)-(\d+)$/.exec(String(kernelConn ?? ''));
    if (!m) return String(kernelConn ?? '');
    return `${MUTTER_TYPE_NAMES[m[1]] ?? m[1]}-${m[2]}`;
}

function _edidText(bytes, at) {
    let s = '';
    for (let i = at + 5; i < at + 18; i++) {
        const c = bytes[i];
        if (c === 0x0a || c === 0x00) break;
        s += String.fromCharCode(c);
    }
    return s.trim();
}

/**
 * The identity of a monitor from its EDID bytes (a Uint8Array or an array
 * of numbers): {vendor, product, serial, name, serialText}. `vendor` is
 * the three-letter PNP id of bytes 8-9; `product` and `serial` are the
 * codes of bytes 10-15 written as Mutter writes them when the EDID has no
 * name (`0x0791`, `0x00000000`); `name` and `serialText` come from the
 * display descriptors (tags 0xFC and 0xFF), '' when absent. null for
 * fewer than 128 bytes or a missing EDID header.
 */
export function parseEdidIds(bytes) {
    if (!bytes || bytes.length < 128) return null;
    const header = [0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00];
    if (header.some((b, i) => bytes[i] !== b)) return null;
    const raw = (bytes[8] << 8) | bytes[9];
    const letter = n => String.fromCharCode(64 + (n & 0x1f));
    const vendor = letter(raw >> 10) + letter(raw >> 5) + letter(raw);
    const product = bytes[10] | (bytes[11] << 8);
    const serial = (bytes[12] | (bytes[13] << 8) | (bytes[14] << 16)
        | (bytes[15] << 24)) >>> 0;
    let name = '';
    let serialText = '';
    for (const at of [54, 72, 90, 108]) {
        if (bytes[at] !== 0 || bytes[at + 1] !== 0) continue;
        if (bytes[at + 3] === 0xfc) name = _edidText(bytes, at);
        if (bytes[at + 3] === 0xff) serialText = _edidText(bytes, at);
    }
    return {
        vendor,
        product: `0x${product.toString(16).padStart(4, '0')}`,
        serial: `0x${serial.toString(16).padStart(8, '0')}`,
        name,
        serialText,
    };
}

/** KEY=value lines of a sysfs `uevent` file as an object. */
export function parseUevent(text) {
    const out = {};
    for (const line of String(text ?? '').split('\n')) {
        const i = line.indexOf('=');
        if (i > 0) out[line.slice(0, i)] = line.slice(i + 1).trim();
    }
    return out;
}

/**
 * Whether the EDID identity `edid` (parseEdidIds) is the monitor `mon`
 * that Mutter describes ({vendor, product, serial}). Mutter writes the
 * EDID's name and serial text when the EDID has them, the codes
 * otherwise, so either spelling matches.
 */
function _edidMatches(edid, mon) {
    if (!edid || !mon?.vendor || edid.vendor !== mon.vendor) return false;
    const products = [edid.product, edid.name].filter(Boolean);
    if (!products.includes(mon.product)) return false;
    if (!mon.serial) return true;
    return [edid.serial, edid.serialText].filter(Boolean)
        .includes(mon.serial);
}

/**
 * The DRM connector of a monitor. `mon` is {connector, vendor, product,
 * serial} as Mutter reports it; `connectors` the entries of probeDrm
 * ({card, kernelConn, status, enabled, edid}). Only connected connectors
 * count. The EDID identity is tried first, then the name. Two monitors of
 * one model can share an EDID identity (a serial left at zero), so EDID
 * matches spread over several cards are narrowed by the connector name.
 * A result that still points at two cards is ambiguous, since the GPU is
 * then unknown.
 * Returns {match: 'edid'|'name'|'ambiguous'|'none', connector|null}.
 */
export function matchConnector(mon, connectors) {
    const live = (connectors || []).filter(c => c.status === 'connected');
    const cardsOf = list => new Set(list.map(c => c.card)).size;
    const pick = (list, how) => (cardsOf(list) === 1
        ? {match: how, connector: list[0]}
        : {match: 'ambiguous', connector: null});
    const name = String(mon?.connector ?? '');
    const named = c => name !== '' && (c.kernelConn === name
        || kernelToMutterConnector(c.kernelConn) === name);
    const byEdid = live.filter(c => _edidMatches(c.edid, mon));
    if (byEdid.length) {
        const narrowed = cardsOf(byEdid) > 1 ? byEdid.filter(named) : [];
        return pick(narrowed.length ? narrowed : byEdid, 'edid');
    }
    const byName = live.filter(named);
    if (byName.length) return pick(byName, 'name');
    return {match: 'none', connector: null};
}

/**
 * The vendor and device names of a PCI id in the text of pci.ids:
 * {vendorName, deviceName}, either null when absent. Ids are 4 hex
 * digits, compared without case. The file lists each vendor at the start
 * of a line, its devices on the lines below indented by one tab, and
 * their subsystems by two; the scan stops at the next vendor.
 */
export function pciIdsLookup(text, vendor, device) {
    const v = String(vendor ?? '').toLowerCase();
    const d = String(device ?? '').toLowerCase();
    const out = {vendorName: null, deviceName: null};
    if (!/^[0-9a-f]{4}$/.test(v) || typeof text !== 'string') return out;
    const start = text.search(new RegExp(`^${v}  `, 'm'));
    if (start < 0) return out;
    const lines = text.slice(start).split('\n');
    out.vendorName = lines[0].slice(6).trim();
    if (!/^[0-9a-f]{4}$/.test(d)) return out;
    for (const line of lines.slice(1)) {
        if (line === '' || line.startsWith('#')) continue;
        if (!line.startsWith('\t')) break;
        if (line.startsWith('\t\t')) continue;
        if (line.slice(1, 5).toLowerCase() === d) {
            out.deviceName = line.slice(7).trim();
            break;
        }
    }
    return out;
}

/**
 * `PCI_ID=8086:5917` of a uevent as {vendor: '8086', device: '5917'},
 * lowercase; null without a PCI id (a USB display adapter has none).
 */
export function pciIdOf(uevent) {
    const m = /^([0-9a-fA-F]{4}):([0-9a-fA-F]{4})$/
        .exec(String(uevent?.PCI_ID ?? ''));
    return m ? {vendor: m[1].toLowerCase(), device: m[2].toLowerCase()}
        : null;
}

/**
 * The text naming a GPU: the device name of pci.ids when known, else
 * `PCI vvvv:dddd`, else the card; then the driver and the PCI slot in
 * parentheses when known. `gpu` is {card, driver, slot, pciId, deviceName}.
 */
export function gpuLabel(gpu) {
    if (!gpu) return '';
    const name = gpu.deviceName
        || (gpu.pciId ? `PCI ${gpu.pciId.vendor}:${gpu.pciId.device}` : '')
        || gpu.card || '';
    const extra = [gpu.driver, gpu.slot].filter(Boolean).join(', ');
    return extra ? `${name} (${extra})` : name;
}
