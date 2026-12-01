/**
 * Top-bar icon with overlaid count badges. Pure formatting helpers are
 * unit-tested under Node. The widget builder is synchronous and takes
 * already-loaded gi modules so the file itself stays Node-importable.
 */

import {verticalBoxProps, setBoxVertical} from './shell-compat.js';

export const BADGE_DEFAULT = 'default';
export const BADGE_OK = 'ok';
export const BADGE_INFO = 'info';
export const BADGE_WARN = 'warn';
export const BADGE_ALERT = 'alert';

// Cap on vertical badge stack so the top-bar height stays bounded even
// when an indicator wants to surface more counts than fit beside its
// icon. Two slots is what the panel button's height holds (STYLE_STACKED).
export const BADGE_VERTICAL_MAX = 2;

export const ORIENT_VERTICAL = 'vertical';
export const ORIENT_HORIZONTAL = 'horizontal';

export function normaliseOrientation(value) {
    return value === ORIENT_HORIZONTAL ? ORIENT_HORIZONTAL : ORIENT_VERTICAL;
}

// A chip on its own, or side by side with another, uses this size.
// 3px of side padding keeps a two-digit count off the rounded edges.
const STYLE_BASE =
    'border-radius: 6px;' +
    'padding: 0 3px;' +
    'min-width: 12px;' +
    'font-size: 11px;' +
    'font-weight: bold;' +
    'color: white;' +
    'text-align: center;';

// Two chips stacked must fit the panel button's content height: the
// stock theme's 2.2em panel minus the button's 3px top and bottom
// borders leaves about 26px with an 11pt interface font. An 11px bold
// line is 14 to 16px tall depending on the font, so two of them overflow
// it; an 8px one is 11 to 12px, and two plus BADGE_STACK_SPACING come to
// 25px at most.
const STYLE_STACKED =
    'border-radius: 6px;' +
    'padding: 0 2px;' +
    'min-width: 10px;' +
    'font-size: 8px;' +
    'font-weight: bold;' +
    'color: white;' +
    'text-align: center;';

// Gap between two chips of the stack, either orientation.
export const BADGE_STACK_SPACING = 'spacing: 1px; padding: 0;';

// Gap between the icon and the badge stack, counted only while a badge
// shows: the stack is hidden when empty, and a hidden child takes no
// spacing in a box layout.
export const ICON_BADGE_SPACING = 'spacing: 2px;';

// One RGB triplet per kind: the count chip paints it solid, the group
// pill around the icon and its counts paints it at BADGE_GROUP_ALPHA.
export const KIND_RGB = {
    [BADGE_DEFAULT]: [0x34, 0x77, 0xb8],
    [BADGE_OK]:      [0x2e, 0x7d, 0x32],
    [BADGE_INFO]:    [0x00, 0x83, 0x8f],
    [BADGE_WARN]:    [0xd4, 0xa0, 0x17],
    [BADGE_ALERT]:   [0xc6, 0x28, 0x28],
};

// Low enough that the symbolic icon, drawn in the panel's foreground
// colour, keeps its contrast on the light panel and on the dark one;
// high enough that the hue still reads over the button's neutral
// hover and pressed shading (an inset shadow of the foreground colour
// at 0.17 to 0.32 alpha), so the pill does not pass for a highlight.
export const BADGE_GROUP_ALPHA = 0.3;

function _hex(rgb) {
    return '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('');
}

function _rgbFor(kind) {
    return KIND_RGB[kind] || KIND_RGB[BADGE_DEFAULT];
}

/**
 * Inline style of the row holding the icon and its count chips.
 * `active` false (no visible count) gives only the icon-to-stack
 * spacing: the row then draws nothing and the icon looks like a plain
 * one. `active` true wraps icon and counts in one rounded pill tinted
 * with `kind`'s colour at BADGE_GROUP_ALPHA, so a count reads as part of
 * the icon on its left and not of the neighbouring button. A 999px
 * radius is clamped by St to half the pill's height, which rounds both
 * ends fully whatever the stack's height; the side padding is the only
 * width the pill adds. `stacked` (two chips one above the other) drops
 * the 1px top and bottom padding, which the stack's height has no room
 * for.
 */
export function badgeGroupStyle(kind, active, stacked = false) {
    if (!active) return ICON_BADGE_SPACING;
    const [r, g, b] = _rgbFor(kind);
    return `${ICON_BADGE_SPACING}` +
        'border-radius: 999px;' +
        (stacked ? 'padding: 0 3px 0 4px;' : 'padding: 1px 3px 1px 4px;') +
        `background-color: rgba(${r}, ${g}, ${b}, ${BADGE_GROUP_ALPHA});`;
}

