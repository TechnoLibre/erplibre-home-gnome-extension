import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {scanNmapGjs, scanNcGjs, autoDetectCidrGjs, reverseDnsGjs,
    isValidCidrV4, SCAN_TIMEOUT_MS} from '../lib/network.js';
import {parseSshConfig, isWildcardHost} from '../lib/ssh-config.js';
import {buildBrowserArgv, buildTerminalArgv, findTerminalFor,
    spawnDetached} from '../lib/spawn.js';
import {makeBadgedIcon, bindBadgeOrientation, attachHoverTooltip,
    formatBadgeTooltip} from '../lib/badges.js';
import {_, ngettext} from '../lib/i18n.js';
import {DetailsDialog} from '../ui/details-dialog.js';
import {requireProgram} from '../lib/programs.js';

function _notify(title, body) {
    try { Main.notify(title, body); } catch (_e) {}
}

// See indicators/controller.js for the rationale of the random suffix.
const _GTYPE_SUFFIX = Math.floor(Math.random() * 1e9).toString(36);

export const NetworkIndicator = GObject.registerClass(
{GTypeName: `SDT_NetworkIndicator_${_GTYPE_SUFFIX}`},
class NetworkIndicator extends PanelMenu.Button {
    _init({extension, openPrefs, iconName = 'network-wired-symbolic'} = {}) {
        super._init(0.0, 'Stream Deck Network');
        this._extension = extension;
        this._openPrefs = openPrefs;
        this._settings = extension.getSettings();
        this._scanning = false;
        this._cancellable = null;
        // `cidr`: the ranges scanned, joined; `noNetwork`: the last scan
        // found no range to scan.
        this._scanResult = {cidr: null, hosts: [], lastScan: null,
            noNetwork: false};
        this._badged = makeBadgedIcon({St, Gio, Clutter, iconName});
        this.add_child(this._badged.actor);
        this._sigUser = this._settings.connect(
            'changed::network-ssh-user', () => this._rebuildMenu());
        this._sigCfg = this._settings.connect(
            'changed::network-read-ssh-config',
            () => { this._rebuildMenu(); this._refreshBadge(); });
        this._sigBadges = this._settings.connect(
            'changed::enable-icon-badges',
            () => this._refreshBadge());
        this._sigOrient = bindBadgeOrientation(this._badged, this._settings);
        this._tip = attachHoverTooltip({
            St, Clutter,
            uiGroup: Main.layoutManager.uiGroup,
            target: this,
            getText: () => this._tooltipText(),
        });
        this._rebuildMenu();
        this._refreshBadge();
        this._sigTimer = this._settings.connect(
            'changed::network-auto-refresh-sec', () => this._resetTimer());
        this._resetTimer();
        // An opening within the age bound starts no scan, but rebuilds the
        // menu from the kept results: ~/.ssh/config is read again, so a
        // Host added since shows without a scan.
        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (!isOpen) return;
            if (this._lastScanIsStale()) this._startScan();
            else if (!this._scanning) this._rebuildMenu();
        });
    }

    /**
     * True when opening the menu should scan: no scan has ended yet, the
     * last one found no range (a network may have come up since), or it
     * ended at least network-open-scan-age-sec ago (0: on every open).
     * The age lives on the indicator, like the results, so the first
     * open after the extension starts always scans. Only the opening of
     * the menu asks; Refresh scan and the timer always scan.
     */
    _lastScanIsStale() {
        const last = this._scanResult.lastScan;
        if (!last || this._scanResult.noNetwork) return true;
        const maxAgeMs =
            this._settings.get_int('network-open-scan-age-sec') * 1000;
        return Date.now() - last >= maxAgeMs;
    }

    destroy() {
        this._destroyed = true;
        if (this._cancellable) this._cancellable.cancel();
        if (this._timerId) GLib.source_remove(this._timerId);
        this._timerId = 0;
        for (const s of [this._sigUser, this._sigCfg, this._sigTimer,
            this._sigBadges, this._sigOrient])
            if (s) this._settings.disconnect(s);
        this._tip?.detach();
        super.destroy();
    }

    _tooltipText() {
        const cfg = this._countConfiguredHosts();
        const scanned = this._scanResult.hosts?.length || 0;
        return formatBadgeTooltip([
            {count: cfg,     label: ngettext('ssh host', 'ssh hosts', cfg)},
            {count: scanned,
                label: ngettext('scanned', 'scanned', scanned)},
        ]) || _('0 hosts');
    }

    _countConfiguredHosts() {
        if (!this._settings.get_boolean('network-read-ssh-config')) return 0;
        const path = `${GLib.get_home_dir()}/.ssh/config`;
        if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return 0;
        try {
            const [ok, contents] = GLib.file_get_contents(path);
            if (!ok) return 0;
            const hosts = parseSshConfig(
                new TextDecoder().decode(contents));
            return hosts.filter(h => !isWildcardHost(h.alias)).length;
        } catch (_e) {
            return 0;
        }
    }

    _refreshBadge() {
        if (!this._badged) return;
        if (!this._settings.get_boolean('enable-icon-badges')) {
            this._badged.setBadges([]);
            return;
        }
        const total = this._countConfiguredHosts() +
            (this._scanResult.hosts?.length || 0);
        this._badged.setBadges([{count: total}]);
    }

    _resetTimer() {
        if (this._timerId) GLib.source_remove(this._timerId);
        this._timerId = 0;
        const sec = this._settings.get_int('network-auto-refresh-sec');
        if (sec > 0) {
            this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, sec, () => {
                this._startScan();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _rebuildMenu() {
        this.menu.removeAll();
        const lastTxt = this._scanResult.lastScan
            ? new Date(this._scanResult.lastScan).toLocaleTimeString()
            : _('never');
        const cidr = this._scanResult.cidr || '?';
        this.menu.addMenuItem(new PopupMenu.PopupMenuItem(
            this._scanResult.noNetwork ? _('(no network detected)')
                : _('Subnet: {cidr} · last scan {at}')
                    .replace('{cidr}', cidr).replace('{at}', lastTxt),
            {reactive: false}));
        const refresh = new PopupMenu.PopupMenuItem(
            this._scanning ? _('🔄 Scanning…') : _('🔄 Refresh scan'));
        refresh.connect('activate', () => this._startScan());
        this.menu.addMenuItem(refresh);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        if (this._settings.get_boolean('network-read-ssh-config')) {
            this._addConfiguredHosts();
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        }
        this._addScannedHosts();
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const prefs = new PopupMenu.PopupMenuItem(_('⚙ Open prefs'));
        prefs.connect('activate', () => this._openPrefs?.());
        this.menu.addMenuItem(prefs);
    }

    _addConfiguredHosts() {
        const path = `${GLib.get_home_dir()}/.ssh/config`;
        let hosts = [];
        if (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            try {
                const [ok, contents] = GLib.file_get_contents(path);
                if (ok) hosts = parseSshConfig(
                    new TextDecoder().decode(contents));
            } catch (_e) {}
        }
        const real = hosts.filter(h => !isWildcardHost(h.alias));
        this.menu.addMenuItem(new PopupMenu.PopupMenuItem(
            _('— Configured ({n}) —').replace('{n}', real.length),
            {reactive: false}));
        if (real.length === 0) {
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem(
                _('(no Host stanzas)'), {reactive: false}));
            return;
        }
        for (const h of real) this.menu.addMenuItem(this._configuredRow(h));
    }

    _configuredRow(host) {
        const sub = new PopupMenu.PopupSubMenuMenuItem(host.alias);
        const ssh = new PopupMenu.PopupMenuItem(_('SSH terminal'));
        ssh.connect('activate', () => this._sshAlias(host.alias));
        sub.menu.addMenuItem(ssh);
        if (host.fields?.HostName) {
            const cp = new PopupMenu.PopupMenuItem(_('Copy hostname'));
            cp.connect('activate',
                () => this._copy(host.fields.HostName));
            sub.menu.addMenuItem(cp);
        }
        const sftp = new PopupMenu.PopupMenuItem(_('Open Files (sftp://)'));
        sftp.connect('activate',
            () => spawnDetached(buildBrowserArgv(`sftp://${host.alias}`),
                {notify: _notify, title: 'Stream Deck'}));
        sub.menu.addMenuItem(sftp);
        const det = new PopupMenu.PopupMenuItem(_('Show details'));
        det.connect('activate', () => {
            const rows = Object.entries(host.fields);
            new DetailsDialog({title: host.alias, rows,
                text: rows.length ? '' : _('(no fields)')}).open();
        });
        sub.menu.addMenuItem(det);
        return sub;
    }

    _addScannedHosts() {
        this.menu.addMenuItem(new PopupMenu.PopupMenuItem(
            _('— Scanned ({n}) —')
                .replace('{n}', this._scanResult.hosts.length),
            {reactive: false}));
        for (const host of this._scanResult.hosts) {
            const sub = new PopupMenu.PopupSubMenuMenuItem(
                `${host.hostname || host.ip} (${host.ip})`);
            const ssh = new PopupMenu.PopupMenuItem(_('SSH terminal'));
            ssh.connect('activate', () => this._sshIp(host.ip));
            sub.menu.addMenuItem(ssh);
            const cp = new PopupMenu.PopupMenuItem(_('Copy IP'));
            cp.connect('activate', () => this._copy(host.ip));
            sub.menu.addMenuItem(cp);
            const sftp = new PopupMenu.PopupMenuItem(_('Open Files (sftp://)'));
            sftp.connect('activate', () => spawnDetached(
                buildBrowserArgv(`sftp://${this._sshUser()}@${host.ip}`),
                {notify: _notify, title: 'Stream Deck'}));
            sub.menu.addMenuItem(sftp);
            const det = new PopupMenu.PopupMenuItem(_('Show details'));
            det.connect('activate', () => new DetailsDialog({
                title: host.hostname || host.ip,
                rows: [
                    [_('Hostname'), host.hostname || '?'],
                    [_('IP'), host.ip],
                    [_('Latency'), Number.isFinite(host.latencyMs)
                        ? `${host.latencyMs} ms` : '?'],
                    [_('Ports'), host.port22 ? '22/tcp open' : '—'],
                ],
            }).open());
            sub.menu.addMenuItem(det);
            this.menu.addMenuItem(sub);
        }
    }

    /** The SSH user: network-ssh-user, else the session's user. */
    _sshUser() {
        return this._settings.get_string('network-ssh-user').trim()
            || GLib.get_user_name();
    }

    async _terminal() {
        const terminal = await findTerminalFor(this._settings);
        if (!terminal) {
            _notify('Stream Deck',
                _('No terminal found. Install ptyxis, gnome-terminal, xterm or kgx.'));
        }
        return terminal;
    }

    async _sshAlias(alias) {
        const terminal = await this._terminal();
        if (!terminal) return;
        spawnDetached(
            buildTerminalArgv({cwd: GLib.get_home_dir(),
                command: `ssh ${alias}`, terminal}),
            {notify: _notify, title: 'Stream Deck'});
    }

    async _sshIp(ip) {
        const terminal = await this._terminal();
        if (!terminal) return;
        const user = this._sshUser();
        spawnDetached(
            buildTerminalArgv({cwd: GLib.get_home_dir(),
                command: `ssh ${user}@${ip}`, terminal}),
            {notify: _notify, title: 'Stream Deck'});
    }

    _copy(text) {
        try {
            St.Clipboard.get_default()
                .set_text(St.ClipboardType.CLIPBOARD, text);
        } catch (_e) {}
    }

    /**
     * Scans every range of network-cidrs, else the one the default route
     * gives, for hosts with port 22 open. One scan runs at a time; a
     * second call meanwhile does nothing. An invalid range is skipped
     * with a notification; a range stopped at SCAN_TIMEOUT_MS keeps the
     * hosts found and is notified. destroy() cancels a running scan.
     */
    async _startScan() {
        if (this._scanning) return;
        this._scanning = true;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        this._rebuildMenu();
        try {
            const configured = this._settings.get_strv('network-cidrs');
            const cidrs = configured.length > 0 ? configured
                : [await autoDetectCidrGjs()].filter(Boolean);
            if (cidrs.length === 0) {
                this._scanResult = {cidr: null, hosts: [],
                    lastScan: Date.now(), noNetwork: true};
                return;
            }
            const useNmap = this._settings.get_boolean('network-use-nmap')
                && GLib.find_program_in_path('nmap');
            // Without nmap the scan needs nc: none of the two, no scan.
            if (!useNmap && !await requireProgram('nc', {notify: _notify,
                title: 'Stream Deck',
                hint: _('Neither nmap nor nc is installed: the network '
                    + 'scan needs one of them.')}))
                return;
            const scanner = useNmap ? scanNmapGjs : scanNcGjs;
            const byIp = new Map();
            const scanned = [];
            for (const cidr of cidrs) {
                if (cancellable.is_cancelled()) break;
                if (!isValidCidrV4(cidr)) {
                    _notify('Stream Deck', _('Invalid range {cidr}: skipped')
                        .replace('{cidr}', cidr));
                    continue;
                }
                const {hosts, error, timedOut} =
                    await scanner(cidr, cancellable);
                if (error && !cancellable.is_cancelled()) {
                    _notify('Stream Deck',
                        _('Scan failed: {err}').replace('{err}', error));
                    continue;
                }
                if (timedOut) {
                    _notify('Stream Deck',
                        _('Scan of {cidr} stopped after {s} s; the hosts '
                            + 'found are kept')
                            .replace('{cidr}', cidr)
                            .replace('{s}', SCAN_TIMEOUT_MS / 1000));
                }
                scanned.push(cidr);
                for (const h of hosts) byIp.set(h.ip, h);
            }
            if (cancellable.is_cancelled()) return;
            const hosts = [...byIp.values()];
            for (const h of hosts) h.hostname = await reverseDnsGjs(h.ip);
            this._scanResult = {cidr: scanned.join(', ') || null, hosts,
                lastScan: Date.now(), noNetwork: false};
        } finally {
            this._scanning = false;
            if (this._cancellable === cancellable) this._cancellable = null;
            if (!this._destroyed) {
                this._rebuildMenu();
                this._refreshBadge();
            }
        }
    }
});

export const indicatorDescriptor = {
    id: 'network',
    displayName: 'Network',
    defaultEnabled: true,
    ctor: (opts) => new NetworkIndicator(opts),
};
