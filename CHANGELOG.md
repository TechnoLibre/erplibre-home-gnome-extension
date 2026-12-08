# Changelog

All notable changes to the ERPLibre Home GNOME extension. Format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project loosely follows semver — major bumps reserved for schema
migrations that are not auto-applied.

## [Unreleased]

### Deprecated
- `tools/migrate_legacy.py` is removed in contract 2.0, the first MAJOR
  once every supported ERPLibre release installs the extension under its
  current identity; its test, its call in ERPLibre's installer and its
  CONTRACT.md entry go with it (CONTRACT.md, Versioning).

### Removed
- The Device page of the preferences, which only listed the decks the
  device menu already lists, and the device menu's auto-refresh timer:
  the USB watch of the inventory service (udev events, else its `lsusb`
  poll) keeps the menu current, and « Re-scan USB » scans at once.
  `device-auto-refresh-sec` stays in the schema, unused, so that an
  older settings file still imports.

### Added
- Contract 1.15: `ListInstances` and `OpenInstance` are part of the
  contract, so the deck's Odoo page can rely on them; their records and
  actions are stated in CONTRACT.md (What ERPLibre relies on, item 3).
- Deck window layouts (contract 1.13): each window record carries
  `focused` and, maximized in both directions, `restore_rect`, the
  frame it takes back out of that state. `lib/unmaximized-rects.js`
  keeps that frame, which Mutter does not expose, for every window
  seen out of the maximized state since the extension started, moved
  with the window when it goes maximized to another monitor.
  `RestoreLayout` places a maximized window on it before maximizing it,
  and keeps the own frame of one without it instead of resizing it to
  the work area; it raises the windows it placed in saved stacking
  order with the focused one last (focused only on the active
  workspace); once its reopened terminals are open, it raises them in
  that order and gives the focus back only if it is still on a window
  of the restore.
- kgx reopens the extra folders of a saved terminal window as tabs
  (`kgx --tab --working-directory=…` once the window has the focus),
  in the deck's layouts and the terminals menu's, instead of up to two
  extra windows.
- Device menu → « ℹ Versions », just before « ⚙ Open prefs »: one line
  per component, read each time the menu opens, never on a timer — the
  Stream Deck program that runs, read from the deck's
  `$XDG_STATE_HOME/erplibre-home/deck_running.json` (deck contract
  1.11) and trusted only while its pid runs the deck program (its
  `/proc/<pid>/cmdline` names `erplibre_streamdeck`), with a « Stream Deck
  clone » line when the deck clone holds another commit, not loaded:
  reload the deck, and « not running » with the clone's version when
  no deck program runs (contract 1.14); the Python of
  its venv, this extension, ERPLibre (`.erplibre-semver-version`), Odoo
  (`.odoo-version`, when present) and GNOME Shell. A version kept in a
  git clone carries its 7-character commit (`v1.9.a1b2c3d`), `?` stands
  for one that cannot be read. The extension's line gives the commit the
  running code was loaded from; a checkout that has moved since adds an
  « Extension checkout » line, not loaded yet: hot reload or log out
  loads it. A click copies a line,
  « Copy all » every line. No D-Bus or settings change.
- Terminals indicator: hovering its icon shows the number of terminal
  windows (`3 terminals`, French `3 terminaux`), as the other
  indicators show theirs. Each window line of its menu names the
  workspace as the workspaces indicator does, row and column first when
  **Show the row number** or **Show the column number** is on in the
  grid layout (`build · R1C2 · Code`, `L1C2` in French); the open menu
  follows those switches and the layout keys as they change.
