/**
 * Horizontal spacing of the extension's own top-bar buttons.
 *
 * PanelMenu.Button derives from ButtonBox (ui/panelMenu.js), which adds
 * the theme lengths `-natural-hpadding` and `-minimum-hpadding` on each
 * side of its child, read again at every `style-changed`. The stock
 * theme sets 12px and 6px on `#panel .panel-button`. An inline style
 * set on the button takes precedence over the stylesheet in St's theme
 * lookup and emits `style-changed`, so writing it on a mounted button
 * resizes that button alone, live, and leaves every other button of the
 * panel to the theme.
 *
 * Pure helpers and one setter taking the live button: the file stays
 * Node-importable.
 */

export const PANEL_SPACING_KEY = 'panel-icon-spacing';
export const PANEL_SPACING_DEFAULT = 4;
export const PANEL_SPACING_MIN = 0;
export const PANEL_SPACING_MAX = 12;

/**
 * `value` as a whole number of pixels within [PANEL_SPACING_MIN,
 * PANEL_SPACING_MAX]. A value that is not a finite number gives
 * PANEL_SPACING_DEFAULT; a fractional one is rounded.
 */
export function clampPanelSpacing(value) {
    const n = Number(value);
    if (value === null || value === '' || !Number.isFinite(n))
        return PANEL_SPACING_DEFAULT;
    return Math.min(PANEL_SPACING_MAX,
        Math.max(PANEL_SPACING_MIN, Math.round(n)));
}

/**
 * The inline style that gives a panel button `px` pixels of padding on
 * each side, the same at natural and at minimum width so the button does
 * not widen back when the panel has room.
 */
export function panelButtonStyle(px) {
    const n = clampPanelSpacing(px);
    return `-natural-hpadding: ${n}px; -minimum-hpadding: ${n}px;`;
}

/**
 * Write the spacing from `settings` on `button`. Returns the style
 * written, or '' when the button has no `set_style` (already destroyed,
 * or not an St widget) and is left as it is.
 */
export function applyPanelSpacing(button, settings) {
    if (typeof button?.set_style !== 'function') return '';
    let px = PANEL_SPACING_DEFAULT;
    try { px = settings.get_int(PANEL_SPACING_KEY); } catch (_e) {}
    const style = panelButtonStyle(px);
    try { button.set_style(style); } catch (_e) { return ''; }
    return style;
}
