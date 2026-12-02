// Invented fixtures shared by the terminals tests: EDID bytes and
// /proc/<pid>/stat lines shaped like the kernel's.

/**
 * 128 EDID bytes: the header, `vendor` (three letters) in bytes 8-9,
 * `product` and `serial` codes, and descriptors {tag, text} from byte 54.
 */
export function edid({vendor = 'TST', product = 0x1234, serial = 0,
    descriptors = []} = {}) {
    const b = new Uint8Array(128);
    b.set([0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00]);
    const code = [...vendor].map(c => c.charCodeAt(0) - 64);
    const raw = (code[0] << 10) | (code[1] << 5) | code[2];
    b[8] = raw >> 8;
    b[9] = raw & 0xff;
    b[10] = product & 0xff;
    b[11] = product >> 8;
    for (let i = 0; i < 4; i++) b[12 + i] = (serial >>> (8 * i)) & 0xff;
    descriptors.forEach(({tag, text}, n) => {
        const at = 54 + 18 * n;
        b[at + 3] = tag;
        const body = `${text}\n`.padEnd(13, ' ');
        for (let i = 0; i < 13; i++) b[at + 5 + i] = body.charCodeAt(i);
    });
    return b;
}

/**
 * A /proc/<pid>/stat line: pid (comm) state ppid pgrp session tty tpgid,
 * then fields 9 to 21 and `start` as field 22 (starttime).
 */
export function stat(pid, comm, ppid, pgrp, tpgid, start = 1000) {
    return `${pid} (${comm}) S ${ppid} ${pgrp} ${pgrp} 34816 ${tpgid} `
        + `4194560 0 0 0 0 0 0 0 0 20 0 1 0 ${start} 1000 100`;
}

export const MiB = 1024 * 1024;

export const SCOPE = '/user.slice/app.slice/ptyxis-spawn-0a1b-2c3d.scope';

/**
 * An `io` over `files` (path → text or bytes) and `links` (path →
 * target); `calls` records each request, a missing path answers null.
 */
export function memoryIo(files = {}, links = {}) {
    const calls = [];
    const dirs = path => {
        const names = new Set();
        for (const p of [...Object.keys(files), ...Object.keys(links)]) {
            if (p.startsWith(`${path}/`))
                names.add(p.slice(path.length + 1).split('/')[0]);
        }
        return names.size ? [...names] : null;
    };
    return {
        calls,
        async readText(p) {
            calls.push(['text', p]);
            const v = files[p];
            return typeof v === 'string' ? v : null;
        },
        async readBytes(p) {
            calls.push(['bytes', p]);
            return files[p] instanceof Uint8Array ? files[p] : null;
        },
        async listDir(p) {
            calls.push(['list', p]);
            return dirs(p);
        },
        async readLink(p) {
            calls.push(['link', p]);
            return links[p] ?? null;
        },
    };
}

/**
 * A ptyxis process 400 (agent 410, shells 501 in a scope and 502 out of
 * one, running vim 720) and a kgx process 600 with shell 601.
 */
export function terminalFiles() {
    return {
        files: {
            '/proc/400/stat': stat(400, 'ptyxis', 1, 400, -1),
            '/proc/400/status': 'VmRSS:\t  280000 kB\nRssAnon:\t  168960 kB\n',
            '/proc/410/stat': stat(410, 'ptyxis-agent', 400, 400, -1),
            '/proc/410/status': 'RssAnon:\t    5120 kB\n',
            '/proc/501/stat': stat(501, 'bash', 410, 501, 501),
            '/proc/501/cgroup': `0::${SCOPE}\n`,
            [`/sys/fs/cgroup${SCOPE}/memory.stat`]:
                `anon ${40 * MiB}\nfile ${4 * MiB}\nshmem ${MiB}\n`,
            '/proc/502/stat': stat(502, 'zsh', 410, 502, 720),
            '/proc/502/cgroup': '0::/user.slice/app.slice/app-x.scope\n',
            '/proc/502/status': 'RssAnon:\t    4096 kB\n',
            '/proc/720/stat': stat(720, 'vim', 502, 720, 720),
            '/proc/720/status': 'RssAnon:\t   12288 kB\n',
            '/proc/600/stat': stat(600, 'kgx', 1, 600, -1),
            '/proc/600/status': 'RssAnon:\t   92160 kB\n',
            '/proc/601/stat': stat(601, 'bash', 600, 601, 601),
            '/proc/self/stat': 'skipped: not numeric',
        },
        links: {'/proc/501/cwd': '/home/u/proj', '/proc/601/cwd': '/tmp'},
    };
}
