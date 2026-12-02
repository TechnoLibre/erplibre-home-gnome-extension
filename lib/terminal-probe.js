/**
 * The reads behind the terminals indicator: the shells of each terminal
 * process, their memory, working directory and foreground command, and
 * the DRM connectors of the GPUs. Every function takes an `io` object, so
 * node tests pass an in-memory one; makeGioIo builds the real one on
 * Gio's asynchronous calls, which keep the Shell's main loop free.
 *
 * `io` is {readText(path), readBytes(path), listDir(path), readLink(path)},
 * each async and resolving to null on any error: a process that exits
 * during the scan, or a file the user may not read, leaves a gap and
 * never fails the probe.
 */

import {descendantsOf, foregroundOf, parseCgroupV2,
    parseMemoryStat, parseStatusAnon, processTable, scopeKind, shellsOf}
    from './proc-reader.js';
import {parseConnectorDir, parseEdidIds, parseUevent, pciIdOf,
    pciIdsLookup} from './drm-topology.js';

/** Reads in flight at once, so one scan does not flood GIO's I/O pool. */
const PARALLEL = 32;

/** `fn` over `items`, at most `limit` at a time; results in input order. */
export async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => {
        while (next < items.length) {
            const i = next++;
            out[i] = await fn(items[i], i);
        }
    };
    await Promise.all(Array.from(
        {length: Math.min(limit, items.length)}, worker));
    return out;
}

/**
 * The `io` of this module on Gio. `cancellable` (a Gio.Cancellable or
 * null) aborts the reads in flight; an aborted read resolves to null.
 */
export function makeGioIo(Gio, cancellable = null) {
    const file = p => Gio.File.new_for_path(p);
    const bytesOf = p => new Promise(resolve => {
        try {
            file(p).load_contents_async(cancellable, (f, res) => {
                try {
                    const [, contents] = f.load_contents_finish(res);
                    resolve(contents);
                } catch (_e) {
                    resolve(null);
                }
            });
        } catch (_e) {
            resolve(null);
        }
    });
    return {
        readBytes: bytesOf,
        async readText(p) {
            const b = await bytesOf(p);
            return b === null ? null : new TextDecoder().decode(b);
        },
        listDir: p => new Promise(resolve => {
            try {
                file(p).enumerate_children_async('standard::name',
                    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, 0,
                    cancellable, (f, res) => {
                        let en;
                        try { en = f.enumerate_children_finish(res); } catch (_e) {
                            resolve(null);
                            return;
                        }
                        const names = [];
                        const step = () => en.next_files_async(256, 0,
                            cancellable, (e, r) => {
                                let batch;
                                try { batch = e.next_files_finish(r); } catch (_e) {
                                    batch = [];
                                }
                                if (!batch || batch.length === 0) {
                                    try { en.close_async(0, null, null); } catch (_e) {}
                                    resolve(names);
                                    return;
                                }
                                for (const info of batch) names.push(info.get_name());
                                step();
                            });
                        step();
                    });
            } catch (_e) {
                resolve(null);
            }
        }),
        readLink: p => new Promise(resolve => {
            try {
                file(p).query_info_async('standard::symlink-target',
                    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, 0,
                    cancellable, (f, res) => {
                        try {
                            resolve(f.query_info_finish(res)
                                .get_symlink_target() || null);
                        } catch (_e) {
                            resolve(null);
                        }
                    });
            } catch (_e) {
                resolve(null);
            }
        }),
    };
}

/** The process table (proc-reader processTable) of every pid in /proc. */
export async function scanProcesses(io, procRoot = '/proc') {
    const names = (await io.listDir(procRoot)) || [];
    const pids = names.filter(n => /^\d+$/.test(n));
    const texts = await mapLimit(pids, PARALLEL,
        pid => io.readText(`${procRoot}/${pid}/stat`));
    return processTable(texts.filter(t => t !== null));
}

/** The RssAnon of each pid in `pids`, in bytes, null where unreadable. */
async function anonBytesOf(io, pids, procRoot) {
    return mapLimit(pids, PARALLEL, async p => {
        const kb = parseStatusAnon(await io.readText(`${procRoot}/${p}/status`));
        return kb === null ? null : kb * 1024;
    });
}

