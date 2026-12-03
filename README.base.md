<!---------------------------->
<!-- multilingual suffix: en, fr -->
<!-- no suffix: en -->
<!---------------------------->

<!-- [en] -->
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

<!-- [fr] -->
# ERPLibre Home — extension GNOME Shell

Une extension GNOME Shell qui ajoute six indicateurs à la barre du haut :
tuilage des fenêtres et jeux, sessions Claude Code, liste de médias,
instances ERPLibre, hôtes SSH du réseau et Stream Deck Elgato. Elle
exporte aussi une interface D-Bus, par laquelle le programme Stream Deck
d'[ERPLibre](https://github.com/ERPLibre/ERPLibre) tuile les fenêtres et
suit les sessions depuis les touches du deck.

- UUID : `erplibre-home@technolibre.ca`
- GNOME Shell 45 à 51 (`shell-version` dans `metadata.json`)
- Licence : AGPL-3.0 ou ultérieure (`LICENSE`)

ERPLibre Home est le côté poste de travail de l'environnement personnel
d'ERPLibre ;
[ERPLibre Home Mobile](https://github.com/TechnoLibre/technolibre_home_mobile)
en est le pendant mobile. Le Stream Deck est un périphérique d'entrée
parmi d'autres : son programme pilote l'extension par l'interface D-Bus
publique décrite plus bas, ouverte à tout autre client, et les menus des
indicateurs fonctionnent sans aucun deck.

L'extension fonctionne seule. Dans un checkout d'ERPLibre, elle gagne les
fonctions Stream Deck : voir [Dans ERPLibre](#dans-erplibre).

## Indicateurs

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
| Id          | Icône par défaut              | Rôle                                                                          |
|-------------|-------------------------------|-------------------------------------------------------------------------------|
| controller  | `input-gaming-symbolic`       | D-Bus de tuilage + sous-menu Games + lien vers les préférences                |
| pencil      | `document-edit-symbolic`      | Ouvre un `gnome-terminal` avec `claude` dans un chemin choisi (Resume / Fresh / Custom) |
| media       | `video-x-generic-symbolic`    | Liste vidéo / audio ouverte via navigateur, `mpv --start=<position>`, VLC ou Spotify |
| erplibre    | `network-server-symbolic`     | Instances ERPLibre locales + distantes ; login Selenium / xdotool via KeepassXC |
| network     | `network-wired-symbolic`      | Découverte SSH (`nmap -p22` ou `nc` en repli) + hôtes de `~/.ssh/config`      |
| device      | `input-tablet-symbolic`       | Liste des Stream Deck USB Elgato ; démarrage / redémarrage du programme du deck, rechargement à chaud de son code et de cette extension ; versions des composants avec leurs commits |
| workspaces  | aucune (texte)                | Nom de l'espace de travail actif, en couleur ; les espaces en tuiles disposées comme Mutter les dispose (rangée, colonne ou grille), un clic pour changer ; renommer l'un ou tous (les noms de GNOME), couleur (automatique dans l'ordre des espaces, celle du thème, la palette ou une couleur personnalisée par un sélecteur de couleur), lien vers les préférences |
| terminals   | `utilities-terminal-symbolic` | Fenêtres de terminal par écran (connecteur, moniteur, GPU qui le pilote), shells avec dossier, commande et mémoire ; nouveau terminal, afficher, fermer après confirmation ; enregistrer et restaurer des dispositions nommées des fenêtres de terminal |

Chaque indicateur peut être activé ou désactivé dans la fenêtre de
préférences. Sans ERPLibre autour de l'extension, tout fonctionne sauf ce
qui lance les programmes d'ERPLibre : le sous-menu Games du contrôleur (la
galerie de jeux d'ERPLibre) et le démarrage et redémarrage du programme
Stream Deck par l'indicateur device. Ces entrées disent que le niveau
Stream Deck n'est pas installé.

Le sous-menu « ℹ Versions » du menu device, juste avant « ⚙ Ouvrir les
préférences », donne une ligne par composant, lue à chaque ouverture du
menu : le programme Stream Deck, le
Python de son venv, cette extension, ERPLibre
(`.erplibre-semver-version`), Odoo (`.odoo-version`, s'il existe) et
GNOME Shell. Une version tenue dans un clone git porte son commit,
`v1.9.a1b2c3d` ; `?` tient lieu d'une version illisible. La ligne du
programme Stream Deck donne la version qui tourne, tirée de
l'enregistrement que le deck écrit à chaque démarrage et rechargement
(`$XDG_STATE_HOME/erplibre-home/deck_running.json`, cru tant que son
processus tourne et que sa ligne de commande nomme
`erplibre_streamdeck`) ; quand le clone du deck sur disque porte un autre
commit, une ligne « Clone du Stream Deck » donne la version et le commit
du clone, non chargés : un rechargement du deck les charge. Sans
programme du deck en marche, la ligne indique « arrêté » et « Clone du
Stream Deck » donne la version du clone. Un programme du deck antérieur
au contrat 1.11 n'écrit pas d'enregistrement : l'extension le trouve
alors par le verrou du deck (`$XDG_RUNTIME_DIR/erplibre-home/deck.lock`,
tenu sous le nom `tiler`), et la ligne indique « en marche, version non
enregistrée » à côté de celle du clone. La ligne de
l'extension donne le commit d'où le code en cours a été chargé ; quand
son dépôt a avancé depuis, une ligne « Dépôt de l'extension » donne la
version et le commit du dépôt, pas encore chargés : le rechargement à
chaud du menu device ou une nouvelle connexion les charge. Un clic sur
une ligne la copie, « Tout copier » copie toutes les lignes.

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
## Installer

Il faut GNOME Shell 45 à 51 (la liste `shell-version` de
`metadata.json` : le Shell refuse une autre version majeure), git,
`glib-compile-schemas` (paquet
`libglib2.0-bin` sur Debian et Ubuntu) et, pour les traductions, `msgfmt`
(paquet `gettext`). Les indicateurs appellent un terminal (`ptyxis`,
`gnome-terminal`, `xterm` ou `kgx`, choisi par `terminal-app`), `nmap` ou
`nc`, `mpv`, `keepassxc-cli` et `xdotool` quand ils sont présents ; la
couleur personnalisée d'un espace de travail demande `gjs` et GTK 4
(`gir1.2-gtk-4.0`). Cloner
le dépôt n'importe où, compiler le schéma et les traductions, et lier le
clone dans le répertoire des extensions de l'utilisateur sous son UUID :

<!-- [end] -->
<!-- [common] -->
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

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
Puis fermer la session et la rouvrir : sous Wayland, GNOME Shell ne trouve
une nouvelle extension qu'à l'ouverture de session, donc
`gnome-extensions enable` échoue avant. `tools/enable_next_login.py` écrit
plutôt la clé GSettings que le Shell lit à l'ouverture.

Pour mettre à jour : `git pull`, relancer les deux compilations, fermer
la session et la rouvrir. Pour retirer :
`gnome-extensions disable erplibre-home@technolibre.ca` et supprimer le
lien.

Une modification de `schemas/*.gschema.xml` ne prend effet qu'une fois
que `glib-compile-schemas schemas/` a refait `gschemas.compiled` et que
GNOME Shell a rechargé l'extension : fermer la session et la rouvrir sous
Wayland, ou `Alt+F2`, `r` sous X11. D'ici là, l'extension en marche lit
l'ancien schéma, et une nouvelle clé y manque.

Les pastilles de sessions Claude du crayon demandent le hook décrit dans
[hooks/README.fr.md](hooks/README.fr.md).

<!-- [end] -->
<!-- [en] -->
## Inside ERPLibre

ERPLibre clones this repository at `script/gnome-extension/erplibre_home/`
of a checkout, by Google Repo (manifest group `erplibre_home`) or by its
installer `script/install/install_erplibre_home.sh`, and follows `main`:
there are no release tags. From the checkout root:

<!-- [fr] -->
## Dans ERPLibre

ERPLibre clone ce dépôt dans `script/gnome-extension/erplibre_home/` d'un
checkout, par Google Repo (groupe de manifeste `erplibre_home`) ou par son
installateur `script/install/install_erplibre_home.sh`, et suit `main` : il
n'y a pas d'étiquettes de version. Depuis la racine du checkout :

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
| Cible | |
|---|---|
| `make erplibre_home_install` | niveau de base : clone, lien, schéma, traductions, activation à la prochaine ouverture de session |
| `make erplibre_home_install_extension` | l'extension seule |
| `make erplibre_home_enable_extension` | activer à la prochaine ouverture de session |
| `make erplibre_home_uninstall_extension` | désactiver, retirer le lien et les copies de rechargement à chaud |
| `make erplibre_home_reload` | rechargement à chaud dans la session en cours |
| `make erplibre_home_compile_locale` | compiler `po/*.po` |
| `make erplibre_home_dev_nested` / `make erplibre_home_e2e_nested` | `dev_nested.sh` / `test/e2e_nested.sh` |
| `make claude_install_hooks` | `hooks/install_claude_hooks.py` |
| `make test_gnome_extension` | les tests ci-dessous |
| `make erplibre_home_streamdeck_install` | le niveau Stream Deck d'ERPLibre |

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
L'extension trouve le checkout à partir de son propre chemin, liens
suivis (`lib/project-root.js`), puis lance le programme Stream Deck
d'ERPLibre, sa galerie de jeux, ses instances et son menu TODO.
[CONTRACT.md](CONTRACT.md) liste ce sur quoi chaque côté compte : les
fichiers, outils et méthodes D-Bus qu'utilise ERPLibre, et les chemins
d'ERPLibre qu'utilise l'extension. Un changement qui le rompt augmente la
version MAJOR du contrat et va sur `main` en même temps que le changement
correspondant dans ERPLibre.

Le programme Stream Deck est un dépôt à part, qu'ERPLibre clone dans
`script/stream_deck/deck/`. Dans un checkout plus ancien, sans ce clone,
l'extension trouve le même programme directement sous
`script/stream_deck/` (`lib/deck-layout.js`).

ERPLibre garde aussi les captures d'écran de l'extension et du deck, dans
`script/stream_deck/screenshots/`, avec le `capture.sh` qui les prend.

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
## Préférences

`gnome-extensions prefs erplibre-home@technolibre.ca`

Pages : Buttons, Pencil, Media, ERPLibre, Network, Inventaire Odoo, Theming, Advanced, Sync, Log, Help, About.

## Clés GSettings

Schéma `org.gnome.shell.extensions.erplibre-home`. Toutes les clés :

- `enable-controller`, `enable-pencil`, `enable-media`, `enable-erplibre`, `enable-network`, `enable-device`, `enable-summary`, `enable-workspaces`, `enable-terminals` (booléens ; `enable-summary` vaut `false` par défaut)
- `enable-film` (`b`), `films` (`s`) — dépréciées, lues une fois par la migration v1→v2 vers `enable-media` et `media`
- `terminal-app` (`s` : `auto`, `ptyxis`, `gnome-terminal`, `kgx`) — le terminal que lance chaque action « ouvrir dans un terminal » ; `auto` prend le premier de ptyxis, gnome-terminal, xterm, kgx, et un terminal nommé absent revient à `auto` ; `terminals-sort` (`s` : `monitor`, `memory`) — ordre des shells dans le menu des terminaux ; les deux restent hors de la synchronisation git
- `terminal-layouts` (`s`, JSON `{"version": 1, "layouts": [...]}`) — les dispositions enregistrées des fenêtres de terminal ; `terminal-layout-autorestore` (`s`) — le nom de la disposition restaurée à l'ouverture de session, vide = aucune ; les deux restent hors de la synchronisation git
- `terminal-labels` (`s`, JSON `{"version": 1, "entries": [...]}`) — les noms et les couleurs donnés aux fenêtres de terminal, voir [Noms et couleurs des terminaux](#noms-et-couleurs-des-terminaux) ; reste hors de la synchronisation git
- `workspace-colors` (`as`, par index d'espace de travail) — la couleur de chaque espace de travail dans l'indicateur workspaces : `#rrggbb`, `none` pour la couleur du thème, vide (ou absente, ou invalide) pour la couleur automatique, la palette prise dans l'ordre des espaces (l'espace 1 reçoit la première couleur) ; reste hors de la synchronisation git. Les noms ne sont pas une clé de cette extension : ce sont les `workspace-names` de GNOME, dans `org.gnome.desktop.wm.preferences`, partagés avec la vue d'ensemble et l'extension Workspace Indicator
- `workspace-layout` (`s` : `horizontal`, `vertical`, `grid`, défaut `horizontal`), `workspace-grid-fixed` (`s` : `rows`, `columns`, défaut `rows` : le côté de la grille qui est fixé), `workspace-grid-rows` et `workspace-grid-columns` (`i`, 2 à 8, défaut `2`), `workspace-grid-show-line` et `workspace-grid-show-column` (`b`, défaut `false` : en grille, le nom de chaque espace commence par sa ligne, sa colonne ou les deux sur l'étiquette de la barre supérieure, les tuiles du menu et les touches du Stream Deck), `keep-active-when-locked` (`b`, défaut `true` : la disposition continue pendant le verrouillage de l'écran) — la disposition des espaces de travail, voir [Disposition des espaces de travail](#disposition-des-espaces-de-travail) ; les sept restent hors de la synchronisation git
- `auto-reload-on-commit` (`b`, défaut `false`), `auto-reload-run-tests` (`b`, défaut `false`), `auto-reload-clean` (`b`, défaut `true`) — le rechargement à chaud automatique à chaque nouveau commit, voir [Rechargement à chaud automatique](#rechargement-à-chaud-automatique) ; les trois restent hors de la synchronisation git
- `button-order` (`as`) — ordre gauche → droite
- `panel-box` (`s`, défaut `left`) — `left` (côté droit de la zone gauche, juste avant l'horloge centrale), `center` ou `right`
- `panel-icon-spacing` (`i`, 0 à 12, défaut `4`) — marge en pixels de chaque côté des boutons de cette extension dans la barre du haut (le thème en met 12) ; plus bas rapproche les icônes ; réglée dans Buttons → Barre du haut → Espacement des icônes, appliquée à chaud ; reste hors de la synchronisation git
- `paths`, `media`, `instances` (`s`, JSON)
- `recent-paths` (`s`, JSON) — les derniers chemins lancés par le crayon, 10 au plus
- `media-active-tab` (`s` : `all`, `video`, `audio`), `media-sort-mode` (`s` : `last_played`, `alpha`, `play_count`, `rating`, `added`), `media-group-by` (`s` : `none`, `artist`, `album`, `genre`, `year`) — les vues du menu et de la bibliothèque média
- `terminal-claude-cmd` (`s`, défaut `claude --resume`)
- `erplibre-auto-detect` (`b`, défaut `true`), `erplibre-local-pattern` (`s`, défaut `~/erplibre*`) — les instances locales
- `network-cidrs` (`as`), `network-ssh-user` (`s`), `network-use-nmap` (`b`), `network-read-ssh-config` (`b`), `network-auto-refresh-sec` (`i`)
- `network-open-scan-age-sec` (`i`, défaut `3600`) — ouvrir le menu réseau ne lance un scan que si le dernier a au moins cet âge, si aucun n'a tourné depuis le démarrage de l'extension ou si le dernier n'a trouvé aucun réseau ; sinon il montre les résultats gardés, et « Relancer le scan » scanne aussitôt. `0` scanne à chaque ouverture
- `device-auto-refresh-sec` (`i`) — inutilisée : le menu device suit la surveillance USB et n'a pas de minuterie ; la clé reste pour qu'un ancien fichier de réglages s'importe encore
- `icon-overrides` (`s`, JSON)
- `enable-git-sync` (`b`), `git-sync-path` (`s`)
- `enable-icon-badges` (`b`, défaut `true`) — affiche les pastilles de comptage sur les icônes ; `badge-orientation` (`s` : `vertical`, `horizontal`)
- `enable-claude-state-watch` (`b`, défaut `true`) — surveille les fichiers d'état Claude pour le badge du crayon ; `enable-claude-desktop-notify` (`b`, défaut `true`) — notifie quand une session demande attention
- `schema-version` (`i`), `migration-done` (`b`) — les migrations déjà faites
- `workspace-grid-prefix-migrated` (`b`, défaut `false`) — activée une fois `workspace-grid-show-line` reportée à son sens actuel sur cette machine, voir [Disposition des espaces de travail](#disposition-des-espaces-de-travail) ; reste hors de la synchronisation git
- `inventory-destinations` (`s`, JSON) — les instances Odoo qui reçoivent l'inventaire des Stream Deck ; aucun jeton là, les jetons vivent dans le trousseau GNOME
- `inventory-pilot` (`s`) — l'id de la destination dont l'Odoo configure le Stream Deck, vide pour aucune ; `inventory-apply-request` (`s`) — écrite par les préférences pour appliquer une révision ou garder les valeurs locales, vidée par l'extension

## Inventaire Odoo

L'extension peut remonter les Stream Deck du poste à une ou plusieurs
instances Odoo qui ont le module ERPLibre `erplibre_streamdeck` : quels
decks sont branchés et depuis quand, le programme du deck et l'état de son
service, le système, et les versions de GNOME Shell, de l'extension et du
checkout ERPLibre. Odoo tient l'inventaire et l'historique des
branchements ; il ne se connecte jamais au poste.

Dans les préférences, page **Inventaire Odoo** :

1. ajouter une destination : une instance de l'indicateur ERPLibre, ou
   tout Odoo par son URL, et sa base de données. HTTPS est exigé, sauf
   vers cette machine (`localhost`, `127.0.0.0/8`, `[::1]` : une instance
   locale, un tunnel SSH) ;
2. l'inscrire par un code d'appairage (dans Odoo, **Stream Deck › Mes
   postes › Ajouter un poste** : 8 caractères, valable 10 minutes, à usage
   unique), une clé d'API, ou un identifiant et un mot de passe ;
3. sa ligne montre ensuite l'état : à jour, hors ligne avec les événements
   en attente, inscription révoquée, ou refusé avec la raison. Le menu de
   l'indicateur device dit la même chose en une ligne.

Odoo rend un jeton de poste, qui vit dans le trousseau GNOME (schéma
libsecret `ca.technolibre.erplibre-home.inventory`) et nulle part
ailleurs ; le code, la clé ou le mot de passe n'est envoyé qu'une fois et
n'est jamais gardé. **Désinscrire** révoque le jeton dans Odoo et l'oublie
ici, et les événements qui attendaient encore cet Odoo sont abandonnés :
ils n'atteignent jamais une inscription suivante ; **Retirer** fait de
même, puis supprime la destination et son fichier d'état.

Quand Odoo est arrêté ou lent, les événements attendent dans une file par
destination (1000 événements ou 30 jours) et arrivent dans Odoo avec
l'heure où ils ont eu lieu : GNOME Shell n'attend jamais Odoo. Un deck
branché ou débranché pendant que l'inventaire est arrêté (écran verrouillé,
session fermée) est signalé à son démarrage suivant, daté de ce moment. Le
protocole est dans [CONTRACT.md](CONTRACT.md), section « Odoo inventory ».

### Configuration par Odoo

Une destination au plus, cochée **Pilote** dans sa ligne, peut configurer
le Stream Deck : le programme du deck, les plugins coupés, le
rafraîchissement des sessions et les jeux, et rien d'autre. Son Odoo
envoie une révision dans la réponse à une remontée ; rien n'est écrit
avant le clic de l'employé. Une nouvelle révision s'annonce une fois par
une notification avec **Appliquer**, par une entrée du menu de
l'indicateur device qui liste les clés changées, et par un bouton
**Appliquer** dans la ligne de la destination. À la première remontée
pilote, Odoo peut plutôt demander : **Prendre les réglages d'Odoo**
applique ses valeurs, **Garder mes réglages** n'écrit rien et Odoo adopte
les valeurs locales ; les réglages verrouillés sont ensuite proposés avec
**Appliquer**, comme d'habitude.

Appliquer vérifie d'abord chaque valeur (une seule hors de la liste
refuse toute la révision), puis réécrit
`~/.config/erplibre-home/streamdeck.conf` en un remplacement atomique,
toute autre ligne gardée, et redémarre le service du deck quand il tourne
et qu'un réglage autre que les jeux a changé. Odoo reçoit aussitôt
`applied` ou le refus et sa raison. Une révision que le fichier contient
déjà est remontée appliquée, sans notification, sauf si son redémarrage a
échoué : elle reste alors proposée jusqu'à ce qu'un clic redémarre le
service.
`$XDG_STATE_HOME/erplibre-home/pilot.json` dit au menu TODO d'ERPLibre
quels réglages Odoo a verrouillés.

Odoo peut aussi disposer les touches d'accueil de chaque modèle de deck :
quelle touche ouvre quel plugin, lesquelles portent le tableau de bord,
lesquelles restent noires, avec une icône et un libellé. L'extension
envoie à Odoo le catalogue du programme du deck du checkout (ses plugins
à touche d'accueil, ses icônes, la géométrie de chaque modèle), lu à son
démarrage et quand le commit du checkout change. Une disposition dont le
catalogue ne permet pas l'action, l'icône ou la touche, ou qui nomme un
plugin coupé, refuse la révision ; au clic,
`~/.config/erplibre-home/keymap.json` est écrit avec `streamdeck.conf`,
les deux ou aucun, avant un seul redémarrage du service du deck, qui le
lit à son démarrage. Seuls les modèles qu'Odoo dispose y sont remplacés :
la disposition d'un autre modèle, éditée à la main, reste.

## Pastilles de comptage

Chaque indicateur visible accompagne son icône de la barre du haut de
petites pastilles de comptage colorées, deux au plus, à droite de
l'icône : empilées avec `badge-orientation` `vertical` (le défaut),
dans une police plus petite pour que deux tiennent dans la hauteur de la
barre, côte à côte avec `horizontal`. Tant qu'un compte s'affiche, l'icône et ses
comptes tiennent dans une même pilule arrondie, teintée de la couleur du
compte le plus urgent : un compte se lit toujours comme celui de l'icône
à sa gauche. Une icône sans compte reste nue :

- **controller** — nombre de Stream Decks détectés
- **pencil** — première pastille : chemins configurés ; deuxième
  pastille (seulement quand ≥1 session Claude tourne) : nombre de
  sessions vivantes ; troisième pastille (seulement si au moins une
  session attend l'utilisateur) : compte en attente, jaune sur hook
  `Stop` (tour de l'assistant fini), rouge si hook `Notification`
- **media** — nombre d'entrées média
- **erplibre** — instances locales + distantes
- **network** — hôtes `~/.ssh/config` + résultats du dernier scan
- **device** — nombre de Stream Decks
- **terminals** — nombre de fenêtres de terminal

Le survol d'une icône donne les mêmes comptes en toutes lettres, le nom
accordé au compte, au singulier pour 0 et 1 dans les deux langues :
`0 deck`, `1 deck`, `2 decks`, `0 terminal`, `1 terminal`,
`3 terminaux`.

Le menu déroulant du crayon ajoute aussi une pastille par ligne pour
les chemins qui ont des sessions Claude actives.

## Noms et couleurs des terminaux

Dans le menu des terminaux, le sous-menu de chaque fenêtre a
**Renommer…**, qui nomme la fenêtre (un nom vide lui rend son titre),
et ses couleurs : **Aucune couleur** et la palette des espaces de
travail. La fenêtre apparaît alors sous son nom, derrière une pastille
de sa couleur, dans le menu et sur la page des terminaux du Stream Deck,
qui la renomme et la colore aussi. Les noms vivent dans
`terminal-labels`, sur ce poste seulement. Une fenêtre est reconnue par
la séquence stable de Mutter, qu'un redémarrage de GNOME Shell
renumérote : un nom retrouve alors sa fenêtre par son processus de
terminal et son titre exact, celui qu'avait la fenêtre quand le menu ou
le Stream Deck l'a lue pour la dernière fois, et reste sans fenêtre quand deux fenêtres
de ce processus partagent ce titre. L'entrée d'un processus de terminal
qui n'a plus de fenêtre est retirée.

Chaque ligne de fenêtre finit par son espace de travail tel que le nomme
l'indicateur des espaces : son nom GNOME, précédé dans la disposition en
grille de sa ligne, de sa colonne ou des deux quand **Afficher le numéro
de ligne** ou **Afficher le numéro de colonne** est activé
(`build · L1C2 · Code`). Le nom y est entier, jamais coupé : une ligne
de menu a la place qui manque à la barre supérieure et aux tuiles. Le
menu ouvert suit ces interrupteurs dès qu'ils changent.

## Dispositions des terminaux

**Enregistrer la disposition…** dans le menu des terminaux enregistre,
sous un nom (le nombre d'écrans est proposé), chaque fenêtre ptyxis,
gnome-terminal et kgx : son terminal, son écran par connecteur (`eDP-1`,
`DP-3`…), son espace de travail, son rectangle relatif à cet écran, ses
états maximisé et plein écran, et les dossiers de ses shells.
**Dispositions** restaure ou supprime une disposition enregistrée ;
remplacer ou supprimer demande d'abord.

Une restauration déplace d'abord les fenêtres de terminal ouvertes qui
correspondent à une fenêtre enregistrée (même terminal, puis un titre
qui correspond, puis la plus proche), puis ouvre les autres une à une,
20 au plus, et place chacune quand elle apparaît. Une fenêtre
enregistrée qui a des dossiers ne prend qu'une fenêtre ouverte dont le
titre est le même ou nomme un de ses dossiers ; sinon elle s'ouvre de
nouveau, et ses dossiers ne sont pas perdus. Les fenêtres sont placées
espace de travail par espace de travail, en ordre croissant : avec des
espaces de travail dynamiques, un espace manquant prend le dernier,
vide, ou un nouveau après lui, de sorte que les fenêtres enregistrées
ensemble restent ensemble et que l'ordre des espaces est gardé, sans
laisser sous elles d'espace vide que GNOME retirerait. Une fenêtre
enregistrée sur tous les espaces à sa propre demande y est remise ;
celle qui n'y était que parce qu'elle était sur un écran secondaire,
quand les espaces ne couvrent que l'écran principal, ne l'est pas. Sur
un écran d'une autre taille que celui enregistré, les rectangles sont
mis à l'échelle. gnome-terminal rouvre
les dossiers supplémentaires en onglets de la nouvelle fenêtre, ptyxis
et kgx les ajoutent en onglets une fois la fenêtre activée ; un terminal
sans option d'onglet (xterm) ouvre jusqu'à deux fenêtres de plus. Une fenêtre dont l'écran est absent va sur
l'écran principal, dans ses limites, et la notification de fin la
compte.

Les dossiers sont approximatifs : aucun terminal ne dit quel onglet est
dans quelle fenêtre. Une fenêtre reçoit le dossier que nomme son titre,
s'il en nomme un ; les autres dossiers de son processus de terminal sont
répartis entre ses fenêtres, de sorte qu'une restauration peut regrouper
les onglets autrement.

**Restaurer à l'ouverture de session** (groupe Terminaux des
préférences) nomme une disposition restaurée une fois par session, cinq
secondes après le premier démarrage de l'indicateur des terminaux ; un
déverrouillage d'écran ou un rechargement ne restaure pas de nouveau.
La session est le processus GNOME Shell, reconnu à son heure de
démarrage : un répertoire d'exécution qui survit à une déconnexion
(lingering, autre session ouverte) n'empêche pas la restauration
suivante, et un indicateur reconstruit pendant les cinq secondes
(panneau réarrangé, réglages synchronisés) restaure à sa place.

## Disposition des espaces de travail

Buttons → Disposition des espaces de travail dispose les espaces de
gauche à droite (la disposition de GNOME, que l'extension laisse alors
telle quelle), de haut en bas, ou en grille. La disposition est celle
de Mutter : les raccourcis de changement la parcourent, et l'indicateur
des espaces de travail en tire son menu.

Une grille fixe soit son nombre de lignes (**Fixer : Nombre de lignes**,
le défaut), soit son nombre de colonnes, de 2 à 8 ; l'autre côté suit le
nombre d'espaces de travail. Des lignes fixes remplissent la grille
colonne par colonne, de haut en bas puis la colonne suivante à droite :
avec 2 lignes, 6 espaces se lisent 1 3 5 sur 2 4 6. Des colonnes fixes la
remplissent ligne par ligne : avec 2 colonnes, 1 2 sur 3 4 sur 5 6.

**Afficher le numéro de ligne** et **Afficher le numéro de colonne**,
désactivés par défaut et quel que soit le côté fixé, font commencer le
nom de chaque espace par sa ligne (`L2 · Espace de travail 5`), sa
colonne (`C3 · Espace de travail 5`) ou, les deux activés, sa ligne et
sa colonne (`L2C3 · Espace de travail 5`), comptées à partir de 1. Le
préfixe paraît sur l'étiquette de l'indicateur dans la barre supérieure
(l'espace actif), sur chaque tuile de son menu (la case de cette tuile)
et dans `label` de `GetWorkspaces`, que la page des espaces du Stream
Deck affiche sur ses touches. Les numéros sont la case où Mutter place
l'espace, celle que parcourt Ctrl+Alt+flèches : dans une grille de plus
de 8 colonnes, que le menu dessine en bandes de 8 empilées de haut en
bas, la ligne est celle de Mutter, et non celle de la tuile dans le
menu. Le préfixe compte dans la longueur de ce qui l'affiche,
32 caractères sur l'étiquette de la barre supérieure et dans `label`,
14 sur une tuile : il n'est jamais coupé, le nom est coupé à la place
qu'il laisse, `…` en dernier (`L2 · Customer…` sur une tuile). Une
tuile dont l'espace garde son nom par défaut montre son numéro seul,
après le préfixe quand il y en a un (`L2 · 5`, `5`), puisque le nom par
défaut coupé à 14 se lit pareil sur chaque tuile. Le lecteur d'écran entend le nom entier.

**Afficher le numéro de ligne** préfixait la colonne quand les colonnes
étaient fixées. Au premier lancement de cette version, une machine aux
colonnes fixées, l'interrupteur de ligne activé et celui de colonne
désactivé, voit celui de colonne activé et celui de ligne désactivé :
ses étiquettes gardent leur colonne. Tout autre réglage reste tel quel,
et le changement n'a lieu qu'une fois (`workspace-grid-prefix-migrated`).

| Disposition        | Ctrl+Alt+flèches | Animation du changement   | Vue d'ensemble, balayage du pavé |
|--------------------|------------------|---------------------------|----------------------------------|
| De gauche à droite | gauche, droite   | celle de GNOME Shell      | celles de GNOME Shell, une rangée |
| De haut en bas     | haut, bas        | celle de GNOME Shell, verticale | celles de GNOME Shell, verticales (vignettes en rangée) |
| Grille             | les quatre       | dans le sens réel, diagonales comprises (celle de l'extension) | une rangée |

De haut en bas est natif dans GNOME Shell pour l'animation du
changement, la vue d'ensemble et le balayage du pavé tactile ; les
vignettes des espaces de la vue d'ensemble et la fenêtre du sélecteur
qu'affiche Ctrl+Alt+flèches restent une rangée dans toute disposition.
GNOME Shell ignore alors les raccourcis gauche/droite, Super+Page
préc./suiv. compris : utiliser Ctrl+Alt+Haut/Bas. Une grille est tenue par Mutter, mais GNOME Shell
dessine toute disposition autre qu'une colonne unique comme une rangée.
L'extension fait glisser l'animation du changement dans le sens réel en
remplaçant, en mode grille seulement, quatre membres de l'animation des
espaces de travail de GNOME Shell ; la vue d'ensemble, les vignettes des
espaces et le balayage du pavé tactile restent une rangée. Si une version
de GNOME renomme l'un de ces membres, la grille fonctionne toujours avec
le glissement latéral de GNOME Shell, et le journal le dit.

Avec les espaces dynamiques, GNOME garde un seul espace vide à la fin et
retire un espace vide du milieu, ce qui déplacerait chaque espace
suivant dans une autre case. En mode grille, l'extension remplace cette
règle : jusqu'au dernier espace utilisé, les colonnes (lignes fixes) ou
les lignes (colonnes fixes) restent entières, même avec des espaces vides
parmi elles, et une colonne vide reste à leur droite, ou une ligne vide
en dessous ; Ctrl+Alt+flèches depuis un espace utilisé trouvent toujours
un espace. Ouvrir une fenêtre dans cette colonne ou ligne vide en ajoute
une autre ; s'y trouver n'en ajoute aucune, donc avancer plus loin
depuis là ne bouge pas. En lignes fixes, la colonne de l'espace où l'on
se trouve reste entière. Une colonne ou une ligne au-delà de la vide s'en
va une fois vide et quittée. L'extension coupe aussi
l'insertion d'espaces de GNOME en grille : déplacer une fenêtre vers la
gauche depuis le premier espace (Ctrl+Maj+Alt+Gauche) la laisse là, et
une fenêtre déposée entre deux vignettes de la vue d'ensemble va dans
l'espace qui suit l'écart. Des espaces peuvent encore changer de place
dans trois cas : écran verrouillé avec **Garder la disposition pendant
le verrouillage** désactivé, la règle de GNOME retire les espaces vides
du milieu ; une version de GNOME
dont le suivi des espaces ne correspond plus garde la règle de GNOME, et
une version sans l'appel d'insertion garde l'insertion de GNOME, chacune
le disant dans le journal ; une vérification qui échoue exécute celle de
GNOME. Un nombre fixe d'espaces évite les trois. Le groupe propose aussi **Utiliser R × C espaces de
travail fixes**, qui passe GNOME à un nombre fixe d'espaces, et
**Revenir aux espaces de travail dynamiques** le défait. Ces deux
boutons sont les
seuls endroits qui écrivent les réglages de GNOME (`dynamic-workspaces`,
`num-workspaces`) ; activer ou désactiver l'extension ne le fait jamais.
La désactiver remet la disposition de GNOME.

**Garder la disposition pendant le verrouillage**, activé par défaut et
affiché hors de la disposition de gauche à droite, garde la disposition,
l'animation du changement de la grille et sa règle des espaces
dynamiques sur l'écran de verrouillage : la grille et ses espaces sont
au déverrouillage tels qu'avant. Rien d'autre de l'extension n'y tourne :
les boutons de la barre supérieure, leurs menus, les fenêtres de
dialogue, les notifications et l'interface D-Bus s'arrêtent au
verrouillage et reviennent au déverrouillage ; les appels du Stream Deck
échouent donc écran verrouillé, comme quand l'extension est désactivée.
Désactivé, la disposition s'arrête au verrouillage : la disposition et
la règle de GNOME s'appliquent jusqu'au déverrouillage, ce qui, avec des
espaces dynamiques en grille, peut retirer un espace vide du milieu et
déplacer les fenêtres qui suivent dans d'autres cases.

## D-Bus

Chemin d'objet `/org/gnome/Shell/Extensions/ERPLibreHome`, interface
`org.gnome.Shell.Extensions.ERPLibreHome`, sur le nom de bus de session de
GNOME Shell `org.gnome.Shell`. [CONTRACT.md](CONTRACT.md) liste les
méthodes qu'appelle ERPLibre (tuilage, minuteries, dispositions, fenêtres,
sessions Claude et mpv, rechargement à chaud). Les menus utilisent aussi :

- `OpenPath(s) -> b`
- `OpenMedia(s, s) -> b  (alias OpenFilm kept)` (player = `browser` | `mpv`)
- `OpenInstance(s, s) -> b` (action = `url` | `login` | `copy_user` | `copy_pass` | `open_keepass` | `start_server`)
- `ScanNetwork() -> s`
- `ListPaths() -> s`, `ListMedia() -> s  (alias ListFilms kept)`, `ListInstances() -> s`, `ListDevices() -> s`

`ListInstances` donne les instances distantes, puis les locales détectées,
chacune avec l'id que prend `OpenInstance` (`local:<chemin>` pour une
locale). Par exemple, les chemins du crayon :

```bash
gdbus call --session --dest org.gnome.Shell \
  --object-path /org/gnome/Shell/Extensions/ERPLibreHome \
  --method org.gnome.Shell.Extensions.ERPLibreHome.ListPaths
```
Pour les pages de surveillance et de docteur du Stream Deck (contrat 1.6) :

- `TrackerStatus() -> s` et `AddTrackerTimerWithReason() -> s` : un JSON
  avec `ok` et une raison `reason` (`tracker_absent`, `tracker_disabled`,
  `tracker_error`, `tracker_api_changed`) là où `ListTrackerTimers` et
  `AddTrackerTimer` ne répondent que `[]` ou un texte vide.
- `ShowProbeLog(s probe_id, s payload_json) -> b` et
  `ShowAlertHistory(s payload_json) -> b` : une fenêtre dans le Shell
  avec l'état et l'historique d'une sonde, ou les alertes de toutes les
  sondes, les plus récentes d'abord, détails en chasse fixe, avec
  **Copier** (vers le presse-papiers) et **Fermer**. La charge s'affiche
  en texte brut, 64 Kio et 200 entrées au plus ; CONTRACT.md en donne
  le format.

Pour la page des espaces de travail du Stream Deck (contrat 1.7) :

- `GetWorkspaces() -> s` : un JSON avec l'index actif, le nombre,
  et pour chaque espace de travail son nom, sa couleur (`#rrggbb`, vide
  pour celle du thème), son étiquette de la barre supérieure (avec le
  préfixe de ligne et de colonne que demandent les interrupteurs), sa
  case dans la grille de Mutter et sa place (`L2C3` en grille, `C3` en
  rangée, `L3` en colonne, quels que soient les interrupteurs), la
  disposition et si les espaces sont dynamiques.
- `RenameWorkspace(i index) -> b` : ouvre la fenêtre de renommage de
  l'indicateur des espaces de travail pour cet espace, `-1` pour l'actif,
  et répond aussitôt.
- `ActivateWorkspace(i index) -> b` : bascule vers cet espace de travail.

Les deux répondent faux pour un index hors limites.

Pour la page de pavage du Stream Deck (contrat 1.8) :

- `GetFocusedWindowRect() -> s` : un JSON avec le cadre de la fenêtre
  active, la zone de travail de son écran, l'index de l'écran, ses
  drapeaux de maximisation et si elle est en plein écran ;
  `{"ok": false}` sans fenêtre active. Le deck s'en sert pour dessiner
  la fenêtre sur sa grille.
- `TileWindow(i cols, i rows, i col1, i row1, i col2, i row2) -> b`
  sort la fenêtre du plein écran et de la maximisation, la replace
  tant que cet état se stabilise, et la ramène dans la zone de travail
  quand l'application la garde plus grande que sa boîte (une taille
  minimale). Elle répond faux pour une grille de moins d'une colonne ou
  d'une ligne.

Pour la page des terminaux du Stream Deck (contrat 1.9) :

- `ListTerminals() -> s` : un JSON avec la palette offerte et chaque
  fenêtre de terminal : son identifiant (celui que prend
  `FocusWindowById`), son terminal, son titre, le nom et la couleur
  qu'on lui a donnés, l'étiquette affichée, son espace de travail, son
  écran et si elle a le focus, par espace de travail puis identifiant.
- `RenameTerminal(s id) -> b` : ouvre la fenêtre qui nomme cette
  fenêtre de terminal, préremplie, et répond aussitôt ; elle partage une
  seule fenêtre avec `RenameWorkspace`.
- `SetTerminalColor(s id, s color) -> b` : lui donne un `#rrggbb`, ou
  l'efface avec un texte vide.

Les deux répondent faux pour un identifiant qui ne nomme aucune fenêtre
de terminal.

Pour les dispositions de fenêtres du Stream Deck, par écran (contrat
1.10) :

- `ListWindows() -> s` : un JSON avec chaque fenêtre, son cadre, son
  espace de travail et l'index de son moniteur comme avant, et désormais
  l'identité de son écran (connecteur, index, nom et taille), son cadre relatif à cet écran, si
  elle est en plein écran, collante ou sur tous les espaces, et son
  terminal (ptyxis, GNOME Terminal, Console) ou null.
- `CaptureLayout(s options) -> s` : la même chose, chaque fenêtre avec
  `cwds` ; avec `{"terminals": true}`, chaque fenêtre de terminal reçoit
  les dossiers de ses shells, lus comme les lisent les dispositions du
  menu des terminaux.
- `RestoreLayout(s payload) -> i` : `{"windows": [...], "workspaces":
  true, "terminals": false}` remet chaque fenêtre enregistrée sur son
  propre écran, retrouvé par son connecteur même quand les écrans ont
  été réarrangés, mise à l'échelle sur un écran d'une autre taille, sur
  l'écran principal quand son écran est absent ; une fenêtre maximisée
  ou en plein écran retrouve cet état une fois son rectangle stabilisé.
  `workspaces` (vrai par défaut) remet aussi chaque fenêtre sur son
  espace de travail ; `terminals` (faux par défaut) rouvre un terminal
  enregistré qui n'est plus ouvert, avec son terminal, dans son dossier,
  puis le place ; un terminal ouvert se reconnaît à son titre ou aux
  dossiers de ses shells, si bien que celui dont le titre a changé est
  placé, pas rouvert. Elle répond le nombre de fenêtres placées plus les
  terminaux dont la réouverture a commencé.
- `ApplyLayout(s json) -> i` prend le tableau des fenêtres seul,
  espaces de travail activés et terminaux désactivés. Une fenêtre
  enregistrée avant 1.10, sans son écran, revient à ses coordonnées
  absolues.

Depuis le contrat 1.13, une disposition garde aussi l'ordre des fenêtres
et la taille des fenêtres maximisées :

- chaque fenêtre porte `focused`, vrai pour celle qui avait le focus ;
  une restauration élève les fenêtres qu'elle a placées dans leur ordre
  d'empilement enregistré, du bas vers le haut, et celle qui avait le
  focus en dernier, qui reçoit aussi le focus si elle est sur l'espace
  de travail actif (une restauration ne change jamais d'espace pour le
  lui donner). Une fois le dernier terminal rouvert ouvert, les
  terminaux rouverts sont élevés dans cet ordre, et la fenêtre qui avait
  le focus ne le reprend que s'il est encore sur une fenêtre de la
  restauration : une fenêtre ramenée entre-temps le garde ;
- une fenêtre maximisée dans les deux sens porte `restore_rect`, le
  cadre qu'elle reprend en quittant cet état, relatif à son écran.
  Mutter garde ce cadre sans l'exposer : l'extension suit donc chaque
  fenêtre depuis son démarrage et garde son dernier cadre hors des états
  maximisé, en mosaïque et plein écran. Une fenêtre déjà maximisée au
  démarrage de l'extension, ou ouverte maximisée, n'en a pas (`null`)
  avant d'avoir quitté cet état une fois. Une fenêtre déplacée vers un
  autre écran pendant qu'elle est maximisée emporte son cadre, à la même
  place sur son nouvel écran. Une restauration place la
  fenêtre sur son `restore_rect` puis la maximise, de sorte que la
  démaximiser rend la taille enregistrée ; celle qui n'en a pas n'est
  pas redimensionnée, seulement remise sur son écran et maximisée, et
  garde la taille qu'elle a ;
- les dossiers d'un terminal se rouvrent en onglets d'une seule
  fenêtre : gnome-terminal dans la commande qui ouvre la fenêtre, ptyxis
  et kgx par `--tab` une fois le focus donné à la nouvelle fenêtre.
  Quel dossier est dans quelle fenêtre d'un même processus de terminal
  reste approximatif, comme pour les dispositions du menu des
  terminaux.

## KeepassXC

Par instance ERPLibre : `keepass_db`, `keepass_keyfile` (optionnel), `keepass_yubikey_slot` / `keepass_yubikey_serial` (optionnel), `keepass_entry`. Le mot de passe maître est gardé en mémoire 5 minutes après le déverrouillage.

## Méthodes d'auto-login

- `selenium` — lance le `script/selenium/web_login.py` de l'instance avec son `.venv.erplibre/bin/python`. Repli sur `xdotool` si le venv manque.
- `xdotool` — expérimental. Ouvre l'URL, tape l'utilisateur, Tab, mot de passe, Entrée.
- `none` — masque l'item d'auto-login.

## Rechargement à chaud automatique

Préférences → Avancé → Rechargement à chaud automatique, désactivé par
défaut. Activé, l'extension surveille le dépôt git du checkout d'où elle
tourne (`.git`, y compris le gitdir d'un worktree lié) et charge chaque
nouveau commit, un nouveau HEAD, dans la session GNOME Shell en cours,
sans fermer la session. Enregistrer un fichier ne fait rien ; le commiter, si. Les
commits faits pendant la désactivation arrivent avec le suivant.

Avant le chargement, le commit est vérifié, chaque étape dans un
processus à part avec une limite de temps : la syntaxe de `extension.js`,
de `prefs.js` et de chaque fichier `.js` de `lib/`, `indicators/` et
`ui/` (`gjs -m tools/check-syntax.js`, sinon `node --check`), puis
`glib-compile-schemas --strict --dry-run` sur `schemas/`, puis, avec
`auto-reload-run-tests`, les tests unitaires node (sautés, avec une ligne
au journal, quand node n'est pas installé). Une étape qui échoue garde la version en cours et écrit la raison dans le journal de GNOME
Shell (`auto-reload: … not loaded, running version kept: …`) ; ce commit
n'est pas réessayé.

Un commit qui passe est construit en copie nommée
`erplibre-home-reload-<secondes>@technolibre.ca`, comme le fait
« Recharger l'extension GNOME (à chaud) », avec ses schémas et ses
traductions compilés dans la copie et le commit d'origine dans son
fichier `reload-head` ; GNOME Shell la charge à la place de celle qui
tourne. La copie la plus récente est aussi celle que démarre la
prochaine connexion. Une copie qui n'atteint pas l'état activé est
retirée et la précédente réactivée. Avec `auto-reload-clean`, activé par
défaut, les copies plus anciennes sont alors retirées ; l'UUID installé
et la copie en cours ne le sont jamais. Désactivé, chaque rechargement
laisse sa copie, que `HotExit` ou `make erplibre_home_reload_clean` dans
ERPLibre retirent.

Un commit qui modifie ce que GNOME Shell ne lit qu'à la connexion dans
`metadata.json` (`uuid`, `shell-version`, `session-modes`,
`settings-schema`) n'est pas rechargé : une notification demande de
fermer la session puis de la rouvrir, une fois par commit, et la copie
que démarre la prochaine connexion reçoit le `metadata.json`, les
schémas et les traductions de ce commit.

## Limitations

- Les sites de streaming DRM (Netflix, Crunchyroll, etc.) ne fonctionnent que via le navigateur.
- Le scan réseau n'exige pas root mais ne trouve pas SSH sur des ports non standards.
- La sync Git résout les conflits en mode dernier-écrit-gagne ; un merge manuel peut être requis.
- En grille, la vue d'ensemble, les vignettes des espaces et le balayage du pavé tactile montrent une seule rangée ; seule l'animation du changement suit la grille.
- Dans toute disposition, de haut en bas comprise, les vignettes des espaces de la vue d'ensemble et la fenêtre du sélecteur qu'affiche Ctrl+Alt+flèches restent une rangée.

## Développement

`./dev_nested.sh` lance un GNOME Shell imbriqué avec l'extension, dans un
bac à sable sous `$XDG_RUNTIME_DIR/erplibre-home-nested/` : fermer sa
fenêtre efface tout, la session parente n'est pas touchée. Une extension
en marche se recharge elle-même depuis une copie sous un nouvel UUID :

<!-- [end] -->
<!-- [common] -->
```bash
gdbus call --session --dest org.gnome.Shell \
  --object-path /org/gnome/Shell/Extensions/ERPLibreHome \
  --method org.gnome.Shell.Extensions.ERPLibreHome.HotReload
```

<!-- [end] -->
<!-- [en] -->
`DEBUG.md` maps symptoms to logs and probes; `ARCHITECTURE.md` describes
how the indicators, the D-Bus interface and the state files fit together.

`README.md`, `README.fr.md` and `hooks/README*.md` are generated from
the `README.base.md` next to them by mmg: edit the `.base.md`, then run
`pip install mmg` once and `mmg --yes README.base.md hooks/README.base.md`.

## Tests

The unit tests need Node.js 22 or later and Python 3, nothing else; they
run in a clone on its own as well as inside ERPLibre:

<!-- [fr] -->
`DEBUG.md` relie les symptômes aux journaux et aux sondes ;
`ARCHITECTURE.md` décrit comment s'assemblent les indicateurs,
l'interface D-Bus et les fichiers d'état.

`README.md`, `README.fr.md` et `hooks/README*.md` sont générés par mmg à
partir du `README.base.md` voisin : modifier le `.base.md`, puis lancer
`pip install mmg` une fois et
`mmg --yes README.base.md hooks/README.base.md`.

## Tests

Les tests unitaires demandent Node.js 22 ou plus récent et Python 3, rien
d'autre ; ils tournent dans un clone seul comme dans ERPLibre :

<!-- [end] -->
<!-- [common] -->
```bash
npm test                                   # both suites below
node --test test/unit/*.test.js            # the GJS code, gi:// faked
python3 -m unittest discover -s test/python  # tools/, hooks/, names
glib-compile-schemas --strict --dry-run schemas/
```

<!-- [end] -->
<!-- [en] -->
`test/e2e_nested.sh` starts a headless GNOME Shell on a private bus and
checks that the extension becomes active, answers on D-Bus and mounts
every indicator. `test/manual.md` is the manual checklist.

<!-- [fr] -->
`test/e2e_nested.sh` lance un GNOME Shell sans écran sur un bus privé et
vérifie que l'extension devient active, répond sur D-Bus et monte chaque
indicateur. `test/manual.md` est la liste de vérification manuelle.

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
### Verdicts dans le registre des requis

`npm test` peut envoyer le verdict de chaque test au registre des requis
d'une instance Odoo qui porte le module `erplibre_devops_requirement`. Un
requis prouvé par un test de ce dépôt liste une ligne *Test Node* avec la
référence
`erplibre-home-gnome-extension:test/unit/<fichier>::<nom du test>`, ou une
ligne *Test unitaire de dépôt* avec la référence
`erplibre-home-gnome-extension:test/python/<fichier>::<Classe>::<méthode>`.
Après les suites, `test/run_suites.py` écrit le verdict de chaque
référence déclarée qui a tourné, avec un appel par référence ; un test
qu'aucun requis ne cite ne coûte aucun appel. Un test déclaré absent d'un
fichier qui a tourné jusqu'au bout est noté en erreur : il a été renommé
ou supprimé, et sa référence est à mettre à jour.

Quatre variables d'environnement l'activent, les quatre ou aucune.
L'identifiant est un utilisateur du groupe *Lanceur de tests de requis*,
et la clé est la clé d'API de cet utilisateur. `read -rs` lit la clé sans
l'afficher et la garde hors de l'historique du shell :

<!-- [end] -->
<!-- [common] -->
```bash
export ERPLIBRE_REQUIREMENT_URL=https://odoo.example.com
export ERPLIBRE_REQUIREMENT_DB=registry
export ERPLIBRE_REQUIREMENT_LOGIN=test_runner
read -rs ERPLIBRE_REQUIREMENT_KEY && export ERPLIBRE_REQUIREMENT_KEY
npm test
```

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
L'URL doit être en HTTPS. HTTP sans chiffrement n'est accepté que vers
une adresse de bouclage, comme un tunnel SSH vers l'instance, parce que
la clé part avec chaque appel. Les suites elles-mêmes ne reçoivent pas
ces variables. Chaque journal envoyé a la clé masquée, les chemins
relatifs au dépôt et le répertoire personnel affiché `~`.

Sans ces variables, `npm test` lance les deux commandes ci-dessus telles
quelles, n'ouvre aucune connexion et n'affiche rien de plus. Avec elles,
la sortie est la même, plus une ligne. Un envoi qui échoue affiche une
ligne d'avertissement et s'arrête. Le code de sortie est toujours celui
des suites, et la clé n'est jamais affichée.

<!-- [end] -->
<!-- [en] -->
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

<!-- [fr] -->
## Internationalisation

L'extension est livrée en anglais (source) et en français. GNOME
shell choisit automatiquement la bonne langue selon `LANG`
(ex. `LANG=fr_CA.UTF-8`).

- `po/erplibre-home.pot` — gabarit d'extraction ; à régénérer
  après l'ajout de chaînes `_()`.
- `po/en.po`, `po/fr.po` — catalogues par langue.
- `locale/<lang>/LC_MESSAGES/erplibre-home.mo` — catalogues
  binaires lus à l'exécution ; ignorés par git, compilés à
  l'installation.

Pour ajouter une langue, copier `po/en.po` vers `po/<lang>.po` (ex.
`po/de.po`), traduire chaque `msgstr "…"`, la compiler avec la boucle
`msgfmt` de [Installer](#installer) (ou `po/compile_locales.py`, qui
demande `python3-polib`) et recharger l'extension. GNOME choisit `<lang>`
quand la locale système correspond.

<!-- [end] -->
<!-- [en] -->
## License

AGPL-3.0-or-later, see `LICENSE`. © TechnoLibre.
<!-- [fr] -->
## Licence

AGPL-3.0 ou ultérieure, voir `LICENSE`. © TechnoLibre.
<!-- [end] -->
