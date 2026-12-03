
# ERPLibre Home — GNOME Shell extension

A GNOME Shell extension that adds six indicators to the top bar: window
tiling and games, Claude Code sessions, a media list, ERPLibre instances,
SSH hosts of the network, and Elgato Stream Deck devices. It also exports
a D-Bus interface, through which the Stream Deck program of
[ERPLibre](https://github.com/ERPLibre/ERPLibre) tiles windows and follows
sessions from the deck's keys.

- UUID: `erplibre-home@technolibre.ca`
- GNOME Shell 45 to 51 (`shell-version` in `metadata.json`)
- License: AGPL-3.0-or-later (`LICENSE`)

ERPLibre Home is the desktop side of ERPLibre's personal environment;
[ERPLibre Home Mobile](https://github.com/TechnoLibre/technolibre_home_mobile)
is its mobile counterpart. The Stream Deck is one input device among
others: its program drives the extension through the public D-Bus
interface below, open to any other client, and the indicator menus work
without any deck.

The extension runs on its own. Inside an ERPLibre checkout it gains the
Stream Deck features: see [Inside ERPLibre](#inside-erplibre).

## Indicators

| Id          | Default icon                  | What it does                                                                 |
|-------------|-------------------------------|------------------------------------------------------------------------------|
| controller  | `input-gaming-symbolic`       | Tiling D-Bus + Games sub-menu + link to prefs                                |
| pencil      | `document-edit-symbolic`      | Open `gnome-terminal` running `claude` in a chosen path (Resume / Fresh / Custom) |
| media       | `video-x-generic-symbolic`    | Curated video / audio list opened via browser, `mpv --start=<position>`, VLC or Spotify |
| erplibre    | `network-server-symbolic`     | Local + remote ERPLibre instances; KeepassXC-driven Selenium / xdotool login |
| network     | `network-wired-symbolic`      | SSH host discovery (`nmap -p22` or `nc` fallback) + `~/.ssh/config` hosts    |
| device      | `input-tablet-symbolic`       | List of Elgato Stream Deck USB devices; start / restart of the deck program, hot reload of its code and of this extension; versions of the components with their commits |
| workspaces  | none (text)                   | Name of the active workspace, coloured; the workspaces as tiles laid out as Mutter lays them out (row, column or grid), click to switch; rename one or all (GNOME's own names), colour (automatic in workspace order, the theme's, the palette or a custom colour from a colour chooser), link to prefs |
| terminals   | `utilities-terminal-symbolic` | Terminal windows by screen (connector, monitor, GPU driving it), shells with folder, command and memory; new terminal, focus, close after confirmation; save and restore named layouts of the terminal windows |

Each indicator can be toggled in the preferences window. Without ERPLibre
around the extension, everything works except what starts ERPLibre's
programs: the controller's Games sub-menu (ERPLibre's game gallery) and
the device indicator's start and restart of the Stream Deck program. Those
entries say that the Stream Deck level is not installed.

The device menu's « ℹ Versions » submenu, just before « ⚙ Open prefs »,
gives one line per component, read each time the menu opens: the Stream
Deck program, the Python of its venv,
this extension, ERPLibre (`.erplibre-semver-version`), Odoo
(`.odoo-version`, when present) and GNOME Shell. A version kept in a git
clone carries its commit, `v1.9.a1b2c3d`; `?` stands for a version that
cannot be read. The Stream Deck program's line gives the version that
runs, from the record the deck writes at each start and reload
(`$XDG_STATE_HOME/erplibre-home/deck_running.json`, trusted while its
process runs and its command line names `erplibre_streamdeck`); when the deck clone on disk holds another commit, a line
« Stream Deck clone » gives the clone's version and commit, not loaded:
a reload of the deck loads it. Without a deck program running, the line
reads « not running » and « Stream Deck clone » gives the clone's
version. A deck program before contract 1.11 writes no record: the
extension then finds it by the deck lock
(`$XDG_RUNTIME_DIR/erplibre-home/deck.lock`, held as `tiler`), and the line reads « running, version not recorded »
beside the clone's. The extension's line gives the commit the running code
was loaded from; when its checkout has moved since, a line « Extension
checkout » gives the checkout's version and commit, not loaded yet:
the device menu's hot reload or a new login loads it. A
click on a line copies it, « Copy all » copies every line.

## Install

It needs GNOME Shell 45 to 51 (the `shell-version` list of
`metadata.json`: the Shell refuses another major), git,
`glib-compile-schemas` (package
`libglib2.0-bin` on Debian and Ubuntu) and, for the translations, `msgfmt`
(package `gettext`). The indicators call a terminal (`ptyxis`,
`gnome-terminal`, `xterm` or `kgx`, chosen by `terminal-app`), `nmap` or `nc`,
`mpv`, `keepassxc-cli` and `xdotool` when they are present; the custom
colour of a workspace needs `gjs` and GTK 4 (`gir1.2-gtk-4.0`). Clone the
repository anywhere, compile the schema and the translations, and link
the clone into the user's extensions directory under its UUID:

```bash
git clone https://github.com/TechnoLibre/erplibre-home-gnome-extension.git
cd erplibre-home-gnome-extension
glib-compile-schemas --strict schemas/
for po in po/*.po; do
  lang=$(basename "$po" .po)
  mkdir -p "locale/$lang/LC_MESSAGES"
  msgfmt --check -o "locale/$lang/LC_MESSAGES/erplibre-home.mo" "$po"
done
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/erplibre-home@technolibre.ca
./tools/enable_next_login.py erplibre-home@technolibre.ca
```

Then log out and back in: under Wayland, GNOME Shell finds a new extension
only at login, so `gnome-extensions enable` fails before it.
`tools/enable_next_login.py` writes the GSettings key the Shell reads at
login instead.

To update, `git pull`, run the two compile steps again and log out and
back in. To remove, `gnome-extensions disable erplibre-home@technolibre.ca`
and delete the link.

A change to `schemas/*.gschema.xml` takes effect only once
`glib-compile-schemas schemas/` has rebuilt `gschemas.compiled` and GNOME
Shell has loaded the extension again: log out and back in under Wayland,
or `Alt+F2`, `r` under X11. Until then the running extension reads the
former schema, and a new key is missing from it.

The pencil's Claude session badges need the hook described in
[hooks/README.md](hooks/README.md).

## Inside ERPLibre

ERPLibre clones this repository at `script/gnome-extension/erplibre_home/`
of a checkout, by Google Repo (manifest group `erplibre_home`) or by its
installer `script/install/install_erplibre_home.sh`, and follows `main`:
there are no release tags. From the checkout root:

| Target | |
|---|---|
| `make erplibre_home_install` | base level: clone, link, schema, translations, enable at next login |
| `make erplibre_home_install_extension` | the extension alone |
| `make erplibre_home_enable_extension` | enable at next login |
| `make erplibre_home_uninstall_extension` | disable, remove the link and the hot reload copies |
| `make erplibre_home_reload` | hot reload in the running session |
| `make erplibre_home_compile_locale` | compile `po/*.po` |
| `make erplibre_home_dev_nested` / `make erplibre_home_e2e_nested` | `dev_nested.sh` / `test/e2e_nested.sh` |
| `make claude_install_hooks` | `hooks/install_claude_hooks.py` |
| `make test_gnome_extension` | the tests below |
| `make erplibre_home_streamdeck_install` | ERPLibre's Stream Deck level |

The extension finds the checkout from its own path, links followed
(`lib/project-root.js`), and then starts ERPLibre's Stream Deck program,
its game gallery, its instances and its TODO menu. [CONTRACT.md](CONTRACT.md)
lists what each side relies on: the files, tools and D-Bus methods
ERPLibre uses, and the paths of ERPLibre the extension uses. A change
that breaks it bumps the contract's MAJOR version and goes to `main`
together with the matching change in ERPLibre.

The Stream Deck program is a repository of its own, which ERPLibre clones
at `script/stream_deck/deck/`. In an older checkout without that clone,
the extension finds the same program directly under `script/stream_deck/`
(`lib/deck-layout.js`).

ERPLibre also keeps the screenshots of the extension and of the deck, in
`script/stream_deck/screenshots/`, with the `capture.sh` that takes them.

## Preferences

`gnome-extensions prefs erplibre-home@technolibre.ca`

Pages: Buttons, Pencil, Media, ERPLibre, Network, Odoo inventory, Theming, Advanced, Sync, Log, Help, About.

## GSettings keys

Schema id `org.gnome.shell.extensions.erplibre-home`. Every key:

- `enable-controller`, `enable-pencil`, `enable-media`, `enable-erplibre`, `enable-network`, `enable-device`, `enable-summary`, `enable-workspaces`, `enable-terminals` (booleans; `enable-summary` defaults to `false`)
- `enable-film` (`b`), `films` (`s`) — deprecated, read once by the v1→v2 migration into `enable-media` and `media`
- `terminal-app` (`s`: `auto`, `ptyxis`, `gnome-terminal`, `kgx`) — the terminal every "open in terminal" action starts; `auto` takes the first of ptyxis, gnome-terminal, xterm, kgx, and a named terminal that is not installed falls back to `auto`; `terminals-sort` (`s`: `monitor`, `memory`) — order of the shells in the terminals menu; both stay out of the git sync
- `terminal-layouts` (`s`, JSON `{"version": 1, "layouts": [...]}`) — the saved layouts of terminal windows; `terminal-layout-autorestore` (`s`) — the name of the layout restored at login, empty = none; both stay out of the git sync
- `terminal-labels` (`s`, JSON `{"version": 1, "entries": [...]}`) — the names and colours given to terminal windows, see [Terminal names and colours](#terminal-names-and-colours); stays out of the git sync
- `workspace-colors` (`as`, by workspace index) — the colour of each workspace in the workspaces indicator: `#rrggbb`, `none` for the theme's colour, empty (or missing, or invalid) for the automatic colour, the palette taken in workspace order (workspace 1 gets the first colour); stays out of the git sync. The names are not a key of this extension: they are GNOME's `workspace-names` of `org.gnome.desktop.wm.preferences`, shared with the overview and the Workspace Indicator extension
- `workspace-layout` (`s`: `horizontal`, `vertical`, `grid`, default `horizontal`), `workspace-grid-fixed` (`s`: `rows`, `columns`, default `rows`: the side of the grid that is set), `workspace-grid-rows` and `workspace-grid-columns` (`i`, 2 to 8, default `2`), `workspace-grid-show-line` and `workspace-grid-show-column` (`b`, default `false`: in a grid, each workspace's name starts with its row, its column or both on the top-bar label, the menu tiles and the Stream Deck keys), `keep-active-when-locked` (`b`, default `true`: the layout keeps running while the screen is locked) — the layout of the workspaces, see [Workspace layout](#workspace-layout); all seven stay out of the git sync
- `auto-reload-on-commit` (`b`, default `false`), `auto-reload-run-tests` (`b`, default `false`), `auto-reload-clean` (`b`, default `true`) — the automatic hot reload on a new commit, see [Automatic hot reload](#automatic-hot-reload); all three stay out of the git sync
- `button-order` (`as`) — left-to-right ordering
- `panel-box` (`s`, default `left`) — `left` (right edge of the left section, just before the centre clock), `center` or `right`
- `panel-icon-spacing` (`i`, 0 to 12, default `4`) — padding in pixels on each side of this extension's top-bar buttons (the theme uses 12); lower brings the icons closer; set from Buttons → Top bar → Icon spacing, applied live; stays out of the git sync
- `paths`, `media`, `instances` (`s`, JSON arrays)
- `recent-paths` (`s`, JSON array) — the paths the pencil launched last, at most 10
- `media-active-tab` (`s`: `all`, `video`, `audio`), `media-sort-mode` (`s`: `last_played`, `alpha`, `play_count`, `rating`, `added`), `media-group-by` (`s`: `none`, `artist`, `album`, `genre`, `year`) — the media menu and library views
- `terminal-claude-cmd` (`s`, default `claude --resume`)
- `erplibre-auto-detect` (`b`, default `true`), `erplibre-local-pattern` (`s`, default `~/erplibre*`) — the local instances
- `network-cidrs` (`as`), `network-ssh-user` (`s`), `network-use-nmap` (`b`), `network-read-ssh-config` (`b`), `network-auto-refresh-sec` (`i`)
- `network-open-scan-age-sec` (`i`, default `3600`) — opening the network menu scans only when the last scan is at least this old, none has run since the extension started, or the last one found no network; otherwise it shows the kept results, and « Refresh scan » scans at once. `0` scans on every open
- `device-auto-refresh-sec` (`i`) — unused: the device menu follows the USB watch and has no timer; the key stays so that an older settings file still imports
- `icon-overrides` (`s`, JSON object keyed by indicator id)
- `enable-git-sync` (`b`), `git-sync-path` (`s`)
- `enable-icon-badges` (`b`, default `true`) — show count circles on top-bar icons; `badge-orientation` (`s`: `vertical`, `horizontal`)
- `enable-claude-state-watch` (`b`, default `true`) — watch Claude session state files for the pencil badge; `enable-claude-desktop-notify` (`b`, default `true`) — notify when a session needs attention
- `schema-version` (`i`), `migration-done` (`b`) — the migrations already run
- `workspace-grid-prefix-migrated` (`b`, default `false`) — set once `workspace-grid-show-line` has been carried over to its current meaning on this machine, see [Workspace layout](#workspace-layout); stays out of the git sync
- `inventory-destinations` (`s`, JSON array) — the Odoo instances that receive the Stream Deck inventory; no token there, the tokens live in the GNOME keyring
- `inventory-pilot` (`s`) — the id of the destination whose Odoo configures the Stream Deck, empty for none; `inventory-apply-request` (`s`) — written by the preferences to apply a revision or keep the local values, emptied by the extension

## Odoo inventory

The extension can report the Stream Decks of the workstation to one or
more Odoo instances that have the ERPLibre module `erplibre_streamdeck`:
which decks are plugged and since when, the deck program and the state of
its service, the system, and the versions of GNOME Shell, of the extension
and of the ERPLibre checkout. Odoo keeps the inventory and the history of
the plugs and unplugs; it never connects to the workstation.

In the preferences, page **Odoo inventory**:

1. add a destination: an instance of the ERPLibre indicator, or any Odoo
   by its URL, and its database. HTTPS is required, except to this
   machine (`localhost`, `127.0.0.0/8`, `[::1]`: a local instance, an SSH
   tunnel);
2. enroll it with a pairing code (in Odoo, **Stream Deck › My workstations
   › Add a workstation**: 8 characters, valid 10 minutes, used once), an
   API key, or a login and password;
3. its row then shows the status: up to date, offline with the events
   waiting, enrollment revoked, or refused with the reason. The menu of
   the device indicator says the same in one line.

Odoo returns a workstation token, which lives in the GNOME keyring
(libsecret schema `ca.technolibre.erplibre-home.inventory`) and nowhere
else; the code, key or password is sent once and never kept. **Unenroll**
revokes the token in Odoo and forgets it here, and the events still
waiting for that Odoo are dropped: they never reach a later enrollment;
**Remove** does the same, then deletes the destination and its state
file.

While Odoo is down or slow, the events wait in a queue per destination
(1000 events or 30 days) and reach Odoo with the time they happened: GNOME
Shell never waits for Odoo. A deck plugged or unplugged while the
inventory is stopped (screen locked, session closed) is reported at its
next start, dated then. The wire protocol is in
[CONTRACT.md](CONTRACT.md), section « Odoo inventory ».

### Odoo configuration

One destination at most, switched on as **Pilot** in its row, may
configure the Stream Deck: the deck program, the plugins turned off, the
session refresh and the games, and nothing else. Its Odoo sends a
revision in the reply to a report; nothing is written before the
employee's click. A new revision shows once as a notification with
**Apply**, as an entry of the device indicator's menu listing the keys
that change, and as an **Apply** button in the destination's row. At the
first pilot report Odoo may ask instead: **Use Odoo's settings** applies
its values, **Keep my settings** writes nothing and Odoo adopts the local
values; locked settings are then offered with **Apply** as usual.

Applying checks every value first (one outside the list refuses the whole
revision), then rewrites `~/.config/erplibre-home/streamdeck.conf` in one
atomic replacement, every other line kept, and restarts the deck service
when it runs and a setting other than the games changed. Odoo receives
`applied` or the refusal and its reason at once. A revision the file
already holds is reported applied without a notification, unless its
restart failed: it then stays offered until a click restarts the service.
`$XDG_STATE_HOME/erplibre-home/pilot.json` tells ERPLibre's TODO menu
which settings Odoo locked.

Odoo may also lay out the home keys of each deck model: which key opens
which plugin, which keys hold the dashboard, which stay black, with an
icon and a label. The extension sends Odoo the catalog of the deck
program of the checkout (its plugins with a home key, its icons, the
geometry of each model), read at its start and when the checkout's
commit changes. A layout whose action, icon or key the catalog does not
allow, or that names a plugin turned off, refuses the revision; once
clicked, `~/.config/erplibre-home/keymap.json` is written with
`streamdeck.conf`, both or neither, before one restart of the deck
service, which reads it at its start. Only the models Odoo lays out are
replaced there: the layout of another model, edited by hand, stays.

## Icon badges

Each visible indicator decorates its top-bar icon with small coloured
count badges, at most two, placed right of the icon: stacked with
`badge-orientation` `vertical` (the default), in a smaller font so that
two of them fit the top bar's height, side by side with
`horizontal`. While a count shows, the icon and its counts sit in one
rounded pill tinted with the most urgent count's colour, so a count
always reads as belonging to the icon on its left; an icon without a
count stays plain.

Per indicator:

- **controller** — number of Stream Deck devices currently detected
- **pencil** — first badge: configured paths; second badge (only when
  ≥1 Claude session is running): live session count; third badge
  (only when at least one session awaits user feedback): awaiting
  count, yellow on a `Stop` hook (assistant turn ended), red when a
  `Notification` hook is pending
- **media** — number of media entries in the catalogue
- **erplibre** — local + remote instance count
- **network** — `~/.ssh/config` hosts + last network scan host count
- **device** — number of Stream Deck devices
- **terminals** — number of terminal windows

Hovering an icon shows the same counts in words, the noun agreeing with
the count, singular for 0 and 1 in both languages: `0 deck`, `1 deck`,
`2 decks`, `3 terminals` (French `0 terminal`, `3 terminaux`).

The pencil dropdown also shows a per-row badge with the same colour for
each path that has running Claude sessions.

## Terminal names and colours

In the terminals menu, each window's sub-menu has **Rename…**, which
names the window (an empty name gives it back its title), and its
colours: **No colour** and the workspaces' palette. The window then
shows under its name, behind a dot of its colour, in the menu and on
the Stream Deck's terminals page, which renames and colours it too. The
names live in `terminal-labels`, on this workstation only. A window is
recognised by Mutter's stable sequence, which a restart of GNOME Shell
renumbers: a name then finds its window again by its terminal process
and its exact title, the one the window had when the menu or the Stream
Deck last read it, and stays unnamed when two windows of that process
share that title. The entry of a terminal process that has no window
left is dropped.

Each window line ends with its workspace as the workspaces indicator
names it: its GNOME name, preceded in the grid layout by its row, its
column or both when **Show the row number** or **Show the column
number** is on (`build · R1C2 · Code`, `L1C2` in French). The name is
whole there, never cut: a menu line has room the top bar and the tiles
lack. The open menu follows those switches as they change.

## Terminal layouts

**Save layout…** in the terminals menu records, under a name (the
number of screens is proposed), each ptyxis, gnome-terminal and kgx
window: its terminal, its screen by connector (`eDP-1`, `DP-3`…), its
workspace, its rectangle relative to that screen, its maximized and
fullscreen states, and the folders of its shells. **Layouts** restores
or deletes a saved one; replacing or deleting asks first.

A restore first moves the open terminal windows that match a saved one
(same terminal, then a matching title, then the nearest), then opens the
others one at a time, at most 20, and places each when it appears. A
saved window with folders only takes an open window whose title is the
same or names one of its folders; otherwise it opens anew, so its
folders are not lost. The windows are placed workspace by workspace,
in ascending order: with dynamic workspaces, a missing workspace takes
the empty last one or a new one after it, so windows saved together stay
together and the order of the workspaces is kept, without leaving an
empty workspace that GNOME would remove under them. A window saved on
every workspace by its own request is put back on every workspace; one
that was there only because it sat on a secondary screen, while
workspaces span the primary screen only, is not. A screen of another
size than the saved one gets the rectangles scaled to it.
gnome-terminal reopens the extra folders as tabs of the new window,
ptyxis and kgx add them as tabs once the window is focused; a terminal
without a tab option (xterm) opens up to two extra windows. A window whose screen is absent goes to the primary
screen, inside its bounds, and the closing notification counts it.

The folders are approximate: no terminal tells which tab is in which
window. A window gets the folder its title names, when one does; the
other folders of its terminal process are spread over its windows, so a
restore may regroup tabs differently.

**Restore at login** (Terminals group of the preferences) names a layout
restored once per session, five seconds after the first start of the
terminals indicator; a screen unlock or a reload does not restore again.
The session is the GNOME Shell process, identified by its start time,
so a runtime directory that outlives a logout (lingering, another open
session) does not prevent the next restore, and an indicator rebuilt
during the five seconds (panel rearranged, settings synchronised)
restores in its place.

## Workspace layout

Buttons → Workspace layout lays the workspaces out left to right
(GNOME's own layout, which the extension then leaves untouched), top to
bottom, or in a grid. The layout is Mutter's: the switch shortcuts move
through it, and the workspaces indicator draws its menu from it.

A grid fixes either its number of rows (**Fix: Number of rows**, the
default) or its number of columns, 2 to 8; the other side follows the
number of workspaces. Fixed rows fill the grid column by column, top to
bottom then the next column on the right: with 2 rows, 6 workspaces read
1 3 5 over 2 4 6. Fixed columns fill it row by row: with 2 columns,
1 2 over 3 4 over 5 6.

**Show the row number** and **Show the column number**, both off by
default and whatever side is fixed, start each workspace's name with
its row (`R2 · Workspace 5`), its column (`C3 · Workspace 5`) or, both
on, its row and column (`R2C3 · Workspace 5`), counted from 1. The
prefix shows on the indicator's top-bar label (the active workspace),
on each tile of its menu (that tile's own cell) and in `label` of
`GetWorkspaces`, which the Stream Deck's workspaces page shows on its
keys. The numbers are the cell Mutter places the workspace in, the one
Ctrl+Alt+arrows walks: in a grid wider than 8 columns, which the menu
draws in bands of 8 stacked top to bottom, the row is Mutter's, not the
tile's row in the menu. The prefix counts within the length of what
shows it, 32 characters on the top-bar label and in `label`, 14 on a
tile: it is never cut, the name is cut to the room it leaves, `…` last
(`R2 · Customer…` on a tile). A tile whose workspace keeps its default
name shows its number alone, after the prefix when there is one
(`R2 · 5`, `5`), since the default name cut to 14 reads the same on
every tile. The screen reader
hears the whole name.

**Show the row number** used to prefix the column when the columns are
fixed. At the first enable of this version, a machine with fixed
columns, the row switch on and the column switch off gets the column
switch on and the row switch off, so its labels keep their column; any
other setting is left as it is, and the change is made once
(`workspace-grid-prefix-migrated`).

| Layout        | Ctrl+Alt+arrows | Switch animation        | Overview, touchpad swipe |
|---------------|-----------------|-------------------------|--------------------------|
| Left to right | left, right     | GNOME Shell's           | GNOME Shell's, one row   |
| Top to bottom | up, down        | GNOME Shell's, vertical | GNOME Shell's, vertical (thumbnails a row) |
| Grid          | all four        | along the real direction, diagonals included (the extension's) | one row |

Top to bottom is native to GNOME Shell for the switch animation, the
overview and the touchpad swipe; the overview's workspace thumbnails and
the switcher popup shown by Ctrl+Alt+arrows stay a row in every layout.
GNOME Shell then ignores the left/right shortcuts, Super+Page Up/Down
included: use Ctrl+Alt+Up/Down.
A grid is held by Mutter, but GNOME Shell draws any layout other than a
single column as one row. The extension makes the switch animation slide
along the real direction by overriding, in grid mode only, four members
of GNOME Shell's workspace animation; the overview, the workspace
thumbnails and the touchpad swipe stay a single row. Should a GNOME
release rename one of these members, the grid keeps working with GNOME
Shell's sideways slide, and the log says so.

With dynamic workspaces, GNOME keeps a single empty workspace at the end
and removes an empty one in the middle, which would move every later
workspace to another cell. In grid mode the extension replaces that
policy: the lines up to the last workspace in use (the columns with
fixed rows, the rows with fixed columns) stay whole, even with empty
workspaces among them, and one empty line follows them, a column on the
right or a row below, so Ctrl+Alt+arrows from a workspace in use always
find a workspace. Opening a window in the empty line adds one after it;
standing in it adds none, so stepping further from there stays put. With
fixed rows, the column of the workspace you stand on stays whole. Once
a line past the empty one is empty and left, it goes. The extension also turns off GNOME's
workspace insertion in a grid: moving a window left from the first
workspace (Ctrl+Shift+Alt+Left) leaves it there, and a window dropped
between two overview thumbnails goes to the workspace after the gap.
Workspaces can still change place in three cases: while the screen is
locked with **Keep the workspace layout while the screen is locked**
off, GNOME's own policy removes empty workspaces in the middle; a GNOME
release whose workspace tracker no
longer matches keeps GNOME's policy, and one without the insertion call
keeps GNOME's insertion, each said in the log; a check that fails runs
GNOME's. A fixed number of workspaces avoids all three. The group also shows **Use R × C fixed
workspaces**, which switches GNOME to a fixed number of workspaces, and
**Back to dynamic workspaces** undoes it. These two
buttons are the only places that write GNOME's own settings
(`dynamic-workspaces`, `num-workspaces`); enabling or disabling the
extension never does. Disabling it writes GNOME's layout back.

**Keep the workspace layout while the screen is locked**, on by default
and shown outside the left-to-right layout, keeps the layout, the grid's
switch animation and its dynamic workspace policy running on the lock
screen: the grid and its workspaces are as they were at the unlock.
Nothing else of the extension runs there: the top-bar buttons, their
menus, the dialogs, the notifications and the D-Bus interface stop at
the lock and come back at the unlock, so the Stream Deck's calls fail
while the screen is locked, as they do while the extension is disabled.
Off, the layout stops at the lock: GNOME's layout and its own policy run
until the unlock, which with dynamic workspaces in a grid may remove an
empty workspace in the middle and move the windows that follow to other
cells.

## D-Bus

Object path `/org/gnome/Shell/Extensions/ERPLibreHome`, interface
`org.gnome.Shell.Extensions.ERPLibreHome`, on GNOME Shell's session bus
name `org.gnome.Shell`. [CONTRACT.md](CONTRACT.md) lists the methods
ERPLibre calls (tiling, timers, layouts, windows, Claude and mpv sessions,
hot reload). The menus also use:

- `OpenPath(s) -> b`
- `OpenMedia(s, s) -> b  (alias OpenFilm kept)` (player = `browser` | `mpv`)
- `OpenInstance(s, s) -> b` (action = `url` | `login` | `copy_user` | `copy_pass` | `open_keepass` | `start_server`)
- `ScanNetwork() -> s`
- `ListPaths() -> s`, `ListMedia() -> s  (alias ListFilms kept)`, `ListInstances() -> s`, `ListDevices() -> s`

`ListInstances` gives the remote instances, then the local ones detected,
each with the id `OpenInstance` takes (`local:<path>` for a local one).
For example, the paths of the pencil:

```bash
gdbus call --session --dest org.gnome.Shell \
  --object-path /org/gnome/Shell/Extensions/ERPLibreHome \
  --method org.gnome.Shell.Extensions.ERPLibreHome.ListPaths
```
For the Stream Deck's surveillance and doctor pages (contract 1.6):

- `TrackerStatus() -> s` and `AddTrackerTimerWithReason() -> s`: JSON
  with `ok` and a `reason` (`tracker_absent`, `tracker_disabled`,
  `tracker_error`, `tracker_api_changed`) where `ListTrackerTimers` and
  `AddTrackerTimer` answer only `[]` or empty text.
- `ShowProbeLog(s probe_id, s payload_json) -> b` and
  `ShowAlertHistory(s payload_json) -> b`: a window in the Shell with the
  state and the history of one probe, or the alerts of every probe,
  newest first, details in monospace, with **Copy** (to the clipboard)
  and **Close**. The payload is shown as plain text, 64 KiB and 200
  entries at most; CONTRACT.md gives its format.

For the Stream Deck's workspace page (contract 1.7):

- `GetWorkspaces() -> s`: JSON with the active index, the count, each
  workspace's name, colour (`#rrggbb`, empty for the theme's), top-bar
  label (with the row and column prefix the switches ask for), cell in
  Mutter's grid and place (`R2C3` in a grid, `C3` in a row, `R3` in a
  column, whatever the switches), the layout and whether workspaces are
  dynamic.
- `RenameWorkspace(i index) -> b`: opens the workspaces indicator's
  rename dialog for that workspace, `-1` for the active one, and answers
  at once.
- `ActivateWorkspace(i index) -> b`: switches to that workspace.

Both answer false for an index out of range.

For the Stream Deck's tiling page (contract 1.8):

- `GetFocusedWindowRect() -> s`: JSON with the focused window's frame,
  the work area of its monitor, the monitor's index, its maximized flags
  and whether it is fullscreen; `{"ok": false}` without a focused window.
  The deck draws the window over its grid with it.
- `TileWindow(i cols, i rows, i col1, i row1, i col2, i row2) -> b`
  takes the window out of fullscreen and of its maximized state, places
  it again while that state settles, and moves it back inside the work
  area when the application keeps it larger than its box (a minimum
  size). It answers false for a grid of fewer than one column or row.

For the Stream Deck's terminals page (contract 1.9):

- `ListTerminals() -> s`: JSON with the palette offered and each
  terminal window: its id (the one `FocusWindowById` takes), terminal,
  title, the name and colour given to it, the label shown, workspace,
  monitor and whether it has the focus, by workspace then id.
- `RenameTerminal(s id) -> b`: opens the dialog that names that window,
  prefilled, and answers at once; it shares one dialog with
  `RenameWorkspace`.
- `SetTerminalColor(s id, s color) -> b`: gives it a `#rrggbb`, or
  clears it with an empty text.

Both answer false for an id that names no terminal window.

For the Stream Deck's window layouts, per screen (contract 1.10):

- `ListWindows() -> s`: JSON with every window, its frame, workspace and
  monitor as before, and now its screen (connector, index, name and
  size), its frame relative to that screen, whether it is fullscreen,
  sticky or on every workspace, and its terminal (ptyxis, GNOME
  Terminal, Console) or null.
- `CaptureLayout(s options) -> s`: the same, each window with `cwds`;
  with `{"terminals": true}`, each terminal window gets the folders of
  its shells, read as the terminals menu's layouts read them.
- `RestoreLayout(s payload) -> i`: `{"windows": [...], "workspaces":
  true, "terminals": false}` puts each saved window back on its own
  screen, found by connector even when the screens were rearranged,
  scaled to a screen of another size, on the primary screen when its
  screen is absent; maximized and fullscreen windows get that state
  back once their rectangle has settled. `workspaces` (true by default)
  also puts each window back on its workspace; `terminals` (false by
  default) reopens a saved terminal that is no longer open, with its
  terminal, in its folder, then places it; an open terminal is told by
  its title or by the folders of its shells, so one whose title changed
  is placed, not opened again. It answers the windows placed plus the
  terminals whose reopening started.
- `ApplyLayout(s json) -> i` takes the array of windows alone, the
  workspaces on and the terminals off. A window saved before 1.10,
  without its screen, goes back to its absolute coordinates.

Since contract 1.13 a layout also keeps the order of the windows and the
size of the maximized ones:

- each window carries `focused`, true for the one that had the focus;
  a restore raises the windows it placed in their saved stacking order,
  bottom first, and the focused one last, which also gets the focus if
  it is on the active workspace (a restore never switches workspace to
  give it). Once the last reopened terminal is open, the reopened ones
  are raised in that order, and the focused window takes the focus
  back only if it is still on a window of the restore: a window brought
  up meanwhile keeps it;
- a window maximized in both directions carries `restore_rect`, the
  frame it takes back when it leaves that state, relative to its
  screen. Mutter keeps that frame but does not expose it, so the
  extension follows every window from its start and keeps its last
  frame out of the maximized, tiled and fullscreen states. A window
  already maximized when the extension started, or opened maximized,
  has none (`null`) until it leaves that state once. A window moved to
  another screen while maximized takes its frame along, at the same
  place on its new screen. A restore places a
  window on its `restore_rect` and then maximizes it, so un-maximizing
  it gives the saved size; one without it is not resized, only moved to
  its screen and maximized, and keeps the size it has;
- a terminal's folders reopen as tabs of one window: gnome-terminal in
  the command that opens the window, ptyxis and kgx with `--tab` once
  the new window has the focus. Which folder is in which window of one
  terminal process stays approximate, as for the terminals menu's
  layouts.

## KeepassXC

Per ERPLibre instance: `keepass_db`, `keepass_keyfile` (optional), `keepass_yubikey_slot` / `keepass_yubikey_serial` (optional), `keepass_entry`. Master password is held in memory for 5 minutes after a successful unlock.

## Auto-login methods

- `selenium` — runs the instance's `script/selenium/web_login.py` with its `.venv.erplibre/bin/python`. Falls back to `xdotool` if the venv is missing.
- `xdotool` — experimental. Open URL, type user, Tab, type password, Return.
- `none` — hide the auto-login menu item.

## Automatic hot reload

Preferences → Advanced → Automatic hot reload, off by default. Turned on,
the extension watches the git repository of the checkout it runs from
(`.git`, a linked worktree's gitdir included) and loads each new commit,
a new HEAD, into the running GNOME Shell, without logging out. Saving a
file does nothing; committing it does. Commits made while the switch is
off come with the next one.

Before loading, the commit is checked, each step a process of its own
with a time limit: the syntax of `extension.js`, `prefs.js` and every
`.js` file of `lib/`, `indicators/` and `ui/`
(`gjs -m tools/check-syntax.js`, else `node --check`), then `glib-compile-schemas --strict --dry-run` on
`schemas/`, then, with `auto-reload-run-tests`, the node unit tests
(skipped, with a journal line, when node is not installed). A failed step keeps the running version and writes the reason to the GNOME
Shell journal (`auto-reload: … not loaded, running version kept: …`);
that commit is not tried again.

A commit that passes is built as a copy named
`erplibre-home-reload-<seconds>@technolibre.ca`, as
« Reload GNOME extension (hot reload) » does, with its schemas and
translations compiled into the copy and the commit it was built from in
its `reload-head` file; GNOME Shell loads it in place of the running
one. The newest copy is also the one the next login starts. A copy that
does not reach the enabled state is removed and the previous one enabled
again. With `auto-reload-clean`, on by default, the older copies are
then removed; the installed UUID and the running copy never are. Off,
each reload leaves its copy behind, and `HotExit` or
`make erplibre_home_reload_clean` in ERPLibre removes them.

A commit that changes what GNOME Shell reads only at login in
`metadata.json` (`uuid`, `shell-version`, `session-modes`,
`settings-schema`) is not reloaded: a notification asks to log out and
back in, once per commit, and the copy the next login starts gets that
commit's `metadata.json`, schemas and translations.

## Limitations

- DRM streaming sites (Netflix, Crunchyroll, etc.) only work via the browser launcher.
- Network scan does not require root but cannot find SSH on non-default ports.
- Git sync resolves conflicts as last-write-wins; manual merges may be required.
- In a grid layout, the overview, the workspace thumbnails and the touchpad swipe show a single row; only the switch animation follows the grid.
- In every layout, the overview's workspace thumbnails and the switcher popup shown by Ctrl+Alt+arrows stay a row, top to bottom included.

## Development

`./dev_nested.sh` starts a nested GNOME Shell with the extension, in a
sandbox under `$XDG_RUNTIME_DIR/erplibre-home-nested/`: closing its window
discards everything, the parent session is not touched. A running
extension reloads itself from a copy under a new UUID:

```bash
gdbus call --session --dest org.gnome.Shell \
  --object-path /org/gnome/Shell/Extensions/ERPLibreHome \
  --method org.gnome.Shell.Extensions.ERPLibreHome.HotReload
```

`DEBUG.md` maps symptoms to logs and probes; `ARCHITECTURE.md` describes
how the indicators, the D-Bus interface and the state files fit together.

`README.md`, `README.fr.md` and `hooks/README*.md` are generated from
the `README.base.md` next to them by mmg: edit the `.base.md`, then run
`pip install mmg` once and `mmg --yes README.base.md hooks/README.base.md`.

## Tests

The unit tests need Node.js 22 or later and Python 3, nothing else; they
run in a clone on its own as well as inside ERPLibre:

```bash
npm test                                   # both suites below
node --test test/unit/*.test.js            # the GJS code, gi:// faked
python3 -m unittest discover -s test/python  # tools/, hooks/, names
glib-compile-schemas --strict --dry-run schemas/
```

`test/e2e_nested.sh` starts a headless GNOME Shell on a private bus and
checks that the extension becomes active, answers on D-Bus and mounts
every indicator. `test/manual.md` is the manual checklist.

### Verdicts in the requirement registry

`npm test` can send the verdict of each test to the requirement registry
of an Odoo instance that has the `erplibre_devops_requirement` module. A
requirement proved by a test of this repository lists a *Node test* line
with the reference
`erplibre-home-gnome-extension:test/unit/<file>::<test name>`, or a
*Repository unit test* line with the reference
`erplibre-home-gnome-extension:test/python/<file>::<Class>::<method>`.
After the suites, `test/run_suites.py` writes the verdict of each
declared reference that ran, one call per reference; a test that no
requirement cites costs no call. A declared test missing from a file
that ran to the end is noted as an error: it was renamed or deleted, and
its reference is to update.

Four environment variables turn it on, all four or none. The login is a
user of the *Requirement test runner* group, and the key is that user's
API key. `read -rs` reads the key without showing it and keeps it out of
the shell history:

```bash
export ERPLIBRE_REQUIREMENT_URL=https://odoo.example.com
export ERPLIBRE_REQUIREMENT_DB=registry
export ERPLIBRE_REQUIREMENT_LOGIN=test_runner
read -rs ERPLIBRE_REQUIREMENT_KEY && export ERPLIBRE_REQUIREMENT_KEY
npm test
```

The URL must be HTTPS. Plain HTTP is accepted only for a loopback
address, such as an SSH tunnel to the instance, because the key travels
with every call. The suites themselves do not receive these variables.
Each sent log has the key masked, paths relative to the repository, and
the home directory shown as `~`.

Without these variables, `npm test` runs the two commands above as they
are, opens no connection and prints nothing more. With them, the output
is the same plus one line. A failed send prints one warning line and
stops. The exit code is always the suites' own, and the key is never
printed.

## Internationalisation

The extension ships English (source) and French translations. GNOME
shell auto-picks the right one based on the system `LANG` (e.g.
`LANG=fr_CA.UTF-8`).

- `po/erplibre-home.pot` — extraction template; regenerate after
  adding new `_()` strings.
- `po/en.po`, `po/fr.po` — per-language catalogues.
- `locale/<lang>/LC_MESSAGES/erplibre-home.mo` — compiled binary
  catalogues read at runtime; ignored by git, built at install.

To add a language, copy `po/en.po` to `po/<lang>.po` (e.g. `po/de.po`),
translate every `msgstr "…"`, compile it with the `msgfmt` loop of
[Install](#install) (or `po/compile_locales.py`, which needs
`python3-polib`) and reload the extension. GNOME picks `<lang>` when the
system locale matches.

## License

AGPL-3.0-or-later, see `LICENSE`. © TechnoLibre.