> **Release gate:** every box in this file is ticked before a release of
> the extension.

# ERPLibre Home GNOME extension — Manual Smoke Checklist

Run after each `gnome-extensions enable` cycle.

## Foundation (Plan A)

- [ ] Controller indicator shows in top bar with `input-gaming-symbolic` icon
- [ ] Click → menu: Start gallery server… ▶, ERPLibre ▶, Games ▶, "⚙ Open prefs"
- [ ] ERPLibre submenu is hidden (the deck program is not in the gallery list); "Window Tiler" starts from the `device` indicator's "Start deck program"
- [ ] Games submenu lists every other game and excludes Window Tiler
- [ ] Games submenu is hidden while the gallery neither runs nor starts and no folder of "Start gallery server…" can start it; it shows again once the gallery answers
- [ ] "Start gallery server…" submenu lists "This checkout (<checkout of the extension>)" first, then every other entry from the `paths` GSetting (label + path); a path equal to the checkout appears once
- [ ] A folder without `.venv.streamdeck/bin/python` or `script/stream_deck/games/gallery_server.py` shows "— Stream Deck not installed" and is insensitive
- [ ] Picking a folder opens a terminal there running `<folder>/.venv.streamdeck/bin/python <folder>/script/stream_deck/games/gallery_server.py`
- [ ] Only when the checkout of the extension is unknown and `paths` is empty does the submenu show "(no paths configured — add one in pencil prefs)"
- [ ] Submenu top line shows `○ Offline` when the gallery is not running
- [ ] After launching, re-opening the menu (or waiting ~2.5s + reopening) shows `● Running on http://localhost:8042`, the submenu title becomes "Gallery server (running) …", and an "Open in browser" item appears
- [ ] Path entries show "— port busy" + are insensitive while running
- [ ] After Ctrl-C in the gallery terminal, re-opening the menu shows `○ Offline` again and path entries become clickable
- [ ] Open prefs item opens the preferences window
- [ ] In prefs, "Buttons" page lists 7 indicators with toggles (summary included)
- [ ] Prefs › About shows the version of `metadata.json`
- [ ] The prefs window has no Device page; the device menu shows a deck plugged or unplugged without « Re-scan USB »
- [ ] Prefs › Network edits the CIDR ranges: a valid range is added, an invalid one stays in the field; the trash button removes one
- [ ] Prefs › Pencil, Media and ERPLibre list the paths, media and remote instances, each with a trash button that removes it
- [ ] Prefs › Pencil › Paths: the description under the group title speaks of Add folders… and of the Pencil menu's Add path…, not of an edit dialog
- [ ] Prefs › Pencil › Add folders… opens a folder chooser; selecting three folders (Ctrl+click) adds three paths, each labelled by its folder name; a folder already listed is not added twice; Cancel adds nothing
- [ ] Toggling `enable-controller` off removes the icon; toggling on re-adds it
- [ ] D-Bus: `gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Extensions/ERPLibreHome --method org.gnome.Shell.Extensions.ERPLibreHome.GetMonitorGeometry` → 4 ints
- [ ] HotReload via D-Bus does not crash the shell
- [ ] If `~/.config/erplibre-home/extension-settings.json` exists with `erplibre_path`, after first enable: `gsettings get org.gnome.shell.extensions.erplibre-home paths` returns a JSON array containing that path; the legacy file is renamed to `.bak`

## Pencil (Plan B)

- [ ] Pencil indicator in panel with `document-edit-symbolic` icon
- [ ] Empty state shows "(no paths configured — use Add path…)"
- [ ] "+ Add path…" opens a dialog with label, path, a 📁 folder picker (zenity) that fills the path, recent suggestions
- [ ] Dialog confirm adds the entry; the menu rebuilds live
- [ ] Per-entry `Resume` opens gnome-terminal in path running `claude --resume`
- [ ] Per-entry `Fresh` runs `claude` (no flag)
- [ ] Per-entry `Custom…` opens a dialog prefilled with the `terminal-claude-cmd` GSettings key; Save runs the typed command at the path, Cancel runs nothing
- [ ] `✎` opens the dialog pre-filled with the entry; saving updates the entry, Delete removes it
- [ ] After a launch, `gsettings get … recent-paths` includes that path (capped at 10)
- [ ] Toggle `enable-pencil` off → button disappears; on → button reappears

