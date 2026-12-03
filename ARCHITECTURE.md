# Architecture

How the GNOME extension, the Stream Deck driver and Claude Code hooks
talk to each other. Everything is local but the Odoo inventory, which
pushes to the Odoo instances the user enrolled: no daemon, no inbound
connection, no persistent storage outside `$XDG_STATE_HOME/erplibre-home/`
and, for the inventory tokens, the GNOME keyring.

## Process map

```
+-------------------+    JSONL files     +---------------------+
|  Claude Code      | -----------------> |  $XDG_STATE_HOME/   |
|  (claude binary)  |                    |  erplibre-home/  |
|                   |     fires hooks    |  claude/{sid}.json  |
+--------+----------+                    +---------+-----------+
         |                                          |
         | gdbus call                               | Gio.FileMonitor
         v                                          v
+--------+----------+                    +---------+-----------+
|  GNOME Shell      |                    |  ClaudeStateWatcher |
|  (gjs / mutter)   | <----------------- |  (lib/claude-state) |
|  extension.js     |   indexed sessions +---------------------+
+--------+----------+
         |
         | adds indicators
         v
+--------+----------+      D-Bus      +---------------------+
|  Top-bar buttons  | <-------------> | erplibre_streamdeck |
|  (indicators/*)   |                 |  (Stream Deck       |
|                   |                 |   physical hardware)|
+-------------------+                 +---------------------+
```

## Data flow: Claude session → coloured badge