- Contract 1.12. Workspace layout → **Show the column number**, a new
  switch beside **Show the row number**, grid only, sets
  `workspace-grid-show-column` (`b`, default false, out of the git
  sync): each workspace's name starts with its column (`C3 · Workspace
  5`), and with both switches on with its row and column
  (`R2C3 · Workspace 5`, `L2C3 · …` in French), on the top-bar label,
  the menu tiles and `label` of `GetWorkspaces`. `GetWorkspaces` also
  answers each workspace's `place`, its cell named by the layout
  whatever the switches: `R2C3` in a grid, `C3` in a row, `R3` in a
  column (French `L2C3`, `C3`, `L3`).
- Automatic hot reload on a new commit (Preferences → Advanced, off by
  default): while `auto-reload-on-commit` is true the extension watches
  the git repository of its checkout and loads each new HEAD as a
  reload copy, after checking the syntax of `extension.js`, `prefs.js`
  and the `.js` files of `lib/`, `indicators/` and `ui/`
  (`tools/check-syntax.js` under `gjs -m`, else `node --check`) and the
  schema (`glib-compile-schemas --strict --dry-run`), plus the node unit
  tests with `auto-reload-run-tests`. A failed check keeps the running
  version and journals why. The copy gets its own compiled schemas and
  catalogs; one that does not start is removed and the previous UUID
  enabled again; `auto-reload-clean` (on by default) removes the older
  copies. A commit that changes `uuid`, `shell-version`,
  `session-modes` or `settings-schema` in `metadata.json` is not
  reloaded: a notification asks for a new login, once per commit. The
  three keys stay out of the git sync. Contract 1.11.
- Window layouts per screen, for the Stream Deck's layout page:
  `ListWindows()` gives each window its screen (connector, index, name,
  size), its rectangle relative to that screen, whether it is
  fullscreen, sticky or on every workspace, and its terminal.
  `CaptureLayout(options)` adds the folders of each terminal's shells
  with `{"terminals": true}`. `RestoreLayout(payload)` puts each window
  back on its own screen even when the screens were rearranged, scales
  it to a screen of another size, sends the windows of an absent screen
  to the primary one, sets the maximized and fullscreen states once the
  rectangle has settled (a TilePlacement), moves the windows to their
  workspaces only with the `workspaces` option (on by default), and,
  with the `terminals` option, reopens each saved terminal that is
  closed in its folder before placing it; an open terminal is told by
  its title or, probed before the restore, by its shells' folders, and
  a terminal still to appear from an earlier restore is not reopened. `ApplyLayout` restores a slot
  saved before as it did. The restore code of the terminals menu's
  layouts moves to `lib/window-restore.js`, shared by both; a
  TilePlacement's `onDone` now receives why it ended. Contract 1.10.
- Terminal names and colours: each window of the terminals menu has
  **Rename…** and its colours (No colour and the workspaces' palette),
  and shows its name behind a dot of its colour. They are stored in the
  new local key `terminal-labels`, kept out of the git sync, and find
  their window again after a Shell restart by its terminal process and
  exact title, which the store follows as the window's title changes. On D-Bus, for the Stream Deck's terminals page:
  `ListTerminals()` lists the terminal windows with their name, colour,
  workspace and focus, `RenameTerminal(id)` opens the rename dialog
  (shared with `RenameWorkspace`) and `SetTerminalColor(id, color)`
  colours one. Contract 1.9.
- `GetFocusedWindowRect()`, on D-Bus: the focused window's frame, the
  work area of its monitor, the monitor's index, its maximized flags
  and whether it is fullscreen, as JSON, for the Stream Deck's tiling
  page, which draws the window over its grid. Contract 1.8.
- Preferences, Sync: a **Browse…** button beside « Sync repo path »
  opens a folder chooser, on the current `git-sync-path` when it is an
  existing folder, and writes the chosen folder to `git-sync-path`.
- Preferences, Pencil › Paths: **Add folders…** opens a folder chooser
  that accepts several folders; each one not listed yet becomes a path
  entry labelled by its folder name, as the panel's Add path makes one.
  The group's description says what Add folders… and the Pencil menu's
  Add path… each add.
- The device indicator's menu holds the deck program's entries at its
  top level, with or without a deck listed: **Restart deck program**
  (**Start deck program** when no program can be restarted, or when the
  unit is stopped), **Reload deck code (hot reload)** and **Reload GNOME
  extension (hot reload)**. The deck code reload sends SIGHUP to the
  unit's main process (`systemctl --user kill --kill-who=main -s HUP`,
  which needs no `ExecReload` in the unit), and shows only while the
  unit runs. A program that does not catch SIGHUP would die of it, and
  `Restart=on-failure` does not start a program ended by SIGHUP: the
  entry reads `SigCgt` in `/proc/<MainPID>/status`, and restarts the unit
  instead, with a notice, for such a program and for the controller,
  which catches SIGHUP without reloading. After the signal, the unit's
  journal gives the program's answer in a notice: code reloaded, reload
  refused with the old code kept (and why), reloaded code that failed to
  start, or no answer. A unit state that cannot be read reloads nothing
  and says so. The extension reload runs the
  `HotReload` of the D-Bus interface. The unit's state is read each time
  the menu opens. A deck's submenu keeps **Status** and **Show
  details**; its **Start deck program** and **Restart deck** are gone.
- The workspace layout keeps running while the screen is locked.
  `metadata.json` lists the `unlock-dialog` session mode, so GNOME Shell
  no longer disables the extension at the lock. Entering the lock screen
  stops everything the user sees or calls: the indicators and their
  menus, every open dialog of the extension, whether a menu or D-Bus
  opened it (closed without running its action), the notification source, the D-Bus object (calls
  fail as while the extension is disabled), the git sync, the Claude
  state watch and the inventory service; the unlock starts them again.
  Mutter's layout, the grid switch animation and the grid's dynamic
  workspace policy stay, so an empty workspace in the middle of a grid
  is no longer removed while locked. `keep-active-when-locked` (`b`,
  default true, out of the git sync) turns that off: GNOME's layout and
  policy then run until the unlock, as before. Workspace layout →
  **Keep the workspace layout while the screen is locked**, shown
  outside the left-to-right layout; the dynamic-workspaces note says
  which rule runs while locked. The key applies at once.
- Contract 1.7, for the Stream Deck's workspace page.
  `GetWorkspaces() -> s` answers JSON with the active index, the count,
  each workspace's name, colour (`#rrggbb`, empty for the theme's),
  top-bar label (line prefix included when it is on) and cell in
  Mutter's grid, the layout (`mode`, `fixed`, resolved `rows` and
  `columns`, `vertical`) and `dynamic`. `RenameWorkspace(i) -> b` opens
  the workspaces indicator's rename dialog for a workspace (`-1`: the
  active one), one at a time, and answers before the user types;
  `ActivateWorkspace(i) -> b` switches workspace. Both answer false for
  an index out of range.