## Media (Plan C)

- [ ] Media indicator in panel with `video-x-generic-symbolic` icon
- [ ] Empty state: "(no media — use + Add media)"
- [ ] Add media with name + URL only → entry shows just name
- [ ] Add media with name + URL + episode + position → label "Name · S2E5 · 01:23:45"
- [ ] Position invalid format (e.g. `xx`) → dialog shows "Invalid position format"
- [ ] Add dialog has a Video / Audio kind toggle that auto-flips to Audio when the URL is a Spotify link or an audio extension (`.mp3`, `.flac`, …)
- [ ] Dropdown shows two sections `— Videos (n) —` and `— Audio (n) —` when both exist
- [ ] Click row → sub-menu Browser / mpv / VLC / (Spotify when URL is Spotify) / Edit
- [ ] Browser → xdg-open URL
- [ ] mpv → spawns mpv with `--start=<position>` (verify in `pgrep -af mpv`)
- [ ] VLC → bash wrapper that resolves YouTube URLs through `yt-dlp -g` first
- [ ] Spotify entry on a `spotify:` / `open.spotify.com/...` URL launches via `xdg-open` (Spotify desktop or web fallback)
- [ ] Edit dialog has Delete button; deleting removes entry
- [ ] Schema migration: `gsettings get … schema-version` is `2` after first run; `gsettings get … media` contains entries previously stored under `films` with `kind: 'video'` tagged automatically

## ERPLibre (Plan D)

- [ ] ERPLibre indicator with `network-server-symbolic` icon
- [ ] Local section lists all `~/erplibre*` directories with `.git` + `env_var.sh`
- [ ] Local instance "Open URL" → browser opens `http://localhost:<port>`
- [ ] Local instance "Start server" → terminal opens at the dir running `make run`
- [ ] Add remote instance with valid keepass DB + entry → submenu shows Auto-login, Copy username, Copy password, Open in KeePassXC
- [ ] First Copy username triggers master-pw dialog; correct pw → notify "username copied"
- [ ] Wrong pw → notify "KeePassXC unlock failed", cache invalidated, the prompt opens once more; a second wrong pw stops there
- [ ] Auto-login (selenium) → opens browser + Selenium script logs in (visible in browser)
- [ ] Auto-login (selenium) when `.venv.erplibre/bin/python` missing → falls back to xdotool, notifies
- [ ] Auto-login (xdotool) → browser opens, fields fill in
- [ ] Edit remote instance → dialog pre-filled, Save updates, Delete removes
- [ ] Edit instance on a local instance → set a KeePassXC DB + entry, Save → the instance stays under Local with Start server, and after "Re-scan local" its KeePassXC items are still there
- [ ] The auto-login field of the instance dialog marks xdotool as experimental
- [ ] Without `keepassxc-cli`, Copy username notifies once that it is missing and asks no master password
- [ ] `gsettings set erplibre-auto-detect false` → local section becomes empty
- [ ] Re-scan local item rebuilds the local list

## Network (Plan E)

