import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PANEL_SPACING_KEY, PANEL_SPACING_DEFAULT, PANEL_SPACING_MIN,
    PANEL_SPACING_MAX, clampPanelSpacing, panelButtonStyle,
    applyPanelSpacing} from '../../lib/panel-style.js';
import {schemaDefaults} from './gjs-fake.js';

test('the bounds and default match the gschema key', () => {
    assert.equal(schemaDefaults().get(PANEL_SPACING_KEY).value,
        PANEL_SPACING_DEFAULT);
    assert.equal(PANEL_SPACING_MIN, 0);
    assert.equal(PANEL_SPACING_MAX, 12);
});

test('clampPanelSpacing keeps whole pixels within the range', () => {
    assert.equal(clampPanelSpacing(0), 0);
    assert.equal(clampPanelSpacing(7), 7);
    assert.equal(clampPanelSpacing(12), 12);
    assert.equal(clampPanelSpacing(-3), 0);
    assert.equal(clampPanelSpacing(40), 12);
    assert.equal(clampPanelSpacing(2.6), 3);
    assert.equal(clampPanelSpacing('5'), 5);
});

test('clampPanelSpacing falls back to the default on a non-number', () => {
    for (const bad of [undefined, null, NaN, '', 'wide', Infinity, {}])
        assert.equal(clampPanelSpacing(bad), PANEL_SPACING_DEFAULT, bad);
});

test('panelButtonStyle sets the natural and minimum padding alike', () => {
    assert.equal(panelButtonStyle(4),
        '-natural-hpadding: 4px; -minimum-hpadding: 4px;');
    assert.equal(panelButtonStyle(0),
        '-natural-hpadding: 0px; -minimum-hpadding: 0px;');
    // Clamped before it reaches the CSS parser.
    assert.equal(panelButtonStyle('1px; color: red'),
        panelButtonStyle(PANEL_SPACING_DEFAULT));
    assert.equal(panelButtonStyle(99), panelButtonStyle(12));
});

test('applyPanelSpacing writes the setting on the button', () => {
    let style = null;
    const button = {set_style: s => { style = s; }};
    const settings = {get_int: k => (k === PANEL_SPACING_KEY ? 6 : 0)};
    assert.equal(applyPanelSpacing(button, settings), panelButtonStyle(6));
    assert.equal(style, panelButtonStyle(6));
});

test('applyPanelSpacing uses the default when the key is unreadable', () => {
    let style = null;
    const button = {set_style: s => { style = s; }};
    applyPanelSpacing(button, {get_int() { throw new Error('no key'); }});
    assert.equal(style, panelButtonStyle(PANEL_SPACING_DEFAULT));
});

test('applyPanelSpacing leaves a non-widget or destroyed button alone',
    () => {
        const settings = {get_int: () => 6};
        assert.equal(applyPanelSpacing(null, settings), '');
        assert.equal(applyPanelSpacing({}, settings), '');
        const gone = {set_style() { throw new Error('disposed'); }};
        assert.equal(applyPanelSpacing(gone, settings), '');
    });