/**
 * Stable display string for a count: '' when n===0, '99+' when over the cap.
 */
export function formatBadgeCount(n, cap = 99) {
    const x = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    if (x === 0) return '';
    if (x > cap) return `${cap}+`;
    return String(x);
}

/**
 * Resolve the highest-severity kind from the list of badges
 * (alert > warn > ok > default).
 */
export function pickHighestKind(badges) {
    let best = BADGE_DEFAULT;
    for (const b of badges || []) {
        if (b?.kind === BADGE_ALERT) return BADGE_ALERT;
        if (b?.kind === BADGE_WARN) best = BADGE_WARN;
        else if (b?.kind === BADGE_OK && best === BADGE_DEFAULT)
            best = BADGE_OK;
    }
    return best;
}

/**
 * Inline style of a count chip of `kind`: solid colour, white bold
 * text. `stacked` gives the smaller size of two chips one above the
 * other (STYLE_STACKED).
 */
export function badgeStyleFor(kind, stacked = false) {
    return `${stacked ? STYLE_STACKED : STYLE_BASE}` +
        `background-color: ${_hex(_rgbFor(kind))};`;
}

// The theme gives `#panel .panel-button .system-status-icon` side
// padding and margin on top of the button's own hpadding. The icon keeps
// the class for its icon-size and drops that box: the button's
// panel-icon-spacing (lib/panel-style.js) is then the only side gap.
export const ICON_STYLE = 'padding: 0; margin: 0;';


function _buildIcon(St, Gio, iconName) {
    if (typeof iconName === 'string' && iconName.startsWith('/')) {
        return new St.Icon({
            gicon: Gio.icon_new_for_string(iconName),
            style_class: 'system-status-icon',
            style: ICON_STYLE,
        });
    }
    return new St.Icon({
        icon_name: iconName,
        style_class: 'system-status-icon',
        style: ICON_STYLE,
    });
}

/**
 * Build a row holding the icon and, right of it, a stack of count
 * chips centred on the icon's height: stacked for ORIENT_VERTICAL, side
 * by side for ORIENT_HORIZONTAL. While at least one chip shows, the row
 * is drawn as one pill tinted with the most severe chip's kind
 * (badgeGroupStyle); with none it draws nothing. Two stacked chips take
 * the smaller stacked size, so that the pill fits the panel button's
 * height. Returns {actor,
 * setBadges, setIcon, setOrientation}.
 *
 * Each badge: {count: number, kind?: 'default'|'warn'|'alert',
 *              text?: string}. `text` overrides the formatted count.
 *
 * GJS-only — pass already-loaded gi module defaults via `gi`.
 */
export function makeBadgedIcon({St, Gio, Clutter, iconName,
    orientation = ORIENT_VERTICAL}) {
    // Horizontal row: icon on the left, badge stack (vertical or
    // horizontal) on the right. Keeps the icon graphic untouched. The row
    // has no style class: `system-status-icon` here would add the theme's
    // icon padding and margin a second time around the icon's own.
    // Centred vertically so the pill keeps its natural height instead
    // of stretching to the button's, which would square it against the
    // button's rounded hover shading. Clutter clamps a centred child to
    // the height it is given: the pill keeps its own height only while
    // that natural height fits the button, which the stacked chip size
    // ensures.
    const root = new St.BoxLayout({
        x_expand: false,
        y_expand: false,
        y_align: Clutter.ActorAlign.CENTER,
        style: badgeGroupStyle(BADGE_DEFAULT, false),
    });

    let icon = _buildIcon(St, Gio, iconName);
    root.add_child(icon);

    let currentOrientation = normaliseOrientation(orientation);
    const badgeBox = new St.BoxLayout({
        ...(currentOrientation === ORIENT_VERTICAL
            ? verticalBoxProps(St, Clutter) : {}),
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
        x_expand: false,
        y_expand: false,
        style: BADGE_STACK_SPACING,
        visible: false,
    });
    root.add_child(badgeBox);

    let lastBadges = [];

    function setIcon(name) {
        if (!name) return;
        const next = _buildIcon(St, Gio, name);
        root.replace_child(icon, next);
        icon = next;
    }

    function _render() {
        badgeBox.destroy_all_children();
        const visible = [];
        for (const b of lastBadges) {
            if (!b) continue;
            const text = b.text ?? formatBadgeCount(b.count);
            if (text === '') continue;
            visible.push({
                text,
                kind: b.kind || BADGE_DEFAULT,
                onClick: typeof b.onClick === 'function' ? b.onClick : null,
            });
            if (visible.length >= BADGE_VERTICAL_MAX) break;
        }
        const stacked = currentOrientation === ORIENT_VERTICAL
            && visible.length > 1;
        for (const v of visible) {
            const label = new St.Label({
                text: v.text,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style: badgeStyleFor(v.kind, stacked),
            });
            if (v.onClick) {
                // Reactive label catches the press first (Clutter delivers
                // events leaf → root) so the indicator can refresh its
                // dropdown filter before the parent button toggles the
                // menu open. Propagate the event so the menu still opens.
                label.reactive = true;
                label.track_hover = true;
                label.connect('button-press-event', () => {
                    try { v.onClick(); } catch (_e) {}
                    return Clutter.EVENT_PROPAGATE;
                });
            }
            badgeBox.add_child(label);
        }
        badgeBox.visible = visible.length > 0;
        root.set_style(badgeGroupStyle(pickHighestKind(visible),
            badgeBox.visible, stacked));
    }

    function setBadges(badges) {
        lastBadges = Array.isArray(badges) ? badges.slice() : [];
        _render();
    }

    function setOrientation(value) {
        const next = normaliseOrientation(value);
        if (next === currentOrientation) return;
        currentOrientation = next;
        setBoxVertical(St, Clutter, badgeBox, next === ORIENT_VERTICAL);
        _render();
    }

    return {actor: root, setBadges, setIcon, setOrientation};
}