- [ ] Network indicator with `network-wired-symbolic` icon
- [ ] The first opening of the menu starts a scan: the refresh item reads "🔄 Scanning…", then the header shows "Subnet: <ranges> · last scan <time>"
- [ ] Closing and reopening the menu within the hour starts no scan: the hosts and the header "Subnet: <ranges> · last scan <time>" stay as they were
- [ ] With `network-open-scan-age-sec` set to 60 (Network › Options › Scan on menu open after), reopening the menu after a minute scans again; at 0 every opening scans
- [ ] Within the hour, "🔄 Refresh scan" scans at once and the time in the header advances
- [ ] With two ranges in `network-cidrs`, both are scanned and their hosts listed
- [ ] An invalid range in `network-cidrs` (e.g. `10.0.0.0/33`) is skipped with a notification
- [ ] With no default route and no `network-cidrs`, the header reads "(no network detected)" and no notification shows
- [ ] Click "🔄 Refresh scan" → scan runs without crashing the shell
- [ ] After scan: header shows detected /24 + timestamp; scanned hosts listed
- [ ] If `~/.ssh/config` has at least one non-wildcard Host stanza, "Configured" section lists it
- [ ] Configured row "SSH terminal" opens a terminal running ssh by alias
- [ ] Scanned row "SSH terminal" opens a terminal running ssh user@ip; user = `network-ssh-user` or `$USER`
- [ ] Copy IP populates clipboard (paste verifies)
- [ ] Open Files sftp:// item launches Nautilus at `sftp://<alias>` for a configured host, `sftp://<user>@<ip>` for a scanned one
- [ ] Show details opens a dialog: hostname, IP, latency (nc scan; `?` with nmap), ports
- [ ] When nmap missing, scan still runs via nc (slower), and stops after 30 s keeping the hosts found, with a notification
- [ ] With neither nmap nor nc, the scan notifies once per session and runs nothing
- [ ] Setting `network-auto-refresh-sec` to 60 — wait 60s, scan re-runs (Plan G adds the timer; for Plan E, the SpinRow exists but no timer fires yet)

## Device (Plan F)

- [ ] Device indicator with `input-tablet-symbolic` icon
- [ ] No deck plugged in: "(no Stream Deck found)"
- [ ] Plug deck + click "Re-scan USB" → row appears with product + serial
- [ ] Status item → dialog with product, bus, device, vendor, serial
- [ ] Start deck program → with the deck service unit, `systemctl --user start erplibre-home-streamdeck.service` runs the program the settings name, and a notification says why when its condition skips it (no deck, `DECK_PROGRAM=none`); without the unit, erplibre_controller.py runs (verify `pgrep -af erplibre_controller`)
- [ ] Pidfile `~/.cache/erplibre-home/controller.pid` exists after launch
- [ ] Restart deck program (top level of the menu, also with no deck listed) → controller exits + relaunches (PID changes; on SIGTERM the controller resets its decks and removes its pidfile before exiting); with the unit stopped, the entry reads Start deck program
- [ ] Reload deck code (hot reload), shown only while the unit runs → the tiler reloads in the same process (`systemctl --user show -p MainPID erplibre-home-streamdeck.service` unchanged); a program started before hot reload existed, or the controller, is restarted instead, with a notice; the notice that follows says « Deck code reloaded », and a syntax error put in a deck `.py` file gives « Hot reload refused, old code kept: … » instead
- [ ] Reload GNOME extension (hot reload) → the extension comes back under an `erplibre-home-reload-*` UUID, as `make erplibre_home_reload` does
- [ ] Show details → dialog with the whole `lsusb -v` output; without lsusb, one notification asks to install usbutils

## Odoo inventory

Against an Odoo 18 with the module `erplibre_streamdeck`, a user of it,
and this workstation's Stream Deck.