- Workspace layout: a fifth row, **Show the row number** (**Show the
  column number** when the columns are fixed), grid only, sets
  `workspace-grid-show-line` (`b`, default false, out of the git sync).
  On, the workspaces indicator's top-bar label starts with the 1-based
  line of the active workspace along the fixed side, as Mutter places
  it (in a grid wider than 8 columns, drawn in bands in the menu, Mutter's
  row, not the tile's): `R2 · Workspace 5` for its row with fixed rows (`L2 · …` in
  French), `C2 · Workspace 5` for its column with fixed columns. The
  same key prefixes each tile of the menu with that tile's own line, and
  `label` of `GetWorkspaces` carries it for each workspace, which the
  Stream Deck's workspace keys show. The prefix precedes the truncated
  name, so it always shows; the screen reader hears it with the whole
  name.
- Contract 1.6, for the Stream Deck's surveillance and doctor pages.
  `TrackerStatus() -> s` and `AddTrackerTimerWithReason() -> s` answer
  JSON with `ok` and the reason of a failure (`tracker_absent`,
  `tracker_disabled`, `tracker_error`, `tracker_api_changed`), so a
  missing Tracker no longer reads as an empty list of timers;
  `ListTrackerTimers`, `AddTrackerTimer` and `ResetAllTrackerTimers` keep
  their answers for older decks. `ShowProbeLog(s, s) -> b` and
  `ShowAlertHistory(s) -> b` open a dialog with the state and history of
  a probe, or of every probe, newest first, details in monospace, with
  Copy and Close; the payload (64 KiB, 200 entries at most) is validated
  and shown as plain text, never as markup.
- Workspaces indicator (`workspaces`, on by default, first in the default
  `button-order`): the name of the active workspace in bold in the top
  bar, in that workspace's colour, following switches, added and removed
  workspaces live. The names are GNOME's own `workspace-names` key
  (`org.gnome.desktop.wm.preferences`), shared with the overview and the
  Workspace Indicator extension: index = workspace index, unnamed =
  "Workspace N", trailing empty entries dropped on write. The colours are
  `workspace-colors` (`as` by workspace index: `#rrggbb`, `none` = the
  theme's colour, empty or invalid = automatic, the eight colours of the
  palette taken in workspace order), out of the git sync. Its menu draws every
  workspace as a tile laid out as Mutter lays them out (GNOME's
  open-ended row, wrapped every 6; a column, wrapped every 10; or the
  grid, row by row or column by column as Mutter fills it, cut into
  bands of 8 columns stacked top to bottom when it is wider), framed in its
  colour, the active one filled, and switches on a click (the trailing
  empty one of dynamic workspaces is dimmed); renames
  the active workspace or all of them in one dialog, without switching;
  and colours the active one: automatic (in order), the theme's colour,
  one of eight colours, or Custom…, a GTK 4 colour chooser
  (`tools/pick-color.js`, run by `gjs -m` as an asynchronous subprocess,
  one at a time, raised and focused once shown, also under Wayland where
  its app id arrives after its creation, killed when the indicator goes)
  whose answer colours the workspace active at the click, even after an
  earlier dynamic workspace is removed, and nothing once that one is gone.
  The Buttons page of the preferences has, per workspace, a name entry, a
  colour picker, a theme colour toggle and a reset to automatic. A
  stored `button-order` gets the indicator appended at its end.
- Workspace layout (`workspace-layout`: `horizontal`, `vertical` or
  `grid`; `workspace-grid-fixed`: `rows`, the default, or `columns`;
  `workspace-grid-rows` and `workspace-grid-columns`, 2 to 8, default 2;
  all out of the git sync). `horizontal`, the default, leaves GNOME's layout untouched.
  `vertical` sets one column through Mutter's `override_workspace_layout`
  (rows -1), which GNOME Shell runs top to bottom for the switch
  animation, the overview, the swipes and Ctrl+Alt+Up/Down; the
  overview's workspace thumbnails and the Ctrl+Alt+arrows switcher popup
  stay a row in every layout. `grid` sets the fixed side and the other
  side the workspace count needs, written again when the count changes:
  fixed rows are filled column by column (`vertical_layout` true, 2 rows:
  1 3 5 over 2 4 6), fixed columns row by row; the workspaces indicator
  draws its tiles in the same order. Mutter moves through the grid with Ctrl+Alt+arrows, and the
  switch animation, which GNOME Shell slides sideways for anything but a
  single column, slides along the real direction, diagonals included;
  the overview and the swipe gestures stay a single row. When GNOME
  Shell lacks one of the members the grid animation overrides, it logs
  once and is not tried again until the layout leaves grid. disable() writes
  GNOME's layout back (one row) when it had been changed. GNOME's
  `dynamic-workspaces` and `num-workspaces` are never written by
  enable/disable: the preferences' Workspace layout group offers, for a
  grid, an explicit « Use R × C fixed workspaces » button and « Back to
  dynamic workspaces ».
