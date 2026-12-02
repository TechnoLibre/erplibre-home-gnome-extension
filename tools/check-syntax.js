/**
 * Syntax check of ES modules under GJS, the preflight of the automatic
 * hot reload (lib/auto-reload.js):
 *
 *     gjs -m tools/check-syntax.js <file.js>...
 *
 * Each file is imported in turn. SpiderMonkey parses a module and links
 * its imports before running any of it, so a syntax error, or an import
 * of a name the other module does not export, fails the import with a
 * SyntaxError. Any other error is not counted: outside GNOME Shell the
 * `resource:///org/gnome/shell/` modules and the St typelib cannot be
 * found, which stops the import of a file at the link, before its code
 * runs. A file whose imports all resolve outside the Shell runs its top
 * level here, in this process of its own.
 *
 * Prints `<file>:<line>: <message>` on its standard error for each
 * SyntaxError, `<file>` being the module that holds the error: a file
 * that imports a broken module fails on that module's error, which is
 * printed once. Exits 1 when there is one, 0 otherwise.
 */
import Gio from 'gi://Gio';
import System from 'system';

const seen = new Set();
for (const path of ARGV) {
    try {
        await import(Gio.File.new_for_path(path).get_uri());
    } catch (e) {
        if (!(e instanceof SyntaxError)) continue;
        const file = e.fileName?.startsWith('file://')
            ? Gio.File.new_for_uri(e.fileName).get_path() : path;
        const line = `${file}${e.lineNumber ? `:${e.lineNumber}` : ''}: ${e.message}`;
        if (seen.has(line)) continue;
        seen.add(line);
        printerr(line);
    }
}
System.exit(seen.size ? 1 : 0);