- [ ] Prefs › Odoo inventory: « No destination yet » when the key is empty
- [ ] Add `http://192.0.2.1:8069` + a database → refused, the row under the form says plain HTTP is accepted only to this machine; nothing is stored
- [ ] Add `https://user:pw@…` → refused, the user part is named; `gsettings get … inventory-destinations` holds no password
- [ ] Add from an instance of the ERPLibre indicator → the URL is the instance's and cannot be edited; the name defaults to the instance's
- [ ] Add the same Odoo and database twice → refused as already a destination
- [ ] In Odoo, Stream Deck › My workstations › Add a workstation shows a code; enroll with it → « Enrolled… », then within ~10 s the status reads « Up to date » with the time of the last report; the workstation appears in Odoo with its decks
- [ ] The code, key and password fields are empty once the call is over, success or not; the password and key fields never show their text
- [ ] The same code a second time → « Odoo refused these credentials… »
- [ ] Enroll by API key, then by login and password → each works; a wrong password is refused
- [ ] `secret-tool search destination <id>` shows one item of schema `ca.technolibre.erplibre-home.inventory`; `grep -r <token> ~/.local/state/erplibre-home ~/.config/dconf` finds nothing
- [ ] Unplug and plug the deck → the device menu line stays « Inventory: up to date » and Odoo shows the events with their real time
- [ ] Stop Odoo, unplug the deck → the status reads « Offline (1 pending) » and the device menu « Inventory: offline (1 pending) »; GNOME Shell stays responsive; start Odoo → the queue drains, the event keeps the time it happened
- [ ] Revoke the token in Odoo → the status reads « Enrollment revoked »; enroll again → « Up to date »
- [ ] Unenroll → « Unenrolled: Odoo revoked the token. », the keyring item is gone, Odoo shows the workstation without a token
- [ ] Remove → asks a second click (« Confirm removal »), then the destination and its file under `~/.local/state/erplibre-home/inventory/` are gone
- [ ] Stop Odoo, then Remove an enrolled destination → once its row is gone, the top of the list shows its name and « Destination removed. The token is forgotten here, but Odoo did not confirm: revoke this workstation in Odoo. »
- [ ] Enroll, and add another destination before Odoo answers → the first row keeps its buttons insensitive, then shows the answer in its own row
- [ ] `LANG=fr_CA.UTF-8 gnome-extensions prefs erplibre-home@technolibre.ca` shows the page as « Inventaire Odoo », in French throughout

## Cross-cutting (Plan G)

### i18n
- [ ] `LANG=fr_FR.UTF-8 gnome-extensions prefs erplibre-home@technolibre.ca` shows French strings (e.g. "Ajouter un chemin…")
- [ ] `po/compile_locales.py` succeeds (`make extension_i18n_compile` inside ERPLibre); `.mo` files exist under `locale/`

### Theming
- [ ] Browse… on an indicator row opens a file chooser limited to SVG; the chosen file becomes its icon
- [ ] Theming page: change pencil icon to `applications-utilities-symbolic` → top-bar icon updates after menu toggle
- [ ] Setting an absolute path to an SVG → top-bar shows that SVG

### Drag-reorder
- [ ] Drag rows in "Order in top bar" → top-bar order matches `gsettings get button-order`
- [ ] Disable an indicator + reorder → re-enable → still in correct position

### Auto-refresh
- [ ] `network-auto-refresh-sec=60` → scan re-runs every minute (timestamp advances)
- [ ] Set back to 0 → timer stops (no further scans)
- [ ] `device-auto-refresh-sec=10` changes nothing: the device menu runs no timer of its own

### D-Bus
- [ ] `gdbus call … ListPaths` returns the paths JSON
- [ ] `gdbus call … OpenPath '/home/x/proj'` opens a terminal at that path
- [ ] `gdbus call … OpenMedia '<id>' 'mpv'` launches mpv (legacy `OpenFilm` alias still works)
- [ ] `gdbus call … ListDevices` returns the devices JSON

### Backup/restore
- [ ] Export settings → JSON file with all keys + schema_version
- [ ] Modify keys, Import → settings restored
- [ ] Import a file whose `schema_version` is above the extension's → nothing changes
- [ ] Reset → a confirmation asks first; Cancel changes nothing, Reset sets all keys back to defaults

### Sync
- [ ] Set sync path to a local git repo, enable sync → toggling a setting commits the JSON within 5s, `terminal-claude-cmd` and the network keys included
- [ ] Prefs › Sync › Browse… beside « Sync repo path » opens a folder chooser; the chosen folder fills the field; Cancel leaves it as it was
- [ ] With « Sync repo path » set to an existing folder, Browse… opens the chooser on that folder
- [ ] Prefs › Sync › Sync now → pull, import, commit and push; the row says "Synced."
- [ ] A pull that conflicts → the rebase is aborted, nothing imported, a notification asks for a manual merge
- [ ] Pre-populate the JSON in another machine → first enable() pulls + applies

## Icon badges + Claude session state

