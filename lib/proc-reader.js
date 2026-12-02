/**
 * Parsers of the procfs and cgroup v2 text files the terminals indicator
 * reads. Pure: each takes the file's text and returns plain values, so
 * node unit tests drive them with fixtures. A text that is not what the
 * kernel writes gives null (or an empty result), never an exception.
 */

/**
 * /proc/<pid>/stat: {pid, comm, state, ppid, pgrp, tpgid, start}. `comm`
 * sits between the first '(' and the LAST ')', and may itself hold spaces
 * and parentheses; the numbered fields follow that last ')'. `tpgid` is
 * the foreground process group of the process's terminal, -1 without one.
 * `start` is field 22, the start time in clock ticks since boot, null when
 * the line stops short of it: with the pid, it names one process, since a
 * reused pid starts later.
 */
export function parseStat(text) {
    if (typeof text !== 'string') return null;
    const open = text.indexOf('(');
    const close = text.lastIndexOf(')');
    if (open < 0 || close < open) return null;
    const pid = parseInt(text.slice(0, open), 10);
    const rest = text.slice(close + 2).trim().split(/\s+/);
    // rest[0] is field 3 (state); ppid, pgrp, session, tty_nr, tpgid follow.
    const ppid = parseInt(rest[1], 10);
    const pgrp = parseInt(rest[2], 10);
    const tpgid = parseInt(rest[5], 10);
    // Field 22 (starttime) is rest[19].
    const start = parseInt(rest[19], 10);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid)) return null;
    return {
        pid,
        comm: text.slice(open + 1, close),
        state: rest[0] ?? '',
        ppid,
        pgrp: Number.isInteger(pgrp) ? pgrp : 0,
        tpgid: Number.isInteger(tpgid) ? tpgid : -1,
        start: Number.isInteger(start) ? start : null,
    };
}

/**
 * RssAnon of /proc/<pid>/status, in KiB, or null (a kernel thread has
 * none). It counts the anonymous pages the process maps, the measure
 * memory.stat's `anon` gives a cgroup; the file pages of VmRSS (shared
 * libraries, fonts, caches mapped by many processes) are left out.
 */
export function parseStatusAnon(text) {
    if (typeof text !== 'string') return null;
    const m = /^RssAnon:\s+(\d+)\s+kB/m.exec(text);
    return m ? parseInt(m[1], 10) : null;
}

/**
 * The cgroup v2 path of /proc/<pid>/cgroup: the path of its `0::` line,
 * or null on a host without the unified hierarchy. The v1 lines of a
 * hybrid host are skipped.
 */
export function parseCgroupV2(text) {
    if (typeof text !== 'string') return null;
    for (const line of text.split('\n')) {
        if (line.startsWith('0::')) {
            const path = line.slice(3).trim();
            return path.startsWith('/') ? path : null;
        }
    }
    return null;
}

/**
 * memory.stat of a cgroup v2 directory: {anon, file} in bytes, a missing
 * `file` being 0; null when `anon` is absent. `anon` is the private memory
 * of the group's processes; `file` is page cache, tmpfs and shared memory
 * included (the kernel's `shmem` line is a part of it, not an addition).
 */
export function parseMemoryStat(text) {
    if (typeof text !== 'string') return null;
    const out = {};
    for (const line of text.split('\n')) {
        const [k, v] = line.trim().split(/\s+/);
        if (k === 'anon' || k === 'file') out[k] = Number(v) || 0;
    }
    if (!('anon' in out)) return null;
    return {anon: out.anon, file: out.file ?? 0};
}

/**
 * The kind of per-tab scope a cgroup path ends with: 'ptyxis' for
 * `ptyxis-spawn-<uuid>.scope`, 'vte' for `vte-spawn-<uuid>.scope` (what
 * VTE gives each child of gnome-terminal and kgx), null for anything
 * else. Only such a scope holds one tab's processes and nothing else, so
 * only its memory.stat measures one tab.
 */
export function scopeKind(path) {
    if (typeof path !== 'string') return null;
    const last = path.split('/').pop();
    if (/^ptyxis-spawn-[0-9a-f-]+\.scope$/.test(last)) return 'ptyxis';
    if (/^vte-spawn-[0-9a-f-]+\.scope$/.test(last)) return 'vte';
    return null;
}

/**
 * Map pid → {pid, ppid, comm, tpgid, …} from the texts of the
 * /proc/<pid>/stat files given; an unreadable or malformed text is
 * skipped.
 */
export function processTable(statTexts) {
    const table = new Map();
    for (const text of statTexts) {
        const st = parseStat(text);
        if (st) table.set(st.pid, st);
    }
    return table;
}

/** Pids of the children of `pid` in `table`, sorted. */
export function childrenOf(table, pid) {
    const out = [];
    for (const p of table.values()) if (p.ppid === pid) out.push(p.pid);
    return out.sort((a, b) => a - b);
}

/**
 * `pid` and all its descendants in `table`, parents before children. A
 * ppid loop, which a pid reused during the scan can make, stops at the
 * first pid seen twice.
 */
export function descendantsOf(table, pid) {
    const out = [];
    const seen = new Set();
    const queue = [pid];
    while (queue.length) {
        const p = queue.shift();
        if (seen.has(p)) continue;
        seen.add(p);
        out.push(p);
        queue.push(...childrenOf(table, p));
    }
    return out;
}

/** Process names the ptyxis UI starts its shells through (comm, 15 chars). */
const AGENT_COMMS = ['ptyxis-agent'];

/**
 * The shells of one terminal process `uiPid`: {agents, shells}, pids.
 * ptyxis starts its shells through a `ptyxis-agent` child; gnome-terminal
 * and kgx are their direct parent. So the shells are the children of the
 * agents when there are agents, else the children of `uiPid`.
 */
export function shellsOf(table, uiPid) {
    const kids = childrenOf(table, uiPid);
    const agents = kids.filter(p => AGENT_COMMS.includes(table.get(p)?.comm));
    const parents = agents.length ? agents : [uiPid];
    const shells = [];
    for (const parent of parents)
        for (const p of childrenOf(table, parent))
            if (!agents.includes(p)) shells.push(p);
    return {agents, shells};
}

/**
 * What runs in the foreground of a shell's terminal: {idle: true} when
 * the shell's own process group holds the terminal (the prompt waits),
 * {idle: false, comm} when another group does, `comm` being the name of
 * that group's leader or null when the leader is gone. null when the
 * shell is unknown or has no terminal.
 */
export function foregroundOf(table, shellPid) {
    const sh = table.get(shellPid);
    if (!sh || sh.tpgid <= 0) return null;
    if (sh.tpgid === sh.pgrp || sh.tpgid === shellPid)
        return {idle: true, comm: null};
    return {idle: false, comm: table.get(sh.tpgid)?.comm ?? null};
}
