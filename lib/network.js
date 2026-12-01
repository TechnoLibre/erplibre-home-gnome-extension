/**
 * Network scan helpers. Pure parsers + GJS subprocess dispatcher.
 */

export function parseNmapOG(text) {
    if (typeof text !== 'string' || text === '') return [];
    const seen = new Map();
    for (const line of text.split('\n')) {
        if (!line.startsWith('Host:')) continue;
        const ipMatch = line.match(/^Host:\s+(\S+)/);
        if (!ipMatch) continue;
        const ip = ipMatch[1];
        if (line.includes('Ports:') && /22\/open\/tcp/.test(line)) {
            seen.set(ip, {ip, port22: true});
        } else if (line.includes('Status: Up') && !seen.has(ip)) {
            seen.set(ip, {ip, port22: false});
        }
    }
    return [...seen.values()].filter(h => h.port22);
}

export function deriveCidrFromIpRoute(jsonText) {
    let arr;
    try { arr = JSON.parse(jsonText); }
    catch (_e) { return null; }
    if (!Array.isArray(arr)) return null;
    const def = arr.find(r => r?.dst === 'default');
    if (!def) return null;
    const subnet = arr.find(
        r => r?.dev === def.dev && r?.dst && r.dst.includes('/'));
    return subnet?.dst || null;
}

/**
 * True for an IPv4 range written a.b.c.d/n: four octets of 0 to 255 and
 * a prefix length of 0 to 32, nothing around them.
 */
export function isValidCidrV4(cidr) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/
        .exec(String(cidr ?? ''));
    if (!m) return false;
    return m.slice(1, 5).every(o => Number(o) <= 255) && Number(m[5]) <= 32;
}

/** Longest scan of one range before it is stopped (SCAN_TIMEOUT_MS). */
export const SCAN_TIMEOUT_MS = 30 * 1000;

/**
 * GJS-only — calls `onExpire` once SCAN_TIMEOUT_MS have passed; returns
 * the function that removes the timer, to call once the scan is over.
 */
async function scanDeadline(onExpire) {
    const {default: GLib} = await import('gi://GLib');
    let id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SCAN_TIMEOUT_MS, () => {
        id = 0;
        onExpire();
        return GLib.SOURCE_REMOVE;
    });
    return () => {
        if (id) GLib.source_remove(id);
        id = 0;
    };
}

export function expandCidrV4Slash24(cidr) {
    const m = /^(\d+)\.(\d+)\.(\d+)\.\d+\/24$/.exec(cidr);
    if (!m) throw new Error('expandCidrV4Slash24: only /24 is supported');
    const out = [];
    for (let i = 0; i < 256; i++) out.push(`${m[1]}.${m[2]}.${m[3]}.${i}`);
    return out;
}

/**
 * GJS-only — auto-detect a /24 CIDR via `ip -4 -j route`. Returns null
 * if auto-detection failed.
 */
export async function autoDetectCidrGjs() {
    const {default: GLib} = await import('gi://GLib');
    const [, stdout] = GLib.spawn_command_line_sync('ip -4 -j route');
    return deriveCidrFromIpRoute(
        new TextDecoder().decode(stdout || new Uint8Array()));
}

/**
 * GJS-only — run nmap -p22 --open -oG - on cidr. Resolves to {hosts,
 * error, timedOut}. Past SCAN_TIMEOUT_MS nmap is killed and `timedOut`
 * set; the hosts it had printed are kept. A cancelled scan kills nmap
 * too: cancelling only stops the wait.
 */
export async function scanNmapGjs(cidr, cancellable) {
    const {default: Gio} = await import('gi://Gio');
    let proc = null;
    let timedOut = false;
    const clear = await scanDeadline(() => {
        timedOut = true;
        proc?.force_exit();
    });
    const result = await new Promise(resolve => {
        try {
            proc = Gio.Subprocess.new(
                ['nmap', '-p22', '--open', '-oG', '-', cidr],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, cancellable || null, (p, res) => {
                try {
                    const [, stdout] = p.communicate_utf8_finish(res);
                    resolve({hosts: parseNmapOG(stdout), error: null});
                } catch (e) {
                    if (cancellable?.is_cancelled()) p.force_exit();
                    resolve({hosts: [], error: e.message});
                }
            });
        } catch (e) {
            resolve({hosts: [], error: e.message});
        }
    });
    clear();
    return {...result, timedOut};
}

/**
 * GJS-only fallback when nmap is missing: nc -z -w1 IP 22 over the /24,
 * one address after the other. Resolves to {hosts, error, timedOut}; each
 * host carries `latencyMs`, the time its port 22 took to answer. A range
 * other than a /24 gives an error and no probe. Past SCAN_TIMEOUT_MS the
 * probe running is killed, `timedOut` set and the hosts found kept.
 */
export async function scanNcGjs(cidr, cancellable) {
    let ips;
    try {
        ips = expandCidrV4Slash24(cidr);
    } catch (e) {
        return {hosts: [], error: e.message, timedOut: false};
    }
    const {default: Gio} = await import('gi://Gio');
    const {default: GLib} = await import('gi://GLib');
    const hosts = [];
    let proc = null;
    let timedOut = false;
    const clear = await scanDeadline(() => {
        timedOut = true;
        proc?.force_exit();
    });
    for (const ip of ips) {
        if (timedOut || cancellable?.is_cancelled?.()) break;
        const start = GLib.get_monotonic_time();
        const ok = await new Promise(resolve => {
            try {
                proc = Gio.Subprocess.new(
                    ['nc', '-z', '-w1', ip, '22'],
                    Gio.SubprocessFlags.NONE);
                proc.wait_async(null, () => resolve(proc.get_successful()));
            } catch (_e) { resolve(false); }
        });
        if (ok) {
            hosts.push({ip, port22: true, latencyMs:
                Math.round((GLib.get_monotonic_time() - start) / 1000)});
        }
    }
    clear();
    return {hosts, error: null, timedOut};
}

/**
 * GJS-only — best-effort reverse DNS via getent hosts.
 */
export async function reverseDnsGjs(ip) {
    const {default: GLib} = await import('gi://GLib');
    try {
        const [, stdout] = GLib.spawn_command_line_sync(`getent hosts ${ip}`);
        const text = new TextDecoder()
            .decode(stdout || new Uint8Array()).trim();
        const parts = text.split(/\s+/);
        return parts.length >= 2 ? parts[1] : '';
    } catch (_e) { return ''; }
}