### Static count badges
- [ ] After `gnome-extensions enable`, every visible indicator that has data shows a small blue circle with a number on the top-right corner of its panel icon
- [ ] Media indicator badge equals `gsettings get … media` array length
- [ ] Pencil indicator first badge equals `paths` array length
- [ ] ERPLibre indicator badge equals (local detected) + (remote `instances` length)
- [ ] Network indicator badge equals (configured `~/.ssh/config` non-wildcard hosts) + (last scan host count)
- [ ] Device indicator badge equals number of Stream Decks reported by `lsusb -d 0fd9:`
- [ ] Controller indicator badge matches the device count
- [ ] Setting `enable-icon-badges=false` hides every badge live; `true` brings them back
- [ ] When a count exceeds 99 the badge text is `99+`

### Claude session badge
- [ ] Install the hook from `hooks/README.md` into `~/.claude/settings.json` and restart Claude
- [ ] Open `claude --resume` in a path that exists in `paths`; pencil icon now shows a second blue badge with `1`
- [ ] Open a second `claude` instance in the same path; second badge becomes `2`
- [ ] Wait for assistant turn end (Stop hook fires) → third yellow badge appears with `1`
- [ ] Trigger a permission prompt (Notification hook) → third badge turns red
- [ ] Type a new message → third badge disappears (back to two badges)
- [ ] Pencil dropdown row for that path shows the same count + colour next to its label
- [ ] Below each path row, one indented sub-row per running session shows a coloured dot (green = working, yellow = awaiting answer, red = needs attention), the first user prompt as description, and a "Working / Awaiting answer / Needs attention" line plus the 8-char session id
- [ ] Pencil panel badges: 1st = paths (blue), 2nd = active sessions (green), 3rd = awaiting (yellow → red); the green badge flips to yellow/red on the per-row badge as sessions await
- [ ] After the user types another message, `last_prompt` updates but `description` (the very first prompt) stays put as the sticky session topic
- [ ] Quit Claude (`/exit` / `Ctrl-D`) → SessionEnd removes the file → badge count decrements
- [ ] `kill -9` on the claude process → next refresh cleans the stale state file (`/proc` check)
- [ ] D-Bus: `gdbus call ... FocusClaudeSession '<session_id>'` raises and focuses the terminal hosting that session
- [ ] Stream Deck idle page shows one button per running session (robot icon, green/yellow/red); clicking it opens an action page with BACK / FOCUS / ACCEPT keys
- [ ] FOCUS key raises the matching gnome-terminal window and returns the deck to idle
- [ ] ACCEPT key (visible when the deck has ≥3 cols) sends Enter into the focused terminal via the extension's Clutter virtual keyboard
- [ ] Clicking a session sub-row in the pencil dropdown raises the matching gnome-terminal window
- [ ] Each session row has a "⤺ Set window…" sub-action: clicking it shows a 3 s notification, switching to a terminal during that window saves the new target (next focus click goes to that terminal)
- [ ] When a session is yellow / red, an "↵ Accept response (send Enter)" sub-action appears: clicking it focuses the terminal and synthesises an Enter key via Clutter's virtual keyboard (no external tool needed)

## Release

From the repository root:

- [ ] `npm test` passes (`node --test test/unit/*.test.js`, then `python3 -m unittest discover -s test/python`)
- [ ] `glib-compile-schemas --strict --dry-run schemas/` passes
- [ ] `msgfmt --check` passes on every `po/*.po`
- [ ] All sections above ticked
- [ ] `CHANGELOG.md` has an entry under `[Unreleased]`
- [ ] `README.md`, `README.fr.md` and `hooks/README*.md` regenerated from their `.base.md`: `pip install mmg`, then `mmg --yes README.base.md hooks/README.base.md`
- [ ] A change ERPLibre can see bumps the version of `CONTRACT.md` as its Versioning section says; a MAJOR bump is pushed together with ERPLibre's side
- [ ] Inside ERPLibre: `make test_gnome_extension` and ERPLibre's `test/test_erplibre_home_*.py` pass against this clone