1. **`claude` runs a hook**. `hooks/erplibre-home-hook.py` wakes
   on every `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `Stop`,
   `Notification`, `SessionEnd` event.
2. **Hook writes state**. The hook stamps the matching field
   (`ts_active`, `ts_tool`, `ts_stop`, `ts_notification`) in
   `$XDG_STATE_HOME/erplibre-home/claude/{session_id}.json`.
3. **Hook captures the focused window id** (when SessionStart /
   UserPromptSubmit fires) by calling the extension's
   `GetFocusedWindowId` D-Bus method, so the row "Click to focus
   terminal" later resolves to the right Mutter window.
4. **`ClaudeStateWatcher` notices**. A `Gio.FileMonitor` plus a 2 s
   poll timer reload every changed file, derive `status` from the
   max timestamp (`notify > stop > tool > active`) and rebuild a
   subscriber index `{byPath, totalAlive, totalAwaitStop, …}`.
5. **`PencilIndicator` re-renders**. The indicator subscribes to the
   watcher, calls `_refreshBadge()` (paths + most-severe secondary
   slot) and `_rebuildMenu()` if the dropdown is open.
6. **Optional desktop notification**. When a session transitions to
   `awaiting_notification` the extension fires `Main.notify(...)`
   once per `ts_notification` value (throttled).
7. **Deck mirror**. The deck program's `claude_sessions` plugin
   (`erplibre_streamdeck/plugins/claude_sessions.py`) reads the same state
   files on the deck's loop and shows a coloured per-session button
   (green / cyan / yellow / red) on its idle layout; `mpv_sessions.py`
   does the same for the mpv state directory. A session whose pid now
   belongs to a younger process is dropped (`liveness.py`), and a session
   page refreshes every `DECK_SESSION_REFRESH_SEC` and goes home when its
   session ends.

## Data flow: Stream Deck → Odoo inventory

1. **Watch.** `InventoryService` (`lib/inventory-service.js`), created at
   `enable()` whatever indicator is shown, lists the Elgato decks through
   `UsbWatch` (`lib/usb-watch.js`: GUdev uevents, else an asynchronous
   `lsusb` poll every `POLL_S`) and polls the deck unit with
   `systemctl --user show`.
2. **Queue.** Each change becomes dated events (`diffDecks`,
   `serviceChanged` in `lib/inventory.js`), queued per destination in an
   `EventQueue` and saved in its state file,
   `$XDG_STATE_HOME/erplibre-home/inventory/<id>.json` (mode 0600). What
   the service last saw goes to `inventory-seen.json` beside it: the
   first scan and deck service reading after a start (the service stops
   at each screen lock) are compared with it.
3. **Report.** One report at a time per destination, at each change and
   every `heartbeat_s`: `postJson` (`lib/odoo-http.js`, Soup 3) selects
   the database, then posts the state and the queued events with the
   token that `lib/secret-store.js` finds in the keyring. Odoo's
   `accepted` uuids leave the queue; a call past `TIMEOUT_S` is
   cancelled and retried later; a revoked token stops the reports.
4. **Show.** The device indicator reads `decks()` and the statuses from
   the service: its deck list and its inventory line.
5. **Enroll.** The preferences page « Odoo inventory » (`prefs.js` on
   `lib/inventory-prefs.js`) writes the destinations to
   `inventory-destinations`, enrolls them (`/streamdeck/v1/enroll`, the
   token to the keyring) and reads the state files for the statuses. The
   service picks a new token up within `POLL_S`, and sees one the
   preferences cleared within `POLL_S` too: that destination queues
   nothing more, and drops its queue once the token is still missing
   `POLL_S` later.
6. **Configure.** Only the destination named by `inventory-pilot` sends
   the local values of `streamdeck.conf` (`readCurrent`,
   `lib/deck-config.js`) and has its reply's `config` kept, in the
   `config` of its state file. The service announces a revision once
   (`announce` signal: `extension.js` notifies, the device indicator
   lists it through `pendingConfig()`, the preferences read it from the
   state file and answer through `inventory-apply-request`). Only a click
   calls `applyConfig` (rewrite through `rewriteConf`, atomic, then
   `systemctl --user restart` when needed) or `keepLocal`; the result or
   the choice goes in a report sent at once, and `pilot.json` names the
   locked keys for ERPLibre. The key layouts ride the same path: the
   catalog of the deck program (`--catalog`, read once per checkout
   commit) goes in each `state`, a revision's `key_layouts` is checked
   against it (`validateKeyLayouts`) when it comes and at the click, and
   `keymap.json` is written after `streamdeck.conf`, which is put back
   when it cannot be, before the one restart.

The wire protocol is in `CONTRACT.md`, section « Odoo inventory ».

## Key surfaces

| Layer | Code | Notes |
| --- | --- | --- |
| Hooks | `hooks/erplibre-home-hook.py` | One Python script, six events. Idempotent per `(session_id, event)`. |
| State | `$XDG_STATE_HOME/erplibre-home/claude/{sid}.json` | Plain JSON, atomic writes. |
| Watcher | `lib/claude-state.js` | `parseStateEntry`, `indexSessions`. Pure helpers, unit-tested. |
| Indicator | `indicators/pencil.js` | Lazy import so node tests can read `lib/`. |
| Panel spacing | `lib/panel-style.js`, `extension.js` | `panel-icon-spacing` becomes an inline `-natural-hpadding`/`-minimum-hpadding` style on each button `_mount` adds; ButtonBox (Shell `ui/panelMenu.js`) reads both lengths on `style-changed`, and an inline style outranks the theme's `#panel .panel-button`. `changed::panel-icon-spacing` restyles the buttons held in `#indicators`, never another extension's. `lib/badges.js` zeroes the theme's `.system-status-icon` padding and margin on the icon so the button's padding is the only gap. |
| Badge group | `lib/badges.js` | `makeBadgedIcon` restyles its row at each `setBadges`: `badgeGroupStyle(kind, active)` gives, with at least one visible count, a pill (`border-radius: 999px`, which St clamps to half the height) tinted with `pickHighestKind` of the visible counts at `BADGE_GROUP_ALPHA`, and with none only the icon spacing. The row is `y_align: CENTER`, so ButtonBox's full-height allocation does not stretch the pill while the pill's natural height fits the button (Clutter clamps a centred child to the height it is given). Two chips stacked by `ORIENT_VERTICAL` would not fit at the full chip size (about 26px of button content height with the stock 2.2em panel and an 11pt font, against 14 to 16px per 11px bold line): they take `badgeStyleFor(kind, true)` (8px font) and the pill drops its vertical padding (`badgeGroupStyle(kind, active, true)`), 25px at most; the button's own hover and checked shading is an inset shadow of the foreground colour, which the hued pill does not imitate. Inline styles: the extension ships no stylesheet. |
| Workspaces | `indicators/workspaces.js`, `lib/workspaces.js`, `lib/workspace-layout.js`, `lib/workspace-snapshot.js`, `ui/workspace-names-dialog.js`, `ui/rename-dialog.js`, `tools/pick-color.js` | Text-only indicator naming the active workspace. Names are GNOME's `workspace-names` (`org.gnome.desktop.wm.preferences`), read and written through `Gio.Settings`; colours are `workspace-colors`, out of `SCHEMA_KEYS`: `#rrggbb`, `none` (`NO_COLOR`, the theme's) or empty for automatic, which `colorFor` resolves to the palette entry `index % length`; every drawing (label, tiles, swatches, prefs) goes through `colorFor`. Pure helpers in `lib/` (index-aligned read, write with Mutter-style padding and trailing-empty trim, colour normalisation, stored choice vs effective colour, palette, styles, prefs row count), unit-tested; Custom… runs `tools/pick-color.js`, a standalone GTK 4 program (`Gtk.ColorDialog`, else `Gtk.ColorChooserDialog`), with `gjs -m` through `captureOutput` (`lib/spawn.js`): never in the Shell's process, so the main loop never waits on it; one at a time, its window recognised by its application id once it emits `shown` after `window-created` (a 1 s timer otherwise; on Wayland the app id is unset at creation) and activated (no activation token reaches it otherwise), its stdout validated by `normalizeColor` before the write to the `Meta.Workspace` active at the click, at its index of that moment (dropped once the workspace is removed), its cancellable cancelled (process killed) by `destroy()`; `nameFor` also labels the terminals indicator's windows. The indicator follows the workspace manager's `active-workspace-changed`, `workspace-added`, `workspace-removed`, `notify::n-workspaces`, both keys, `workspace-layout`, `workspace-grid-fixed`, `workspace-grid-rows`, `workspace-grid-columns`, `workspace-grid-show-line` and `workspace-grid-show-column`, `dynamic-workspaces` (`org.gnome.mutter`), and Mutter's `notify::layout-rows` / `notify::layout-columns`; the menu draws the workspaces as `St.Button` tiles in a `Clutter.GridLayout` placed by `menuCells` from the manager's `layout_rows` / `layout_columns` and the `vertical_layout` the extension writes (`layoutVertical`, from the two keys: Mutter exposes no property for it) (an open-ended row, `layout_columns` <= 0, wraps every 6 tiles and an open-ended column every 10; explicit rows and columns, a grid even on a single row, are drawn as Mutter holds them, column by column for fixed rows, a grid wider than 8 columns cut into bands of 8 stacked top to bottom), rebuilt only when the count or the placement changes, updated in place otherwise. In grid mode, the label and each tile are prefixed (`prefixOf`, `withCellPrefix`, `lib/workspace-snapshot.js`) with the 1-based cell `workspaceCell` gives (`lib/workspace-layout.js`, pure): its row with `workspace-grid-show-line` on, its column with `workspace-grid-show-column` on, both in one with both on, whatever side is fixed (the active workspace for the label, the tile's own for a tile; `GetWorkspaces` gives the same per-workspace `label`, and a `place` naming the cell by the mode whatever the switches, `placeText`), from the same resolved layout as the tiles, as Mutter places it: in a grid wider than 8 columns, cut into bands in the menu, the row is Mutter's, not the tile's band row (`R{row}`, `C{column}`, `R{row}C{column}`, translated by `cellText`; French `L` for the row), counted within the label's length (`MAX_WORKSPACE_LABEL`, `MAX_TILE_LABEL`) by `withCellPrefix`: never cut, the name cut to the room it leaves; `migrateGridPrefix` (`lib/migrations.js`) carries a fixed-columns `workspace-grid-show-line` over to `workspace-grid-show-column` once per machine, guarded by the local `workspace-grid-prefix-migrated`. |
| Workspace layout | `lib/workspace-layout.js`, `lib/workspace-layout-shell.js`, `lib/prototype-patch.js` | `workspace-layout` (`horizontal` / `vertical` / `grid`), `workspace-grid-fixed` (`rows`, the default, / `columns`), `workspace-grid-rows`, `workspace-grid-columns`, `workspace-grid-show-line` and `workspace-grid-show-column` (both read by the workspaces indicator and `GetWorkspaces` only), all out of `SCHEMA_KEYS`; `gridSpec` reads them as {fixed, span}. Pure part: override arguments per mode (`vertical` = one column, rows -1, GNOME Shell's own vertical case for the switch animation, the workspaces view and the swipe; the overview thumbnails and the switcher popup never read the layout and stay a row; `grid` = explicit rows and columns, never rows -1, which the Shell would take for vertical: fixed columns with `vertical_layout` false, filled row by row, or fixed rows with `vertical_layout` true, filled column by column as Mutter's `calc_workspace_layout` does; the Shell reads only `layout_rows` / `layout_columns`, so both grids are the same to it, and the switch direction comes from Mutter's own grid), Mutter's layout resolution and `get_neighbor` (edge clamp, empty cell stays), switch offsets, menu cells, preferences state. `WorkspaceLayoutController` (started by `extension.js` `enable()`, stopped by `disable()`, and kept running while the screen is locked unless `keep-active-when-locked` is false: see « Session modes » below) calls `override_workspace_layout` on the changes of the four keys and, for a grid, on `notify::n-workspaces`; `horizontal` writes nothing unless it undoes the extension's own layout, and `disable()` writes Mutter's default back (TOPLEFT, one row, columns -1: GNOME Shell sets none, and Mutter has no call that withdraws an override). GNOME's `dynamic-workspaces` / `num-workspaces` are written only by the preferences' buttons. `GridSwitchAnimation`, installed in grid mode only, overrides through `PrototypePatches` (descriptor-level, accessors included, restored exactly) `WorkspaceAnimationController.animateSwitch`, `MonitorGroup._init`, `MonitorGroup.progress` and `MonitorGroup._getWorkspaceGroupProgress` of `ui/workspaceAnimation.js`: a group built for a switch lays its pair along the switch direction and maps progress 0..1 onto that line; every other group runs the Shell's code. A missing member leaves the Shell untouched, and `install()` is not tried again, nor logged again, until `remove()` (leaving grid mode or `disable()`). `GridDynamicWorkspaces`, installed while the mode is `grid` and `dynamic-workspaces` (`org.gnome.mutter`, read and followed through `changed::dynamic-workspaces`, never written) is true, overrides through the same `PrototypePatches` the `_checkWorkspaces` of GNOME Shell's `WorkspaceTracker` (`Main.wm._workspaceTracker`'s prototype; the class is not exported): GNOME's emptiness rules (dialog/splash grace, `_keepAliveId`, startup sequences, windows on all workspaces skipped), its `_pauseWorkspaceCheck` and non-dynamic early returns, then the pure `gridWorkspacePlan` (`lib/workspace-layout.js`): with a span S (the fixed columns or the fixed rows: a row-major row and a column-major column are both S index-contiguous workspaces) the count is (lines up to the last used workspace + 1) × S, one spare row below or one spare column on the right, at least GNOME's 2, at most 36, and at least the active index + 1, rounded up to a whole column with fixed rows (Mutter stores its grid row by row and its switch sound looks for the target among the first n cells only, which a ragged last column leaves out of reach) (the active workspace is kept but sizes nothing, as in GNOME's check, so standing in the empty line adds none); workspaces are appended to reach it or removed from the end past it, never inside it, so this check shifts no index. It also overrides `insertWorkspace` on `Main.wm`'s prototype (GNOME Shell's `WindowManager`) by a no-op: GNOME's appends a workspace and moves every window at index >= pos one up; its callers then leave a window moved left from the first workspace there and send a drop between thumbnails to the workspace after the gap. A `WindowManager` without that member keeps GNOME's insertion, logged; the tracker patch still installs. Indices still shift outside the grid's own code: while the screen is locked with `keep-active-when-locked` false (the controller stops and GNOME's check compacts empty middle workspaces), on the fallback to GNOME's check, and through GNOME's insertion when it could not be overridden. A tracker without that member, with it set on the instance, without `_queueCheckWorkspaces` or `_workspaces`, leaves GNOME's policy and logs once until `remove()`; a run that throws falls back to GNOME's check. `install()`, `remove()` (mode or key change) and a change of the fixed side or its size cancel a pending check (`global.compositor.get_laters().remove`) and queue one, so the count, and the rows written on `notify::n-workspaces`, follow at once; `disable()` removes it without queuing, leaving the next check to GNOME. |
| Terminals | `indicators/terminals.js`, `lib/terminal-app.js`, `lib/proc-reader.js`, `lib/drm-topology.js`, `lib/monitor-info.js`, `lib/terminal-model.js`, `lib/terminal-probe.js`, `lib/terminal-layout.js`, `lib/window-restore.js`, `ui/confirm-dialog.js`, `ui/rename-dialog.js` | Thin indicator over pure modules: terminal choice and argv, /proc and cgroup parsers, DRM connector and pci.ids lookup, Mutter monitor list (feature-detected), view model. `terminal-probe.js` reads through an injected `io` (Gio async in the Shell, in memory in tests) only while the menu is open. Memory is anonymous memory throughout: a tab is the `anon` of its `ptyxis-spawn-*`/`vte-spawn-*` scope (cache = `file`, which holds `shmem`), else an approximate process-tree `RssAnon`; a terminal process is its `RssAnon` plus its agents'. Actions look their window up again by stable sequence. `terminal-app` and `terminals-sort` stay out of `SCHEMA_KEYS`. Layouts: `lib/terminal-layout.js` holds the pure part (versioned store and validation, rectangles relative to the monitor geometry, monitor resolution by connector then unique name then index, primary as fallback, clamping into the work area, title-then-spread attribution of shell folders, title-then-distance matching (an entry with folders adopts a title match only), rectangles scaled to a screen of another size, bounded restore plan ordered by saved workspace, workspace choice that never leaves an empty dynamic workspace under a window, open commands per terminal); the indicator reads Mutter, moves matched windows and opens the others (`lib/window-restore.js`) one at a time in that order, places each on its `shown` signal (fallback timer, overall cap, all cancelled by `destroy()`), and keeps the Meta.Workspace each saved workspace went to, since GNOME's tracker shifts indices. `terminal-layouts` and `terminal-layout-autorestore` stay out of `SCHEMA_KEYS`; the restore at login is claimed once per Shell process by creating a directory under `$XDG_RUNTIME_DIR/erplibre-home/` named after the process start time (`/proc/self/stat`), and its pending state lives at module level so an indicator rebuilt during the delay restores in its place. |
| D-Bus | `extension.js` | Interface `org.gnome.Shell.Extensions.ERPLibreHome` exposes `FocusClaudeSession`, `GetFocusedWindowId`, `AcceptClaudeSession`, `SetClaudeSessionWindow`, `KillClaudeSession`, `RenameClaudeSession`, `DebugClaudeIndex`, `ListMpvSessions`, `MpvSendCommand`, `TileWindow`, `OpenPath`, `OpenMedia`, etc. |
| Driver | `erplibre_streamdeck/` (package, one plugin per feature) of the deck program's repository, cloned at `script/stream_deck/deck/` (directly under `script/stream_deck/` in an older checkout) | Python streamdeck library, reads the same state directories, calls back into the extension over D-Bus. |
| Deck layout | `lib/deck-layout.js` | Pure: which of the two places holds the deck program; the controller, the catalog and the plugin list read from it. Unit-tested. |
| Inventory | `lib/inventory.js`, `lib/deck-config.js` | Pure: URL policy, fingerprint, wire state and events, `EventQueue`, report and enrollment bodies and replies; the Odoo configuration's keys, validation and `streamdeck.conf` rewrite; the key layouts' format, catalog, `keymap.json` text and hashes. Unit-tested. |
| Inventory service | `lib/inventory-service.js`, `lib/usb-watch.js`, `lib/odoo-http.js`, `lib/secret-store.js` | Runs in GNOME Shell; asynchronous only, the application of the pilot's configuration included. Tested on the fakes of `test/unit/gjs-fake.js`. |
| Inventory preferences | `lib/inventory-prefs.js`, `prefs.js` | Destinations, enrollment, status, the pilot and its pending revision; runs in the preferences process and never writes `streamdeck.conf`. |
| Automatic hot reload | `lib/auto-reload.js`, `lib/auto-reload-shell.js`, `tools/check-syntax.js`, `prefs.js` | Pure part: HEAD read from the repository files (loose ref, packed-refs, a worktree's `gitdir:` and `commondir`), the directories to watch by their real path, the `metadata.json` keys only a login reads, the plan of a new HEAD, the preflight commands, the copies to clean. `AutoReloadController` runs in GNOME Shell from `enable()` to `disable()`, watching only while the user part runs and `auto-reload-on-commit` is true; every step is an asynchronous subprocess with a time limit. Tested on the fakes of `test/unit/gjs-fake.js`. |

## D-Bus interface

```
gdbus introspect --session \
  --dest org.gnome.Shell \
  --object-path /org/gnome/Shell/Extensions/ERPLibreHome
```

Used by:
- the Claude hooks (`GetFocusedWindowId`),
- the deck driver (`FocusClaudeSession`, `AcceptClaudeSession`,
  `SetClaudeSessionWindow`, `KillClaudeSession`,
  `MpvSendCommand`, `TileWindow`),
- the deck's surveillance and doctor pages (`TrackerStatus`,
  `AddTrackerTimerWithReason`, `ShowProbeLog`, `ShowAlertHistory`).
  `lib/tracker-status.js` reads the Tracker extension's state and private
  members into a reason; the old Tracker methods map any reason to their
  former `[]` / `''` / `false`. `lib/probe-log.js` validates a log
  payload (size, entry count, probe id pattern, control characters) into
  plain text, and `ui/probe-log-dialog.js` shows it in a ModalDialog,
  one at a time, its labels with markup off,
