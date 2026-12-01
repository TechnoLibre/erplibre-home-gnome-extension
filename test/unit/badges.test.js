import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatBadgeCount, formatBadgeTooltip, pickHighestKind, badgeStyleFor,
    normaliseOrientation, ORIENT_VERTICAL, ORIENT_HORIZONTAL,
    BADGE_DEFAULT, BADGE_OK, BADGE_INFO, BADGE_WARN, BADGE_ALERT, ICON_STYLE,
    ICON_BADGE_SPACING, KIND_RGB, BADGE_GROUP_ALPHA, badgeGroupStyle,
    BADGE_STACK_SPACING,
    makeBadgedIcon}
    from '../../lib/badges.js';

test('formatBadgeCount: 0 yields empty', () => {
    assert.equal(formatBadgeCount(0), '');
    assert.equal(formatBadgeCount(-3), '');
    assert.equal(formatBadgeCount(NaN), '');
    assert.equal(formatBadgeCount(undefined), '');
});

test('formatBadgeCount: small numbers stringified', () => {
    assert.equal(formatBadgeCount(1), '1');
    assert.equal(formatBadgeCount(7), '7');
    assert.equal(formatBadgeCount(99), '99');
});

test('formatBadgeCount: caps at 99+ by default', () => {
    assert.equal(formatBadgeCount(100), '99+');
    assert.equal(formatBadgeCount(2500), '99+');
});

test('formatBadgeCount: custom cap honoured', () => {
    assert.equal(formatBadgeCount(15, 9), '9+');
    assert.equal(formatBadgeCount(9, 9), '9');
});

test('pickHighestKind: alert beats warn beats default', () => {
    assert.equal(pickHighestKind([]), BADGE_DEFAULT);
    assert.equal(pickHighestKind([{kind: BADGE_DEFAULT}]), BADGE_DEFAULT);
    assert.equal(pickHighestKind(
        [{kind: BADGE_WARN}, {kind: BADGE_DEFAULT}]), BADGE_WARN);
    assert.equal(pickHighestKind(
        [{kind: BADGE_WARN}, {kind: BADGE_ALERT}]), BADGE_ALERT);
});

test('badgeStyleFor returns the same string for unknown kinds', () => {
    assert.equal(badgeStyleFor('nope'), badgeStyleFor(BADGE_DEFAULT));
});

test('formatBadgeTooltip skips zero entries unless flagged', () => {
    assert.equal(
        formatBadgeTooltip([
            {count: 3, label: 'paths'},
            {count: 0, label: 'awaiting'},
            {count: 2, label: 'active'},
        ]),
        '3 paths · 2 active');
    assert.equal(
        formatBadgeTooltip([
            {count: 0, label: 'paths', alwaysShow: true},
        ]),
        '0 paths');
});

test('formatBadgeTooltip falls back to bare count when no label', () => {
    assert.equal(formatBadgeTooltip([{count: 5}]), '5');
    assert.equal(formatBadgeTooltip([]), '');
    assert.equal(formatBadgeTooltip(null), '');
});

test('normaliseOrientation defaults to vertical', () => {
    assert.equal(normaliseOrientation('vertical'), ORIENT_VERTICAL);
    assert.equal(normaliseOrientation('horizontal'), ORIENT_HORIZONTAL);
    assert.equal(normaliseOrientation(''), ORIENT_VERTICAL);
    assert.equal(normaliseOrientation(undefined), ORIENT_VERTICAL);
    assert.equal(normaliseOrientation('bogus'), ORIENT_VERTICAL);
});

// Minimal St/Clutter stand-ins: enough of a widget tree to inspect what
// makeBadgedIcon builds, without a Shell.
function fakeGi() {
    class Actor {
        constructor(props = {}) {
            Object.assign(this, {visible: true}, props);
            this.children = [];
        }
        add_child(c) { this.children.push(c); }
        replace_child(a, b) {
            this.children[this.children.indexOf(a)] = b;
        }
        destroy_all_children() { this.children = []; }
        set_style(s) { this.style = s; }
        connect() { return 1; }
    }
    class BoxLayout extends Actor {}
    BoxLayout.prototype.orientation = 0;
    return {
        St: {BoxLayout, Icon: class extends Actor {},
            Label: class extends Actor {}},
        Gio: {icon_new_for_string: s => ({path: s})},
        Clutter: {ActorAlign: {CENTER: 1}, Orientation: {VERTICAL: 1},
            EVENT_PROPAGATE: false},
    };
}

test('makeBadgedIcon: the row adds no theme padding around the icon',
    () => {
        const {actor} = makeBadgedIcon({...fakeGi(),
            iconName: 'folder-symbolic'});
        // The class would bring the theme's icon padding and margin a
        // second time; only the icon itself carries it, zeroed inline.
        assert.equal(actor.style_class, undefined);
        const [icon] = actor.children;
        assert.equal(icon.style_class, 'system-status-icon');
        assert.equal(icon.style, ICON_STYLE);
        assert.match(ICON_STYLE, /padding: 0;/);
        assert.match(ICON_STYLE, /margin: 0;/);
    });

test('makeBadgedIcon: the badge stack is hidden while no badge shows',
    () => {
        const badged = makeBadgedIcon({...fakeGi(),
            iconName: 'folder-symbolic'});
        const stack = badged.actor.children[1];
        assert.equal(stack.visible, false);
        badged.setBadges([{count: 3}]);
        assert.equal(stack.visible, true);
        assert.equal(stack.children.length, 1);
        badged.setBadges([{count: 0}]);
        assert.equal(stack.visible, false);
    });

