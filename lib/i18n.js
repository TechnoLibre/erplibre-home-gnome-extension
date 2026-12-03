let _gettext = (s) => s;
let _ngettext = null;

export function setGettext(fn) {
    _gettext = typeof fn === 'function' ? fn : (s) => s;
}

/**
 * Installs the plural resolver ngettext() calls, (singular, plural, n)
 * -> text: the extension's own ngettext, which applies the Plural-Forms
 * of the loaded catalogue. A non-function restores the fallback.
 */
export function setNgettext(fn) {
    _ngettext = typeof fn === 'function' ? fn : null;
}

export function _(s) { return _gettext(s); }

/**
 * `singular` or `plural` translated for the count `n`. Without an
 * installed resolver (node, or no catalogue) it follows the rule both
 * catalogues carry (Plural-Forms: plural=(n > 1)): `singular` for 0 and
 * 1, `plural` above. The catalogue decides in the Shell, except when the
 * resolver answers `singular` or `plural` unchanged: that is gettext's
 * answer for a locale without a catalogue, chosen by its own rule
 * (n != 1, the plural for 0), so the same n > 1 rule picks instead. A
 * catalogue whose plural rule differs from n > 1 must therefore
 * translate both forms.
 */
export function ngettext(singular, plural, n) {
    const fallback = n > 1 ? plural : singular;
    if (!_ngettext) return fallback;
    const got = _ngettext(singular, plural, n);
    return got === singular || got === plural ? fallback : got;
}

export function _identity(s) { return s; }
