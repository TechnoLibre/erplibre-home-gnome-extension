/**
 * The view model of the terminals indicator: terminal windows grouped by
 * screen, shells grouped by terminal process, memory totals, and the
 * text of each menu line. Pure apart from _(), which is the identity
 * under node: the indicator feeds it what Mutter and lib/terminal-probe.js
 * report, and renders what it returns.
 *
 * What the model never claims: which tab sits in which window (no
 * terminal exposes it), and the memory of one window (all the windows
 * of a terminal share one process).
 */

import {_} from './i18n.js';
import {gpuLabel, matchConnector} from './drm-topology.js';
import {terminalDisplayName} from './terminal-app.js';
import {nameFor} from './workspaces.js';

/** Values of the `terminals-sort` key. */
export const SORT_MODES = ['monitor', 'memory'];

/**
 * `bytes` in binary units with a unit suffix: '512 B', '3.4 KiB',
 * '51 MiB', '1.2 GiB'; one decimal below 10, none above. '?' for a value
 * that is not a finite number.
 */
export function formatBytes(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '?';
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let v = Math.max(0, bytes);
    let u = 0;
    while (v >= 1024 && u < units.length - 1) {
        v /= 1024;
        u++;
    }
    const text = u === 0 || v >= 10 ? String(Math.round(v)) : v.toFixed(1);
    return `${text} ${units[u]}`;
}

/**
 * `template` with each `{key}` replaced by `String(values[key])`, in one
 * pass: a value is never read as a replacement pattern (`$&`, `$'`) nor
 * as a placeholder, so a window title or a command name passes as it is.
 * A `{key}` absent from `values` stays.
 */
export function fill(template, values) {
    return String(template).replace(/\{(\w+)\}/g, (all, key) =>
        Object.hasOwn(values, key) ? String(values[key]) : all);
}

/** `path` with the `home` prefix written `~`; '' for a missing path. */
export function shortenPath(path, home) {
    if (typeof path !== 'string' || path === '') return '';
    if (home && (path === home || path.startsWith(`${home}/`)))
        return `~${path.slice(home.length)}`;
    return path;
}

/**
 * The GPU line of one physical output of a screen: {connector,
 * displayName, gpu, match}. `gpu` is the card that matchConnector finds
 * for the output in `drm` (probeDrm, named by namePciCards), null when
 * none or several match.
 */
function describeOutput(mon, drm) {
    const {match, connector} = matchConnector(mon, drm?.connectors);
    const card = connector ? drm?.cards?.[connector.card] ?? null : null;
    return {
        connector: mon.connector ?? null,
        displayName: mon.displayName ?? null,
        gpu: card ? {...card} : null,
        match,
    };
}

function _byWindowOrder(a, b) {
    return (a.workspace ?? 0) - (b.workspace ?? 0)
        || String(a.title).localeCompare(String(b.title))
        || (a.id ?? 0) - (b.id ?? 0);
}

/**
 * The model. `windows` are {id, title, app, pid, workspace,
 * monitorIndex}; `apps` the result of probeTerminals; `screens` that of
 * monitorsFromManager (or monitorsFromCount); `drm` that of probeDrm;
 * `sort` one of SORT_MODES.
 *
 * Returns {screens, apps, tabs, totals}:
 *  - screens: the screens holding at least one window, by index, each
 *    {index, outputs, windows}; a window on an index Mutter does not list
 *    gets a screen of its own with no outputs.
 *  - apps: one per terminal process, {pid, app, comm, anonBytes,
 *    windowCount, tabs}; by pid, or by anonBytes descending in 'memory'.
 *  - tabs: every shell, each with its `appPid`; by pid, or by memory
 *    descending in 'memory' (an unknown memory last).
 *  - totals: {tabsBytes, appsBytes, approx}: the sums of what is known,
 *    both anonymous memory (the cache of the tabs is left out), `approx`
 *    true when one tab's figure is approximate.
 */
export function buildModel({windows = [], apps = [], screens = [],
    drm = null, sort = 'monitor'} = {}) {
    const byMemory = sort === 'memory';
    const outputsOf = new Map(screens.map(s => [s.index,
        s.monitors.map(m => describeOutput(m, drm))]));
    const winsByScreen = new Map();
    for (const w of windows) {
        const k = Number.isInteger(w.monitorIndex) ? w.monitorIndex : -1;
        if (!winsByScreen.has(k)) winsByScreen.set(k, []);
        winsByScreen.get(k).push(w);
    }
    const screenList = [...winsByScreen.keys()].sort((a, b) => a - b)
        .map(index => ({
            index,
            outputs: outputsOf.get(index) ?? [],
            windows: winsByScreen.get(index).slice().sort(_byWindowOrder),
        }));

    const windowsByPid = new Map();
    for (const w of windows)
        windowsByPid.set(w.pid, [...(windowsByPid.get(w.pid) ?? []), w]);
    const memOf = t => t.mem?.bytes ?? -1;
    const sortTabs = list => list.slice().sort(byMemory
        ? (a, b) => memOf(b) - memOf(a) || a.pid - b.pid
        : (a, b) => a.pid - b.pid);

    const appList = apps.map(a => {
        const wins = windowsByPid.get(a.pid) ?? [];
        return {
            pid: a.pid,
            app: wins[0]?.app ?? null,
            comm: a.comm ?? '',
            anonBytes: a.anonBytes ?? null,
            windowCount: wins.length,
            tabs: sortTabs(a.tabs.map(t => ({...t, appPid: a.pid}))),
        };
    }).sort(byMemory
        ? (a, b) => (b.anonBytes ?? -1) - (a.anonBytes ?? -1) || a.pid - b.pid
        : (a, b) => a.pid - b.pid);

    const tabs = sortTabs(appList.flatMap(a => a.tabs));
    const sum = list => list.reduce((acc, x) => acc + (x ?? 0), 0);
    return {
        screens: screenList,
        apps: appList,
        tabs,
        totals: {
            tabsBytes: sum(tabs.map(t => t.mem?.bytes)),
            appsBytes: sum(appList.map(a => a.anonBytes)),
            approx: tabs.some(t => t.mem?.approx),
        },
    };
}