- the deck's workspace page (`GetWorkspaces`, `RenameWorkspace`,
  `ActivateWorkspace`). `lib/workspace-snapshot.js` builds the answer of
  `GetWorkspaces` from the same keys, names and layout the workspaces
  indicator reads, and the top-bar label both share; `RenameWorkspace`
  opens the indicator's own rename dialog (`openWorkspaceRename`), one
  at a time, and returns before the user types,
- the deck's tiling page (`TileWindow`, `GetFocusedWindowRect`).
  `lib/tile-window.js` computes the box of a pick from the work area of
  the window's monitor (`tileBox`: corners clamped, each edge rounded
  once), places the window (`TilePlacement`: out of fullscreen and
  maximized, checked on its next size change and at 150 and 500 ms,
  never in the turn that asked for the box; placed again when its size
  is new, kept inside the work area when its client keeps one size
  larger than the box; ended by `disable()`) and answers the
  focused window's frame and work area (`focusedWindowRect`),
- the deck's window layouts (`ListWindows`, `CaptureLayout`,
  `RestoreLayout`, `ApplyLayout`). `lib/window-layout.js` builds each
  window's record (its screen's identity and its rectangle relative to
  it) and plans a restore on the geometry and matching of
  `lib/terminal-layout.js`; `lib/window-restore.js`, shared with the
  terminals indicator, reads the displays, maps saved workspaces, moves
  a window to its screen and workspace and reopens a terminal once
  Mutter shows it. Each window's rectangle goes through a
  `TilePlacement`, whose `onDone('settled')` then sets the maximized
  and fullscreen states; `CaptureLayout` and `RestoreLayout` answer
  through GJS's `<Method>Async` form, after the shells' folders are
  probed. `lib/unmaximized-rects.js` follows every window from
  `enable()` to `disable()` (lock screen included) and keeps its last
  frame out of the maximized and fullscreen states, the `restore_rect`
  a maximized window is placed on before it is maximized again, since
  Mutter does not expose its own saved rectangle, moved with the window
  when it changes monitor while maximized; the restore raises the
  windows it placed in saved stacking order, the focused one last, then
  the reopened terminals once open, giving the focus back only if it is
  still on a window of the restore,