- Grid on dynamic workspaces: GNOME's tracker kept one empty workspace at
  the end and removed empty ones in the middle, so a grid had no row to
  go down to and its windows changed cells. In grid mode with
  `dynamic-workspaces` on, the extension replaces the tracker's
  `_checkWorkspaces` (`GridDynamicWorkspaces`): the lines up to the last
  used workspace (columns with fixed rows, rows with fixed columns) stay
  whole and one empty line follows them, a column on the right or a row
  below (`gridWorkspacePlan`), extra lines are removed from the end only.
  The active workspace is kept but sizes nothing, as in GNOME's check, so
  standing in the empty line adds none; with fixed rows its column is
  kept whole, as Mutter's switch sound misses the end of a ragged last
  column. It also turns
  `WindowManager.insertWorkspace` into a no-op in the grid: GNOME's moved
  every window at or after the insertion one index up (the keyboard
  prepend at the first workspace, a drop between overview thumbnails).
  GNOME's emptiness rules, pause and minimum are kept; a tracker of
  another shape leaves GNOME's policy in place and logs once. Workspaces
  still change place while the screen is locked with
  `keep-active-when-locked` off (GNOME's check runs), on the fallback to
  GNOME's check and on a Shell without `insertWorkspace`; a fixed number
  avoids it.
- Terminals indicator (`terminals`, on by default, before `controller` in
  the default `button-order`; its badge counts the ptyxis, gnome-terminal
  and kgx windows). Its menu opens a new terminal window in the home
  folder, the ERPLibre checkout or a recent folder; lists the windows by
  screen, with the connector, the monitor name and the GPU driving that
  screen (from `/sys/class/drm` and pci.ids; the GPU rendering a window
  may be another one), each window labelled with its workspace's name
  (GNOME's `workspace-names`, "Workspace N" when unnamed); lists the shells with their folder, foreground
  command and memory, by terminal process or by memory
  (`terminals-sort`); shows each terminal process's own memory, shared
  by its windows, and a total. A window can be focused or closed, a
  shell focused (its terminal's last window) or sent SIGHUP; each close
  asks for confirmation first. Nothing is read while the menu is closed.
- Terminal layouts: the terminals menu saves the terminal windows
  under a name (**Save layout…**, the number of screens proposed;
  replacing a name asks first) and restores or deletes one
  (**Layouts**, deleting asks first). An entry records the terminal,
  the screen by connector (index and monitor name as hints), the
  workspace, the rectangle relative to that screen, the maximized and
  fullscreen states, and shell folders, given to the window whose title
  names them and spread otherwise: no terminal tells which tab is in
  which window. A restore moves the matching open windows, then opens
  the others one at a time (20 at most), each placed once Mutter shows
  it; gnome-terminal reopens extra folders as tabs in one command, ptyxis
  with `--tab` once the window is focused, kgx as up to two extra
  windows. A window whose screen is absent goes to the primary screen,
  clamped inside it, and the closing notification says how many did.
  Windows are placed by ascending saved workspace; with dynamic
  workspaces a missing one takes the empty last workspace or one
  appended after it, so windows saved together stay together and no
  empty workspace collapses under them; with a fixed number the last one
  takes the window. Only a window that asked to be on every workspace
  is made sticky again, not one shown on all of them because it sat on
  a secondary screen. A saved window with folders adopts only an open
  window whose title matches; the rectangles are scaled when the screen
  size differs from the saved one. Layouts live in `terminal-layouts`
  (versioned JSON; a malformed value reads as empty, one from a newer
  version is never written over); `terminal-layout-autorestore` names
  one restored once per session, chosen in the preferences, which also
  list and delete the layouts. The session is the Shell process: a
  directory under `$XDG_RUNTIME_DIR/erplibre-home/` named after its start
  time marks it, and the pending restore survives an indicator rebuilt
  during the delay. Both keys stay out of the git sync.
- `terminal-app` (`auto`, `ptyxis`, `gnome-terminal`, `kgx`): the
  terminal of every "open in terminal" action (controller, ERPLibre,
  network, pencil, terminals). `auto` and the fallback now try ptyxis first, then
  gnome-terminal, xterm and kgx, so these actions work on a host that
  has only ptyxis. The key stays out of the git sync.
- Odoo key layouts (contract 1.4, protocol 1.2): the report carries
  `state.deck_catalog`, the output of the deck program's `--catalog`
  (run with the checkout's Stream Deck venv at the start and when the
  checkout's commit changes, abandoned after 10 s, left out past 32 KiB),
  and the pilot's `current.key_layouts`, the sha256 of each layout of
  `~/.config/erplibre-home/keymap.json`. A revision's `key_layouts` is
  checked against the format and the catalog when it comes and at the
  click (`invalid:key_layouts` otherwise), then `keymap.json` is written,
  mode 0644, after `streamdeck.conf`, which is put back when it cannot
  be, before one restart of the deck unit. Only the models of
  `key_layouts` are replaced: the file's layouts of the other models
  stay as they are, and a `keymap.json` that cannot be read is not
  written over. The fixtures of
  `test/fixtures/keymap/` are shared with ERPLibre.
- Odoo configuration, applied: a destination switched on as **Pilot** in
  the preferences (one at most, none by default) may configure the
  Stream Deck. A new revision is announced once, by a notification, an
  entry of the device indicator's menu and a button of the preferences;
  nothing is written before the employee's click. At the first pilot
  report Odoo may ask to keep the local settings or use its own. The
  click rewrites `streamdeck.conf` atomically (a temporary file renamed
  over it, a symbolic link followed and kept), restarts the deck unit when
  it runs and a restarting key changed, and reports `applied` or the
  refusal at once; a revision the file holds already is reported applied
  silently, unless the restart it needs failed: it then stays offered
  for another click. `pilot.json` names the pilot's locked keys for
  ERPLibre, the report carries `state.deck_plugins`, and the GSettings
  keys `inventory-pilot` and `inventory-apply-request` are added.
- Odoo configuration, pure half (`lib/deck-config.js`): the closed list
  of settings an Odoo may set (`deck_program`, `plugins_off`,
  `session_refresh_sec`, `games`), the validation of the `config` of a
  report reply (a value outside the schema refuses the whole revision
  with `invalid:<key>`, the only refusal reason of a revision; a
  `config` of another shape is ignored), the reading of the local values of
  `streamdeck.conf` as the deck's settings library reads them (a key the
  file lacks reads null: nothing local to keep), and its
  rewrite by the rule of ERPLibre's writer, byte for byte outside the
  managed lines. The fixtures of `test/fixtures/streamdeck_conf/` are
  shared with ERPLibre.
- Odoo inventory: the extension reports the Stream Decks of the
  workstation, its deck service and its versions to the Odoo instances
  that have the ERPLibre module `erplibre_streamdeck`, through
  `/streamdeck/v1/enroll`, `report` and `unenroll` (protocol 1.0). A
  background service watches the decks (GUdev, else an asynchronous
  `lsusb` poll every 10 s), reports at each change and every 15 minutes,
  and keeps the events of an Odoo that is down in a queue per destination
  (1000 events or 30 days). The preferences page « Odoo inventory » adds
  destinations (an ERPLibre instance or any Odoo by URL), enrolls them by
  pairing code, API key or login and password, shows their status and
  unenrolls them. The token stays in the GNOME keyring; HTTPS is required
  except to this machine.
- `npm test` can send each test's verdict to the requirement registry of
  an Odoo instance (module `erplibre_devops_requirement`), when the four
  `ERPLIBRE_REQUIREMENT_*` variables are set: references
  `erplibre-home-gnome-extension:test/unit/<file>::<test name>` (kind
  `node_test`) and `…:test/python/<file>::<Class>::<method>` (kind
  `repo_unittest`). `npm test` now starts `test/run_suites.py`, which runs
  the same two commands, unchanged without the variables.

### Changed
- The Versions submenu finds a deck program that writes no running
  record, one before deck contract 1.11, by the deck lock: when the
  lock is held as `tiler` by a process that runs the deck program, the
  Stream Deck program line reads « running, version not recorded » and
  the clone line gives the clone's version, instead of « not running ».
- Workspace tiles: a workspace without a stored name shows its number
  alone, after the row or column prefix when there is one (`L1 · 3`,
  `3`), instead of its default name cut to the 14 characters of a tile
  (`L1 · Espace d…`, `Espace de tra…`), which read the same on every
  tile. A custom name, the top-bar label and `label` of `GetWorkspaces`
  are unchanged.
- Workspace layout: **Show the row number** (`workspace-grid-show-line`)
  now always prefixes the row, whatever side is fixed; with fixed
  columns it used to prefix the column, which **Show the column number**
  now does. Enable carries the old setting over once per machine: fixed
  columns with the row switch on and the column switch off become the
  column switch on and the row switch off, so the labels keep their
  column. The new local key `workspace-grid-prefix-migrated` (`b`,
  default false, out of the git sync) records it; `schema-version` is
  not bumped, so exports stay readable by older versions.
- Workspaces: the row or column prefix counts within the label's length
  instead of adding to it: 32 characters on the top-bar label and in
  `label` of `GetWorkspaces`, 14 on a menu tile (`R2 · Customer…`). The
  prefix is never cut, the name is cut to the room it leaves; default
  names such as `Workspace 1` are cut on the tiles once prefixed. The
  terminals menu still names the workspace whole.
- English counts take the singular for 0 too, as French does: `0 deck`,
  `0 terminal`. `en.po` has `Plural-Forms: nplurals=2; plural=(n > 1)`
  and `ngettext` follows the same rule without a catalogue, in node as
  in a Shell whose locale has none.
- Network menu: opening it scans only when no scan has run since the
  extension started, the last one found no network, or it ended at
  least `network-open-scan-age-sec` ago (new key, default 3600, 0 scans
  on every open; Network › Options). Otherwise the menu shows the kept
  hosts under the subnet and time of that scan; « Refresh scan » and the
  `network-auto-refresh-sec` timer always scan.
- Pencil: Custom… asks the command in a dialog prefilled with
  `terminal-claude-cmd`; the ✎ dialog has a Delete button.
- ERPLibre: a local instance's id is `local:<path>`, stable across scans,
  and `ListInstances` lists the local instances after the remote ones.
  Edit instance on a local one keeps it local, with Start server, and
  its KeePassXC configuration outlives the scans. A wrong master password
  prompts once more.
- Network: every range of `network-cidrs` is scanned, opening the menu
  starts a scan, a range is stopped after 30 s with its hosts kept, an
  invalid range is skipped with a notice, and no route shows
  « (no network detected) ». Show details opens a dialog with the
  latency of the nc probe; sftp:// carries the SSH user.
- Device: Status and Show details open dialogs, the details whole.
- A missing keepassxc-cli, keepassxc, xdotool, mpv, nc or lsusb is
  notified once per session and its action skipped; the terminal is
  looked for as gnome-terminal, xterm, then kgx.
- mpv gets `--start` as HH:MM:SS.
- Preferences: the Device page lists the decks, the Sync page has Sync
  now, Reset to defaults asks first, About shows the version, the
  Network page edits the CIDR ranges, Paths, Media and Remote instances
  list their entries with a delete button, Theming has a Browse button
  for an SVG.
- The git sync writes on a change of any exported key; a failed pull
  aborts the rebase, imports nothing and asks for a manual merge.
- The controller's Games submenu hides while the games are absent: the
  gallery neither answers nor starts, and no folder of "Start gallery
  server…" holds the Stream Deck venv and the games' gallery server. It
  shows again as soon as the gallery answers, whichever folder started
  it.
- The extension's top-bar icons sit closer together. `panel-icon-spacing`
  (`i`, 0 to 12, default 4; the theme uses 12) sets the padding on each
  side of this extension's buttons only, as an inline
  `-natural-hpadding`/`-minimum-hpadding` style; a change restyles the
  mounted buttons without remounting them. Buttons page → **Top bar** →
  **Icon spacing**; the key stays out of the git sync. The badged icon
  drops the theme's icon padding and margin (they were applied twice,
  on the row and on the icon), hides its empty badge stack, and the
  badge pill goes from 5 to 3 px of side padding. The summary label
  loses its own 4 px padding.
- Badged icons: while a count shows, the icon and its counts sit in one
  rounded pill (999px radius, 1px 3px 1px 4px padding) tinted with the
  most urgent count's colour at 0.3 alpha, so a count no longer reads as
  belonging to the neighbouring icon now that the icons sit closer. The
  count chips keep their solid colours; an icon without a count stays
  plain. Both `badge-orientation` values keep the counts right of the
  icon, inside the pill. Two counts stacked one above the other use an
  8px font and the pill no vertical padding, so that the stack fits the
  panel button's height instead of overflowing the pill's rounded ends;
  a single count keeps the 11px font. The preferences' stack direction subtitle says
  so, and states the real cap of two counts instead of three.
- `CONTRACT.md` 1.5: the deck program is a repository of its own, which
  ERPLibre clones at `script/stream_deck/deck/`. The device indicator's
  controller, the inventory's `--catalog` and its list of deck plugins
  are read from that clone, or from `script/stream_deck/` in an older
  checkout without it: the first that holds
  `erplibre_streamdeck/__main__.py`, looked up at each use
  (`lib/deck-layout.js`). The inventory reports `contract_version` 1.5.
- `CONTRACT.md` 1.3 and inventory protocol 1.1: the report carries
  `config` (`{"pilot": false}` until a destination is the pilot) and
  `state.deck_plugins`; the reply may carry the configuration of the
  pilot, with `ask` at the first pilot report. The contract states the
  keys, the shapes both ways, the first-pilot rule, the refusal reasons,
  `pilot.json` and the GSettings keys `inventory-pilot` and
  `inventory-apply-request`.
- `CONTRACT.md` 1.2 states the Odoo inventory: its routes, bodies, error
  codes, bounds, the keyring schema and the state file; the extension
  relies on the Odoo module's routes, on `streamdeck.conf` and on the
  state of the deck unit.
- The device indicator reads the decks from the inventory service instead
  of running `lsusb` itself, and its menu shows one inventory line: up to
  date, offline with the events waiting, refused, or enrollment revoked.
- The extension lives in its own repository,
  `TechnoLibre/erplibre-home-gnome-extension`, with the history of its
  files. ERPLibre clones it at `script/gnome-extension/erplibre_home/`,
  by Google Repo or by its installer, and follows `main`. `CONTRACT.md`
  (version 1.0) states what the extension and ERPLibre rely on from each
  other; `test/unit/contract.test.js` holds the extension's half.
- `CONTRACT.md` 1.1 also states the keys of the `claude/`, `mpv/` and
  `todo_terminals.json` records, the two journal lines ERPLibre's long
  test reads and the commands that run the test suites; ERPLibre's tests
  read from the clone only what the contract states.
- The Claude hooks preferences name `hooks/install_claude_hooks.py`, which
  a clone on its own has, before ERPLibre's `make claude_install_hooks`.
- The tests run in a clone on their own: `npm test` runs the node suite
  and the Python tests of `tools/` and `hooks/`, moved from ERPLibre to
  `test/python/`. The controller path test runs only inside a checkout.
- `metadata.json` and the About page point to this repository; the page's
  source row is now "Source code".
- The Games submenu sends `X-Stream-Deck-Gallery: 1` with `/launch/<id>`:
  the Stream Deck game gallery (games contract 2.0) refuses an action
  without it, so another site's page cannot launch a game through it. A
  gallery that refuses for any reason still shows its one-line error.
- The extension is now **ERPLibre Home** (`erplibre-home@technolibre.ca`),
  in `script/gnome-extension/erplibre_home/`. Every identifier follows:
  schema `org.gnome.shell.extensions.erplibre-home`, D-Bus interface
  `org.gnome.Shell.Extensions.ERPLibreHome`, journal prefix
  `[ERPLibreHome]`, data under `erplibre-home/` in the XDG config, state
  and cache directories, make targets `erplibre_home_*`. It replaces
  `streamdeck-tiler@technolibre.ca` ("Stream Deck Tiler");
  `make erplibre_home_install_extension` carries an existing
  installation over. A checkout updated by `git pull` rather than by
  the move may keep ignored build output (`schemas/gschemas.compiled`,
  `locale/`) under the former directory
  `script/stream_deck/gnome-extension/`, which can be deleted.
- Count badges sit beside the icon in a vertical stack capped at two
  slots with an 11 px font instead of overlaying the icon corner.
- Pencil collapses alive / awaiting / notify into a single
  severity-ranked secondary badge so the urgent state still wins.
- About link moved from the Controller dropdown into a dedicated
  About page in prefs with project, docs, contact and license links.
- Buttons toggle list, button-order and Theming icon overrides now
  reference `media` (the live indicator id) instead of the dead
  `film` toggle that did nothing post-migration.

### Added
- Help and About pages in the prefs window covering badge colours,
  Claude hooks, indicator interactions and project links.
- Hover tooltips on every top-bar indicator with a per-kind breakdown.
- Click on a pencil count badge filters the dropdown by kind
  (active / awaiting / notify) plus a Clear-filter row.
- `badge-orientation` GSetting (vertical default, horizontal opt-in)
  with a Theming-page combo that flips the layout live.
- Nested gnome-shell smoke test (`test/e2e_nested.sh` + Makefile
  target) that boots the extension on an isolated session bus and
  verifies the D-Bus interface answers.
- Auto-cancel for tiling mode after 5 s of inactivity so a half-picked
  TILE selection no longer locks the deck.
- Full French translations for indicators, prefs window, modal
  dialogs and notify body messages (264 catalogue entries total).
- Locale catalogues compile automatically as part of
  `make erplibre_home_install_extension`.

### Fixed
- The extension creates `$XDG_RUNTIME_DIR/erplibre-home/` closed to
  other accounts (0700), and narrows one it finds open to the group: the
  deck program keeps its lock there and refuses a directory other
  accounts could write to, so the deck service stopped at once whenever
  the extension made the directory first, at login.
- The Film page's Firefox import finds the open YouTube tabs of a snap
  or flatpak Firefox, and of a profile in `$XDG_CONFIG_HOME`, not only
  those under `~/.mozilla/firefox`: with Ubuntu's snap Firefox, the
  import said no YouTube tab was open. The usual install is read first;
  snap, then flatpak, only when it holds no session.
- The hover tooltips agree their noun with the count through gettext
  plural forms (`ngettext`, `Plural-Forms` in `en.po` and `fr.po`):
  `1 deck`, `2 decks`, and in French the singular for 0 and 1
  (`0 deck`, `1 appareil`). The controller's `decks` was also
  untranslated; the device, instance, ssh host, scanned, video and path
  counts follow the same rule.
- Resolving the extension's links (« Reload GNOME extension (hot
  reload) », the project root lookup) no longer logs a GLib critical for
  each path component that is not a link: `makeGioReadLink` checks
  `standard::is-symlink` before asking for a link target.