// ------------------------------------------------------------ labels

/**
 * The title of a screen: 'Screen N', then each output's connector and
 * display name (mirrored outputs joined by ' + '). N counts from 1, as
 * the GNOME display settings do; an unknown screen reads 'Unknown
 * screen'.
 */
export function screenTitle(screen) {
    if (screen.index < 0) return _('Unknown screen');
    const head = fill(_('Screen {n}'), {n: screen.index + 1});
    const outs = screen.outputs.map(o =>
        [o.connector, o.displayName].filter(Boolean).join(' · '))
        .filter(Boolean);
    return outs.length ? `${head} — ${outs.join(' + ')}` : head;
}

/**
 * The GPU line of a screen: the GPU each output is plugged into. Its
 * wording names the GPU that DRIVES the screen; the one that renders a
 * window may differ on a host with several GPUs.
 */
export function screenGpuLine(screen) {
    if (!screen.outputs.length) return _('GPU: unknown');
    const parts = screen.outputs.map(o => {
        if (o.gpu) return gpuLabel(o.gpu);
        if (o.match === 'ambiguous') return _('several cards match');
        return _('unknown');
    });
    return fill(_('Screen driven by: {gpu}'),
        {gpu: [...new Set(parts)].join(' + ')});
}

/**
 * The label of a window: its title, then the name of its workspace,
 * `names` being GNOME's `workspace-names` (lib/workspaces.js nameFor:
 * "Workspace N", from 1, for an unnamed one). `placeOf` maps a workspace
 * index to the prefix the workspaces indicator writes before its name
 * (lib/workspace-snapshot.js currentPrefixOf: « R1C2 », « R1 », « C2 »,
 * or '' outside the grid or with both switches off), as in
 * « title · R1C2 · Code ». A window on every workspace has neither.
 */
export function windowLabel(w, names = [], placeOf = () => '') {
    const title = w.title || terminalDisplayName(w.app);
    if (!Number.isInteger(w.workspace) || w.workspace < 0) return title;
    const place = placeOf(w.workspace);
    const name = nameFor(names, w.workspace);
    return `${title} · ${place ? `${place} · ` : ''}${name}`;
}

/**
 * The memory of a tab as shown: the figure, '≈' in front when it is
 * approximate, the cache in parentheses when known and not zero.
 */
export function tabMemoryText(mem) {
    if (!mem) return _('memory unknown');
    const main = `${mem.approx ? '≈ ' : ''}${formatBytes(mem.bytes)}`;
    if (!mem.cacheBytes) return main;
    return `${main} ${fill(_('(+{cache} cache)'),
        {cache: formatBytes(mem.cacheBytes)})}`;
}

/**
 * The label of a tab: shell name, working directory (`~` for `home`),
 * what runs in it, memory.
 */
export function tabLabel(tab, home) {
    const parts = [tab.comm || '?'];
    const cwd = shortenPath(tab.cwd, home);
    if (cwd) parts.push(cwd);
    if (tab.fg?.idle) parts.push(_('idle'));
    else if (tab.fg) {
        parts.push(fill(_('running: {cmd}'), {cmd: tab.fg.comm ?? '?'}));
    }
    parts.push(tabMemoryText(tab.mem));
    return parts.join(' · ');
}

/**
 * The line of a terminal process: its name, its anonymous memory (helper
 * agents included) and the reminder that all its windows share it.
 */
export function appLabel(app) {
    const name = app.app ? terminalDisplayName(app.app) : app.comm;
    return fill(_('{name} process: {mem}, shared by its {n} window(s)'),
        {name, mem: formatBytes(app.anonBytes), n: app.windowCount});
}

/** The total line: shells, terminal processes, and their sum. */
export function totalLabel(totals) {
    const shells = `${totals.approx ? '≈ ' : ''}${
        formatBytes(totals.tabsBytes)}`;
    return fill(_('Total: {all} (shells {shells} + terminal processes {apps})'),
        {all: `${totals.approx ? '≈ ' : ''}${
            formatBytes(totals.tabsBytes + totals.appsBytes)}`,
        shells, apps: formatBytes(totals.appsBytes)});
}