- developers (`HotReload`, `DebugClaudeIndex`).

## Session modes

`metadata.json` lists the `user` and `unlock-dialog` session modes, so
GNOME Shell keeps the extension enabled on the lock screen instead of
calling `disable()` at the lock and `enable()` at the unlock.
`extension.js` splits the extension in two parts and follows
`Main.sessionMode` (`updated`; locked when `isLocked` or the mode is
`unlock-dialog`, `sessionLocked`) and `keep-active-when-locked` (`b`,
default true, out of `SCHEMA_KEYS`) in `_syncSession`:

| Part | Holds | Unlocked | Locked, key true | Locked, key false |
|---|---|---|---|---|
| user (`_startUser` / `_stopUser`) | D-Bus object, indicators and their menus, every open dialog, notification source, git sync, Claude state watch, inventory service | runs | stopped | stopped |
| layout (`_startLayout` / `_stopLayout`) | `WorkspaceLayoutController`: Mutter's layout, `GridSwitchAnimation`, `GridDynamicWorkspaces` | runs | runs | stopped (GNOME's layout and policy) |

A part already in the asked state is left alone, so the unlock rebuilds
the user part only, and a key change applies at once in either state.
The D-Bus object is unexported while locked: every call fails as it
does while the extension is disabled.
Every dialog class of `ui/` registers itself in `ui/open-dialogs.js`
from its `_init`, and `_stopUser` closes them all through
`closeOpenDialogs()`, whether a menu or D-Bus opened them, without
running their confirm action: a ModalDialog sits in
`modalDialogGroup`, drawn above the lock screen and inside its grab,
so one left open would stay visible and take input while locked. The extension adds no keybinding.
`enable()` starts what the current mode asks for, the lock screen
included; `disable()` stops both parts in any mode and carries the
`unlock-dialog` justification GNOME's extension review asks for.