- `TileWindow` lands on the asked box in the cases it missed: a
  fullscreen window leaves fullscreen first instead of ignoring the
  move; a maximized window, whose restored size its client may
  acknowledge after the box's, gets the box applied again when its
  size changes, checked for 500 ms; a window its client keeps larger
  than the box (a minimum size, on the small cells of a large deck) is
  moved back inside the work area once, without bouncing back to the
  box, instead of running off its right or bottom edge. Corners outside
  the grid are clamped, a grid without a cell answers false instead of
  dividing by zero, and each cell edge is rounded once, so adjacent
  boxes meet without a 1 px gap or overlap.
- `schema-version` only moves forward: the legacy migration no longer
  sets it back to 1, which reran the v1→v2 step at the next enable.
- The export, the import and the reset cover every gschema key but the
  inventory ones; an import newer than the extension or unversioned is
  refused, an older one migrated.
- An `Include` inside a `Host` block of `~/.ssh/config` is ignored.
- An install no longer prints twelve `msgfmt --check` warnings that read
  like a failure: the headers of `po/en.po` and `po/fr.po` carry the
  fields gettext expects (Project-Id-Version, PO-Revision-Date,
  Last-Translator, Language-Team, MIME-Version,
  Content-Transfer-Encoding), and a test compiles each catalogue and
  expects no output.
