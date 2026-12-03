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
 * installed resolver (node, or no catalogue) it follows the English
 * rule: `singular` for 1, `plural` otherwise, 0 included. The catalogue
 * decides in the Shell: French gives the singular for 0 and 1.
 */
export function ngettext(singular, plural, n) {
    if (_ngettext) return _ngettext(singular, plural, n);
    return n === 1 ? singular : plural;
}

export function _identity(s) { return s; }