test('makeBadgedIcon: a replaced icon keeps the zeroed padding', () => {
    const badged = makeBadgedIcon({...fakeGi(), iconName: 'a-symbolic'});
    badged.setIcon('/usr/share/icons/b.svg');
    assert.equal(badged.actor.children[0].style, ICON_STYLE);
});

test('badgeStyleFor keeps a narrow but readable pill', () => {
    const style = badgeStyleFor(BADGE_DEFAULT);
    assert.match(style, /padding: 0 3px;/);
    assert.match(style, /min-width: 12px;/);
    assert.match(style, /font-size: 11px;/);
});

test('badgeStyleFor keeps the solid colour of each kind', () => {
    assert.match(badgeStyleFor(BADGE_DEFAULT), /background-color: #3477b8;/);
    assert.match(badgeStyleFor(BADGE_OK), /background-color: #2e7d32;/);
    assert.match(badgeStyleFor(BADGE_INFO), /background-color: #00838f;/);
    assert.match(badgeStyleFor(BADGE_WARN), /background-color: #d4a017;/);
    assert.match(badgeStyleFor(BADGE_ALERT), /background-color: #c62828;/);
});

test('badgeGroupStyle draws nothing while no count shows', () => {
    const idle = badgeGroupStyle(BADGE_ALERT, false);
    assert.equal(idle, ICON_BADGE_SPACING);
    assert.doesNotMatch(idle, /background|padding|border/);
});

test('badgeGroupStyle wraps icon and counts in one tinted pill', () => {
    const style = badgeGroupStyle(BADGE_ALERT, true);
    const [r, g, b] = KIND_RGB[BADGE_ALERT];
    assert.ok(style.startsWith(ICON_BADGE_SPACING));
    assert.match(style, /border-radius: 999px;/);
    assert.match(style, /padding: 1px 3px 1px 4px;/);
    assert.ok(style.includes(
        `background-color: rgba(${r}, ${g}, ${b}, ${BADGE_GROUP_ALPHA});`));
    assert.ok(BADGE_GROUP_ALPHA > 0 && BADGE_GROUP_ALPHA < 0.5);
    assert.equal(badgeGroupStyle('nope', true),
        badgeGroupStyle(BADGE_DEFAULT, true));
});

test('makeBadgedIcon: the pill follows the visible counts and kinds',
    () => {
        const badged = makeBadgedIcon({...fakeGi(),
            iconName: 'folder-symbolic'});
        const row = badged.actor;
        assert.equal(row.style, badgeGroupStyle(BADGE_DEFAULT, false));
        badged.setBadges([{count: 2}]);
        assert.equal(row.style, badgeGroupStyle(BADGE_DEFAULT, true));
        badged.setBadges([{count: 4}, {count: 1, kind: BADGE_ALERT}]);
        assert.equal(row.style, badgeGroupStyle(BADGE_ALERT, true, true));
        // A zero count is not drawn, so it does not tint the pill.
        badged.setBadges([{count: 4}, {count: 0, kind: BADGE_ALERT}]);
        assert.equal(row.style, badgeGroupStyle(BADGE_DEFAULT, true));
        badged.setBadges([]);
        assert.equal(row.style, badgeGroupStyle(BADGE_DEFAULT, false));
    });

test('makeBadgedIcon: both orientations keep the counts in the pill', () => {
    for (const orientation of [ORIENT_VERTICAL, ORIENT_HORIZONTAL]) {
        const stacked = orientation === ORIENT_VERTICAL;
        const badged = makeBadgedIcon({...fakeGi(), orientation,
            iconName: 'folder-symbolic'});
        badged.setBadges([{count: 3}, {count: 1, kind: BADGE_WARN}]);
        const [icon, stack] = badged.actor.children;
        assert.equal(icon.style, ICON_STYLE);
        assert.equal(stack.children.length, 2);
        assert.equal(badged.actor.style,
            badgeGroupStyle(BADGE_WARN, true, stacked));
        assert.equal(stack.children[1].style,
            badgeStyleFor(BADGE_WARN, stacked));
    }
});

test('two stacked chips fit the panel button height', () => {
    // Stock theme with an 11pt interface font: a 32px panel minus the
    // button's 3px borders. The line heights bound the bold sans fonts
    // GNOME ships, at the chip's font size (8px: 11 to 12px).
    const contentHeight = 26;
    const stacked = badgeStyleFor(BADGE_DEFAULT, true);
    assert.match(stacked, /font-size: 8px;/);
    assert.match(stacked, /padding: 0 2px;/);
    const spacing = Number(/spacing: (\d+)px/.exec(BADGE_STACK_SPACING)[1]);
    const pill = badgeGroupStyle(BADGE_DEFAULT, true, true);
    assert.match(pill, /padding: 0 3px 0 4px;/);
    assert.ok(12 + spacing + 12 <= contentHeight);
});

test('a single chip keeps the full size in a vertical stack', () => {
    const badged = makeBadgedIcon({...fakeGi(), iconName: 'folder-symbolic'});
    badged.setBadges([{count: 3}]);
    const stack = badged.actor.children[1];
    assert.equal(stack.children[0].style, badgeStyleFor(BADGE_DEFAULT));
    assert.equal(badged.actor.style, badgeGroupStyle(BADGE_DEFAULT, true));
});