/**
 * Wire a Gio.Settings 'badge-orientation' key to the badged icon.
 * Applies the current value immediately and returns the signal id so
 * the caller can disconnect on destroy.
 */
export function bindBadgeOrientation(badged, settings) {
    if (!badged?.setOrientation || !settings) return 0;
    const apply = () =>
        badged.setOrientation(settings.get_string('badge-orientation'));
    apply();
    return settings.connect('changed::badge-orientation', apply);
}

/**
 * Format the per-indicator hover tooltip from a list of badges, where
 * each entry carries a numeric count and an optional human label.
 * Pure helper, unit-tested.
 *
 * Example: formatBadgeTooltip([
 *     {count: 3, label: 'paths'},
 *     {count: 2, label: 'active'},
 *     {count: 1, label: 'awaiting'},
 * ]) => '3 paths · 2 active · 1 awaiting'.
 */
export function formatBadgeTooltip(parts) {
    const out = [];
    for (const p of parts || []) {
        if (!p) continue;
        const n = Number.isFinite(p.count) ? Math.max(0, Math.floor(p.count))
            : 0;
        if (n === 0 && !p.alwaysShow) continue;
        const label = (p.label || '').trim();
        out.push(label ? `${n} ${label}` : `${n}`);
    }
    return out.join(' · ');
}

/**
 * Attach a hover tooltip to a top-bar actor. Returns {detach, refresh}.
 *
 * Pure data-flow: reads tooltip text from `getText()` on each hover so
 * the caller can keep mutating its model without manually pushing
 * updates here. Floats a small St.Label in the supplied uiGroup
 * (typically Main.layoutManager.uiGroup) under the target actor.
 *
 * GJS-only — pass already-loaded St, Clutter and the uiGroup actor.
 */
export function attachHoverTooltip({St, Clutter, uiGroup, target, getText}) {
    if (!St || !Clutter || !uiGroup || !target) return {detach() {}};
    let tip = null;

    const _hide = () => {
        if (tip) {
            try { tip.destroy(); } catch (_e) {}
            tip = null;
        }
    };

    const _spawn = () => {
        _hide();
        const text = (typeof getText === 'function' ? getText() : '') || '';
        if (!text) return;
        tip = new St.Label({
            text,
            style:
                'background-color: rgba(0, 0, 0, 0.85);' +
                ' color: white; padding: 4px 8px;' +
                ' border-radius: 6px; font-size: 11px;',
        });
        uiGroup.add_child(tip);
        const [x, y] = target.get_transformed_position();
        const w = target.get_width();
        const h = target.get_height();
        const tw = tip.get_width() || 100;
        let nx = Math.round(x + w / 2 - tw / 2);
        if (nx < 4) nx = 4;
        tip.set_position(nx, Math.round(y + h + 4));
    };

    const eEnter = target.connect('enter-event', () => {
        _spawn();
        return Clutter.EVENT_PROPAGATE;
    });
    const eLeave = target.connect('leave-event', () => {
        _hide();
        return Clutter.EVENT_PROPAGATE;
    });
    const eDestroy = target.connect('destroy', _hide);

    return {
        detach() {
            try { target.disconnect(eEnter); } catch (_e) {}
            try { target.disconnect(eLeave); } catch (_e) {}
            try { target.disconnect(eDestroy); } catch (_e) {}
            _hide();
        },
        refresh() { if (tip) _spawn(); },
    };
}
