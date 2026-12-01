/**
 * Colour chooser of the workspaces indicator, a GTK 4 program of its own:
 * GNOME Shell has no colour chooser widget, and a dialog running in the
 * Shell's process would block its main loop.
 *
 *     gjs -m tools/pick-color.js [<initial #rrggbb> [<title>]]
 *
 * On OK it prints the chosen colour as `#rrggbb` and a newline on its
 * standard output and exits 0; on cancel, or when GTK cannot start, it
 * prints nothing and exits 1. The alpha channel is never offered.
 *
 * Gtk.ColorDialog (GTK 4.10) is used when present, Gtk.ColorChooserDialog
 * otherwise. Every window it opens carries APP_ID as its application id
 * (Wayland) and WM_CLASS (X11): the indicator recognises it by that id to
 * raise and focus it, since a program started by the Shell has no
 * activation token and would otherwise open behind the focused window.
 */
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

/** The id the indicator matches; keep in step with indicators/workspaces.js. */
const APP_ID = 'ca.technolibre.ErplibreHome.PickColor';

/** `rgba` (components from 0 to 1) as `#rrggbb`, the alpha dropped. */
function toHex(rgba) {
    const byte = x => Math.round(Math.min(1, Math.max(0, x)) * 255)
        .toString(16).padStart(2, '0');
    return `#${byte(rgba.red)}${byte(rgba.green)}${byte(rgba.blue)}`;
}

const [initialArg = '', titleArg = ''] = ARGV;
// The program name gives the windows their application id and WM_CLASS
// when they have no Gtk.Application of their own, which is the case of
// the window Gtk.ColorDialog creates.
GLib.set_prgname(APP_ID);

let status = 1;
const app = new Gtk.Application({
    application_id: APP_ID,
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});

app.connect('activate', () => {
    // Held until the user answers: the dialog of Gtk.ColorDialog is not
    // a window of `app`, so without the hold `app` would quit at once.
    app.hold();
    const initial = new Gdk.RGBA();
    if (!initial.parse(initialArg)) initial.parse('#ffffff');
    initial.alpha = 1;
    const done = rgba => {
        if (rgba) {
            print(toHex(rgba));
            status = 0;
        }
        app.release();
    };

    if (Gtk.ColorDialog) {
        const dialog = new Gtk.ColorDialog({
            title: titleArg, modal: false, with_alpha: false,
        });
        dialog.choose_rgba(null, initial, null, (d, res) => {
            let rgba = null;
            try { rgba = d.choose_rgba_finish(res); } catch (_e) {}
            done(rgba);
        });
        return;
    }
    const dialog = new Gtk.ColorChooserDialog({
        title: titleArg, use_alpha: false, application: app,
    });
    dialog.set_rgba(initial);
    dialog.connect('response', (d, response) => {
        const rgba = response === Gtk.ResponseType.OK ? d.get_rgba() : null;
        d.destroy();
        done(rgba);
    });
    dialog.present();
});

try {
    app.run([]);
} catch (_e) {
    status = 1;
}
System.exit(status);