## Hot reload

`HotReload` builds `erplibre-home-reload-{ts}@technolibre.ca` as a real
directory: one symlink per entry of the source folder, and a
`metadata.json` of its own that names the new UUID, so the checkout's
file is never written. It then enables the new UUID and disables the old
one. `projectRootFrom` finds the checkout through the directory's
`extension.js` link.
Each indicator class registers a per-process random `GTypeName`
suffix so the second load does not collide with GObject's
process-wide type table.

The automatic hot reload (`lib/auto-reload-shell.js`, off by default)
builds the same kind of copy when the checkout's HEAD moves, after a
preflight in subprocesses (syntax through `gjs -m
tools/check-syntax.js` or `node --check`, `glib-compile-schemas
--strict --dry-run`, optionally the unit tests). Its copy holds real
`schemas/` and `locale/` folders compiled from the checkout, so a new
key or string reaches the reload without touching the files the
running copy maps, and a `reload-head` file naming its commit: the new
copy starts from that commit and does not reload itself. The swap
waits for the new UUID to reach the enabled state; otherwise the copy
is removed and the previous UUID enabled again. A change of `uuid`,
`shell-version`, `session-modes` or `settings-schema` in
`metadata.json` is not reloaded: the copy the next login starts is
brought up to date and a notification asks for a new login.