- Without the deck unit, the device indicator no longer starts the deck
  venv's python on a controller that is not there, which exited at once
  and left the click without any visible effect: when neither the deck
  clone nor `script/stream_deck/` holds the controller, a notice names
  the clone's controller and `make erplibre_home_streamdeck_install`
  (`missingDeckController()` in `lib/deck-service.js`).
- Auto-login keeps the password off every command line and out of the
  log: Selenium receives it in the `ERPLIBRE_HOME_LOGIN_PASSWORD`
  environment variable, named by `--default_password_auth_env`, and logs
  in with `--default_email_auth` (the `--user` / `--pass` options it was
  given do not exist in `web_login.py`); xdotool types it from standard
  input (`xdotool type --file -`).
- Launching a game from the menu says why the gallery refused it — the
  games turned off by `GAMES=off`, an unknown game — instead of failing
  silently; only an unreachable gallery was reported before.
- GNOME Shell 51: `shell-version` declares it, and `lib/shell-compat.js`
  covers the APIs it drops. Every indicator mounts again (`St.BoxLayout`
  `vertical` is gone), `ListWindows` and `ApplyLayout` see the windows
  (`Meta.Window.get_maximized()` is gone), and the synthesised Enter key
  reaches the seat through the stage context (`Clutter.get_default_backend()`
  is gone). GNOME 45 to 50 keep their own calls.
