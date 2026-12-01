/**
 * Local ERPLibre detection helpers. Pure parsers + a GJS-only globber.
 */
export function expandHome(path, home) {
    if (typeof path !== 'string') return '';
    if (path.startsWith('~/')) return `${home}/${path.slice(2)}`;
    if (path === '~') return home;
    return path;
}

const ASSIGNMENT_RE = /^\s*export\s+([A-Z_][A-Z0-9_]*)=(?:"([^"]*)"|'([^']*)'|([^\s#]*))\s*(?:#.*)?$/;

export function parseEnvVarSh(text) {
    const out = {};
    if (typeof text !== 'string' || text === '') return out;
    for (const line of text.split('\n')) {
        const m = line.match(ASSIGNMENT_RE);
        if (m) {
            out[m[1]] = m[2] ?? m[3] ?? m[4] ?? '';
        }
    }
    return out;
}

/** `dir` without its trailing slashes; '/' stays '/'. */
function normDir(dir) {
    return String(dir || '').replace(/\/+$/, '') || '/';
}

/**
 * The instance of the checkout `dir`, its port read from the text of its
 * env_var.sh. Its id, `local:<dir>`, is the same at every scan, so a deck
 * button or a saved configuration can name it.
 */
export function deriveInstanceFromDir(dir, envText) {
    const env = parseEnvVarSh(envText);
    const portStr = env.ERPLIBRE_PORT_HTTP;
    const port = parseInt(portStr || '8069', 10) || 8069;
    const path = normDir(dir);
    const name = path.split('/').pop() || path;
    return {
        id: `local:${path}`,
        name,
        url: `http://localhost:${port}`,
        type: 'local',
        local_path: path,
        port,
        keepass_db: '',
        keepass_keyfile: '',
        keepass_yubikey_slot: 0,
        keepass_yubikey_serial: '',
        keepass_entry: '',
        auto_login_method: 'none',
    };
}

// What Edit instance saves for a local instance: the rest (id, type,
// local_path, port) always comes from the scan.
const LOCAL_OVERRIDE_FIELDS = ['name', 'url', 'keepass_db',
    'keepass_keyfile', 'keepass_yubikey_slot', 'keepass_yubikey_serial',
    'keepass_entry', 'auto_login_method'];

/**
 * The `detected` instances, each completed by the entry of `saved` (the
 * `instances` setting) of type local and of the same path: the KeePassXC
 * configuration of a local instance outlives the scans. Neither argument
 * is modified.
 */
export function mergeLocalOverrides(detected, saved) {
    const byPath = new Map();
    for (const e of Array.isArray(saved) ? saved : []) {
        if (e?.type === 'local' && e.local_path)
            byPath.set(normDir(e.local_path), e);
    }
    return detected.map(inst => {
        const over = byPath.get(normDir(inst.local_path));
        if (!over) return inst;
        const merged = {...inst};
        for (const k of LOCAL_OVERRIDE_FIELDS)
            if (over[k] !== undefined) merged[k] = over[k];
        return merged;
    });
}

/**
 * GJS-only — expand a glob pattern (with leading ~) and return absolute
 * paths matching `<dir>/.git` AND `<dir>/env_var.sh`.
 */
export async function detectLocalInstancesGjs(pattern) {
    const {default: GLib} = await import('gi://GLib');
    const home = GLib.get_home_dir();
    const expanded = expandHome(pattern, home);
    // Use shell to expand the glob since GLib has no glob.
    return new Promise(resolve => {
        try {
            const [, stdout] = GLib.spawn_command_line_sync(
                `/bin/bash -c 'for d in ${expanded}; do [ -d "$d/.git" ] ` +
                `&& [ -f "$d/env_var.sh" ] && echo "$d"; done'`);
            const text = new TextDecoder().decode(stdout || new Uint8Array());
            const dirs = text.split('\n').map(s => s.trim()).filter(Boolean);
            const out = [];
            for (const d of dirs) {
                let envText = '';
                try {
                    const [ok, contents] = GLib.file_get_contents(
                        `${d}/env_var.sh`);
                    if (ok) envText = new TextDecoder()
                        .decode(contents);
                } catch (_e) {}
                out.push(deriveInstanceFromDir(d, envText));
            }
            resolve(out);
        } catch (_e) { resolve([]); }
    });
}