The device indicator's **Reload GNOME extension (hot reload)** calls the
same `HotReload` method on the extension object, from an idle source:
the swap destroys the menu whose activate handler asks for it. Its
**Reload deck code (hot reload)** sends SIGHUP to the deck unit's main
process only when `deckReloadPlan()` (`lib/deck-service.js`) finds a
SIGHUP handler in that process's `SigCgt` mask and no controller in the
deck lock; otherwise it restarts the unit, since a program without the
handler dies of the signal and `Restart=on-failure` does not start a
program ended by SIGHUP. systemctl kill exits 0 whatever the program
does with the signal, so the indicator reads the unit's journal since
the signal at the times of `DECK_RELOAD_READ_AT_MS` and
`deckReloadOutcome()` turns the program's hot reload lines into the
notice: reloaded, refused with the old code kept, or failed to start.

## Settings + migrations

- `Gio.Settings(schema_id='org.gnome.shell.extensions.erplibre-home')`.
- Schema in `schemas/*.gschema.xml`, compiled at install via
  `glib-compile-schemas`.
- Migrations in `lib/migrations.js`, runner exits on first failed
  step so the next launch retries.

## Translations

- Source strings in JS through `_()` (`lib/i18n.js` thin wrapper
  over the GNOME extension's `gettext`).
- Catalogues under `po/{lang}.po`, compiled to
  `locale/{lang}/LC_MESSAGES/erplibre-home.mo` at install.
- Locale resolution comes from the system `LANG`; the
  `gettext-domain` field in `metadata.json` ties it together.

## Tests

- `test/unit/*.test.js` — Node tests covering pure helpers.
- `test/e2e_nested.sh` — opt-in headless gnome-shell smoke test:
  ACTIVE, D-Bus up, and every indicator mounted.
- `lib/shell-compat.js` — one helper per Shell/Mutter API that changed
  between the declared GNOME versions.
- `test/manual.md` — checklist for shell-only behaviours.