- `test/e2e_nested.sh` runs a headless gnome-shell, so it needs no parent
  session and works over ssh; it fails when an indicator does not mount,
  which an ACTIVE state alone does not show. `dev_nested.sh` uses
  `--devkit` where gnome-shell no longer offers `--nested`.
- The prefs "Backup & restore" group title is escaped as Pango markup
  and shows again.
- French accents and other non-ASCII glyphs render correctly on the
  deck buttons (DejaVu / Noto / Liberation TrueType fallback).
- HotReload UUID-rename clones the source folder instead of mutating
  metadata.json in place — fewer accidental git diffs.
- Device indicator finds the checkout through the extension symlink
  (installed link and hot-reload copy alike) and launches the
  controller with `.venv.streamdeck`; the gallery launcher starts
  `gallery_server.py` with the same interpreter, without `make`.
  Without that venv, both say that
  ERPLibre Home Stream Deck is not installed and name
  `make erplibre_home_streamdeck_install`, instead of failing.

## [0.x] — pre-1.0

### Indicators
- Controller (gallery server, ERPLibre tools, Games sections).
- Pencil (paths, Claude session rows with Set window / Accept /
  Rename / Kill, badge dropdown for active vs awaiting counts).
- Media (video + audio sections, Spotify launcher heuristic, mpv
  resume + IPC tracking, VLC bash wrapper, Firefox YouTube tab
  importer).
