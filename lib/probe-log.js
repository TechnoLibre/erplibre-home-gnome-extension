/**
 * The payloads of the D-Bus methods ShowProbeLog and ShowAlertHistory:
 * validation, caps and the plain text the dialog shows and copies. The
 * module imports nothing, so the unit tests drive it under node.
 *
 * A payload is untrusted JSON text from another process. Every field
 * comes out as plain text: control characters dropped (a detail keeps
 * its line breaks and tabs), each field cut to its cap. The dialog puts
 * that text in labels with markup off, so `<b>` shows as typed.
 */

/** The largest payload, in UTF-8 bytes; a larger one is refused whole. */
export const PAYLOAD_MAX_BYTES = 64 * 1024;
/** The entries kept, the newest ones; the older ones are dropped. */
export const ENTRIES_MAX = 200;
/** A probe id: the catalogue's stable ids, lowercase. */
export const PROBE_ID_RE = /^[a-z][a-z0-9_.-]{0,63}$/;
/** Probe states, `unknown` standing for a missing or other value. */
export const STATES = Object.freeze(['ok', 'degraded', 'broken', 'unknown']);
/** Entry severities, `info` standing for a missing or other value. */
export const SEVERITIES = Object.freeze(['info', 'ok', 'degraded', 'broken']);

const TITLE_MAX = 128;
const MESSAGE_MAX = 512;
const DETAIL_MAX = 8192;

// C0 controls but tab and line feed, DEL and C1 controls.
const CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

function utf8Length(text) {
    let n = 0;
    for (const ch of text) {
        const c = ch.codePointAt(0);
        n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    }
    return n;
}

/** `value` as one line of plain text, at most `max` code points. */
export function plainLine(value, max) {
    if (typeof value !== 'string')
        return '';
    const flat = value.replace(/[\t\r\n]+/g, ' ').replace(CONTROL_RE, '')
        .trim();
    return [...flat].slice(0, max).join('');
}

/** `value` as plain text that keeps its line breaks and tabs. */
export function plainBlock(value, max) {
    if (typeof value !== 'string')
        return '';
    const text = value.replace(/\r\n?/g, '\n').replace(CONTROL_RE, '')
        .replace(/\s+$/, '');
    return [...text].slice(0, max).join('');
}

/**
 * One entry, or null when it has no valid `time` (a finite number of
 * seconds since the epoch) or neither message nor detail.
 */
function parseEntry(raw, withProbe) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return null;
    if (typeof raw.time !== 'number' || !Number.isFinite(raw.time)
        || raw.time < 0)
        return null;
    const entry = {
        time: raw.time,
        severity: SEVERITIES.includes(raw.severity) ? raw.severity : 'info',
        message: plainLine(raw.message, MESSAGE_MAX),
        detail: plainBlock(raw.detail, DETAIL_MAX),
    };
    if (!entry.message && !entry.detail)
        return null;
    if (withProbe) {
        entry.probe_id = typeof raw.probe_id === 'string'
            && PROBE_ID_RE.test(raw.probe_id) ? raw.probe_id : '';
        entry.probe_title = plainLine(raw.probe_title, TITLE_MAX)
            || entry.probe_id;
    }
    return entry;
}

/**
 * Parses a payload. Gives `{ok: true, value}` or `{ok: false, reason}`,
 * reason one of `too_large`, `not_json`, `not_object`, `bad_probe_id`.
 *
 * `probeId` given (ShowProbeLog): value `{probe_id, title, state,
 * summary, entries, dropped}`. `probeId` null (ShowAlertHistory): value
 * `{title, entries, dropped}`, each entry with `probe_id` and
 * `probe_title`. `entries` newest first, at most ENTRIES_MAX; `dropped`
 * counts the entries left out, invalid or beyond the cap.
 */
export function parsePayload(json, probeId = null) {
    const history = probeId === null;
    if (!history && (typeof probeId !== 'string' || !PROBE_ID_RE.test(probeId)))
        return {ok: false, reason: 'bad_probe_id'};
    // Each UTF-16 code unit is at least one UTF-8 byte: a `length` above
    // the cap refuses the string in constant time, and utf8Length walks
    // only strings of at most PAYLOAD_MAX_BYTES code units.
    if (typeof json !== 'string' || json.length > PAYLOAD_MAX_BYTES
        || utf8Length(json) > PAYLOAD_MAX_BYTES)
        return {ok: false, reason: 'too_large'};
    let raw;
    try {
        raw = JSON.parse(json);
    } catch (_e) {
        return {ok: false, reason: 'not_json'};
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return {ok: false, reason: 'not_object'};
    const given = Array.isArray(raw.entries) ? raw.entries : [];
    const valid = given.map(e => parseEntry(e, history)).filter(Boolean);
    // Newest first; a stable sort keeps the given order of equal times.
    valid.sort((a, b) => b.time - a.time);
    const entries = valid.slice(0, ENTRIES_MAX);
    const value = {
        title: plainLine(raw.title, TITLE_MAX) || (history ? '' : probeId),
        entries,
        dropped: given.length - entries.length,
    };
    if (!history) {
        value.probe_id = probeId;
        value.state = STATES.includes(raw.state) ? raw.state : 'unknown';
        value.summary = plainBlock(raw.summary, MESSAGE_MAX);
    }
    return {ok: true, value};
}

function pad(n) {
    return String(n).padStart(2, '0');
}

/** `seconds` since the epoch as local `YYYY-MM-DD HH:MM:SS`. */
export function formatTime(seconds) {
    const d = new Date(seconds * 1000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
        + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * The header line of an entry: time, severity, probe, message. `words`
 * maps a wire value of SEVERITIES to its translated word; a value it
 * lacks shows as itself. The severity shows in capitals.
 */
export function entryHeadline(entry, words = {}) {
    const severity = words[entry.severity] ?? entry.severity;
    const parts = [formatTime(entry.time), severity.toUpperCase()];
    if (entry.probe_title)
        parts.push(`[${entry.probe_title}]`);
    if (entry.message)
        parts.push(entry.message);
    return parts.join('  ');
}

/**
 * The whole log as plain text, as the Copy button puts it on the
 * clipboard: the title, the state, the summary, then each entry's
 * headline and its detail indented by four spaces. `labels` gives the
 * translated words: {state, noEntries, dropped, words}, `state` holding
 * `{state}`, `dropped` holding `{n}`, and `words` mapping a wire value
 * of STATES or SEVERITIES to its translated word. The wire values stay
 * as received in `value`; only the text shows the translated words.
 */
export function payloadText(value, labels = {}) {
    const words = labels.words ?? {};
    const lines = [value.title];
    if (value.state)
        lines.push((labels.state ?? 'State: {state}')
            .replace('{state}', words[value.state] ?? value.state));
    if (value.summary)
        lines.push(value.summary);
    lines.push('');
    if (value.entries.length === 0)
        lines.push(labels.noEntries ?? 'No entries.');
    for (const entry of value.entries) {
        lines.push(entryHeadline(entry, words));
        if (entry.detail)
            lines.push(...entry.detail.split('\n').map(l => `    ${l}`));
    }
    if (value.dropped > 0)
        lines.push('', (labels.dropped ?? '{n} entries not shown.')
            .replace('{n}', String(value.dropped)));
    return `${lines.join('\n')}\n`;
}
