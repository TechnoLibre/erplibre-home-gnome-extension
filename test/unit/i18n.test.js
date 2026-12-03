import {test} from 'node:test';
import assert from 'node:assert/strict';
import {_, _identity, ngettext, setGettext, setNgettext}
    from '../../lib/i18n.js';

test('_identity returns its input verbatim', () => {
    assert.equal(_identity('Hello'), 'Hello');
    assert.equal(_identity(''), '');
});

test('_ in node falls back to identity (no .mo loaded)', () => {
    // Reset to default before checking — other tests may have called
    // setGettext and left a non-identity wrapper installed.
    setGettext(null);
    assert.equal(_('Hello'), 'Hello');
});

test('setGettext installs a custom resolver', () => {
    setGettext((s) => `[fr] ${s}`);
    assert.equal(_('Hello'), '[fr] Hello');
    setGettext(null);
});

test('setGettext with non-function falls back to identity', () => {
    setGettext('not-a-function');
    assert.equal(_('Hello'), 'Hello');
    setGettext(undefined);
    assert.equal(_('World'), 'World');
});

test('setGettext can be replaced multiple times', () => {
    setGettext((s) => s.toUpperCase());
    assert.equal(_('hello'), 'HELLO');
    setGettext((s) => s.toLowerCase());
    assert.equal(_('HELLO'), 'hello');
    setGettext(null);
});

test('ngettext without a resolver: singular for 0 and 1, as both catalogues',
    () => {
        setNgettext(null);
        assert.deepEqual([0, 1, 2].map(n => ngettext('deck', 'decks', n)),
            ['deck', 'deck', 'decks']);
    });

test('setNgettext installs the catalogue\'s plural rule', () => {
    // An invented catalogue whose rule differs from the fallback: its
    // translated forms are taken as it chooses them, the plural for 0.
    setNgettext((s, p, n) => (n !== 1 ? 'blocs' : 'bloc'));
    assert.deepEqual([0, 1, 2].map(n => ngettext('deck', 'decks', n)),
        ['blocs', 'bloc', 'blocs']);
    // No catalogue for the locale: gettext answers the msgids by its own
    // rule, the plural for 0; the n > 1 rule picks instead.
    setNgettext((s, p, n) => (n !== 1 ? p : s));
    assert.deepEqual([0, 1, 2].map(n => ngettext('deck', 'decks', n)),
        ['deck', 'deck', 'decks']);
    setNgettext('not-a-function');
    assert.equal(ngettext('deck', 'decks', 0), 'deck');
    assert.equal(ngettext('deck', 'decks', 2), 'decks');
});