/** Sum of the known values of `list`, null when none is known. */
function sumKnown(list) {
    const known = list.filter(x => x !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

/**
 * The memory of one shell (one tab), its anonymous memory throughout.
 * When the shell sits in a per-tab scope (proc-reader scopeKind), the
 * scope's memory.stat gives it: `bytes` is `anon`, `cacheBytes` is
 * `file` (page cache, tmpfs and shared memory), `approx` false. Otherwise
 * `bytes` is the sum of RssAnon over the shell and its descendants, which
 * counts a page shared since a fork once per process: `approx` true,
 * `cacheBytes` null. null when nothing could be read.
 */
async function tabMemory(io, table, pid, cgroupPath, {procRoot, cgroupRoot}) {
    if (scopeKind(cgroupPath)) {
        const stat = parseMemoryStat(
            await io.readText(`${cgroupRoot}${cgroupPath}/memory.stat`));
        if (stat) {
            return {bytes: stat.anon, cacheBytes: stat.file,
                approx: false, source: 'cgroup'};
        }
    }
    const bytes = sumKnown(
        await anonBytesOf(io, descendantsOf(table, pid), procRoot));
    if (bytes === null) return null;
    return {bytes, cacheBytes: null, approx: true, source: 'proctree'};
}

/**
 * The terminal processes `uiPids` (the pids of the terminal windows) and
 * their shells: [{pid, comm, agents, anonBytes, tabs}], one entry per pid
 * found. Each tab is {pid, ppid, comm, start, cwd, fg, scope, mem}:
 * `start` as proc-reader parseStat, `fg` as foregroundOf, `scope` the
 * cgroup path when it is a per-tab scope, `mem` as tabMemory. `agents`
 * are the pids of the helper processes the terminal starts its shells
 * through (proc-reader shellsOf), which sit in no tab's scope.
 * `anonBytes` is the RssAnon of the terminal process plus that of its
 * agents, the measure of the tabs' `bytes`; all its windows share it.
 */
export async function probeTerminals({uiPids, io, table = null,
    procRoot = '/proc', cgroupRoot = '/sys/fs/cgroup'}) {
    const procs = table ?? await scanProcesses(io, procRoot);
    const roots = {procRoot, cgroupRoot};
    const apps = [];
    for (const uiPid of [...new Set(uiPids)].filter(Number.isInteger)) {
        const ui = procs.get(uiPid);
        if (!ui) continue;
        const {agents, shells} = shellsOf(procs, uiPid);
        const tabs = await mapLimit(shells, 8, async pid => {
            const cg = parseCgroupV2(
                await io.readText(`${procRoot}/${pid}/cgroup`));
            return {
                pid,
                ppid: procs.get(pid)?.ppid ?? null,
                comm: procs.get(pid)?.comm ?? '',
                start: procs.get(pid)?.start ?? null,
                cwd: await io.readLink(`${procRoot}/${pid}/cwd`),
                fg: foregroundOf(procs, pid),
                scope: scopeKind(cg) ? cg : null,
                mem: await tabMemory(io, procs, pid, cg, roots),
            };
        });
        const anon = await anonBytesOf(io, [uiPid, ...agents], procRoot);
        // The process's own figure decides: agents alone are not it.
        const anonBytes = anon[0] === null ? null : sumKnown(anon);
        apps.push({pid: uiPid, comm: ui.comm, agents, anonBytes, tabs});
    }
    return apps;
}

/**
 * Whether `pid` is still the shell the menu showed: same comm, same
 * parent and same start time. A pid freed and reused between the menu and
 * the confirmation starts later, so it fails this even when a new shell
 * of the same terminal holds it, and then receives no signal. `ppid` and
 * `start` left undefined or null are not compared.
 */
export async function isSameProcess(io, pid, {comm, ppid, start},
    procRoot = '/proc') {
    const table = processTable(
        [await io.readText(`${procRoot}/${pid}/stat`)].filter(Boolean));
    const p = table.get(pid);
    if (!p || p.comm !== comm) return false;
    if (ppid !== undefined && ppid !== null && p.ppid !== ppid) return false;
    return start === undefined || start === null || p.start === start;
}

/**
 * The DRM connectors and their cards under `drmRoot`:
 * {connectors: [{card, kernelConn, status, enabled, edid}], cards: {card:
 * {card, driver, slot, pciId}}}. `edid` is parseEdidIds of the
 * connector's edid file, null without a monitor. A card whose device has
 * no PCI id (a USB display adapter) keeps its driver only.
 */
export async function probeDrm(io, drmRoot = '/sys/class/drm') {
    const names = (await io.listDir(drmRoot)) || [];
    const entries = names.map(parseConnectorDir).filter(Boolean);
    const connectors = await mapLimit(entries, 8, async e => {
        const dir = `${drmRoot}/${e.card}-${e.kernelConn}`;
        const status = ((await io.readText(`${dir}/status`)) ?? '').trim();
        const enabled = ((await io.readText(`${dir}/enabled`)) ?? '').trim();
        const edid = status === 'connected'
            ? parseEdidIds(await io.readBytes(`${dir}/edid`)) : null;
        return {...e, status, enabled, edid};
    });
    const cards = {};
    for (const card of new Set(entries.map(e => e.card))) {
        const uevent = parseUevent(
            await io.readText(`${drmRoot}/${card}/device/uevent`));
        cards[card] = {card, driver: uevent.DRIVER || null,
            slot: uevent.PCI_SLOT_NAME || null, pciId: pciIdOf(uevent)};
    }
    return {connectors, cards};
}

/** Places of pci.ids, by distribution. */
export const PCI_IDS_PATHS = ['/usr/share/hwdata/pci.ids',
    '/usr/share/misc/pci.ids', '/usr/share/pci.ids'];

/**
 * Names the PCI ids of `cards` (probeDrm's) from the first readable
 * pci.ids: sets `vendorName` and `deviceName` on each card that has a PCI
 * id. `cache` (a Map 'vvvv:dddd' → names) spares the read when every id
 * is already in it; the file's text is not kept.
 */
export async function namePciCards(io, cards, cache = new Map(),
    paths = PCI_IDS_PATHS) {
    const list = Object.values(cards).filter(c => c.pciId);
    const key = c => `${c.pciId.vendor}:${c.pciId.device}`;
    if (list.some(c => !cache.has(key(c)))) {
        let text = null;
        for (const p of paths) {
            text = await io.readText(p);
            if (text !== null) break;
        }
        for (const c of list) {
            if (!cache.has(key(c)))
                cache.set(key(c), pciIdsLookup(text, c.pciId.vendor,
                    c.pciId.device));
        }
    }
    for (const c of list) Object.assign(c, cache.get(key(c)));
    return cards;
}