- ERPLibre (local detection + remote instances, KeePassXC unlock,
  auto-login via Selenium / xdotool, copy attribute toasts).
- Network (configured ssh hosts + nmap/nc subnet scan, sftp open,
  show details).
- Device (Stream Deck enumeration via lsusb, restart deck, status).

### Claude integration
- Hooks (`hooks/streamdeck-tiler-hook.py`) for SessionStart,
  UserPromptSubmit, PreToolUse, Stop, Notification and SessionEnd
  write JSONL state files under
  `$XDG_STATE_HOME/streamdeck-tiler/claude/`.
- Pencil indicator badges: catalogue blue, alive green, awaiting
  yellow / red with desktop notification on red transitions.
- Per-session deck action page (Focus / Accept / Set window /
  Kill / Back).
- Ctrl+C interrupt detection (Stop hook fires) treated as awaiting.

### Tiling on the deck
- TILE corner-pick mode with 2-press selection wired to Mutter's
  `org.gnome.Shell.Extensions.WindowTiler` D-Bus method.
- Auto-cancel after 5 s idle.

### Prefs window
- Buttons (toggle + drag-and-drop order in panel).
- Per-indicator pages (Pencil, Media, ERPLibre, Network, Device).
- Theming (badges + per-icon overrides).
- Sync (Git-backed settings sync), Advanced (export / import /
  reset), Log (last 200 activity entries).
- Help and About pages.

### Hot reload
- HotReload D-Bus method clones the source under a temporary UUID
  (`streamdeck-tiler-reload-<ts>@technolibre.ca`) and re-enables it
  without a session restart.

### Schema migrations
- v1 → v2: rename `enable-film` / `films` to `enable-media` /
  `media` (legacy keys kept readable for downgrade safety).

### Tests
- Node unit tests under `test/unit/` cover badges, pencil helpers,
  claude-state parsing, migrations, media helpers, settings
  serialisation, network parsing, log JSONL, mpv state.
- `test/manual.md` checklist for behaviours that need a running
  shell.
- Nested gnome-shell E2E smoke test (`test/e2e_nested.sh`).

[Unreleased]: https://github.com/TechnoLibre/erplibre-home-gnome-extension/commits/main
