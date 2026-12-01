/**
 * What the device indicator runs to open or restart the deck program.
 *
 * With the Stream Deck level, the installer writes the systemd --user unit
 * erplibre-home-streamdeck.service, which runs the program chosen in
 * ~/.config/erplibre-home/streamdeck.conf. When that unit file exists the
 * indicator drives the unit, so the service and the indicator never start
 * two programs on one deck; without it (a manual setup) the indicator
 * starts the controller itself under the deck venv.
 *
 * systemctl start (or restart) exits 0 even when no program is left
 * running: ExecCondition skips the start (no deck plugged in,
 * DECK_PROGRAM=none), or, with Type=simple, the start returns once the
 * program is forked and the program exits a moment later (the deck lock
 * held elsewhere, no visual Stream Deck). The indicator therefore reads
 * the unit's state at each time of DECK_READ_AT_MS until it no longer
 * runs, and then says why: who holds the deck lock, no visual deck, or the
 * reason the entry point's --check gives for a skip.
 *
 * The menu's hot reload of the deck code sends SIGHUP to the unit's main
 * process, only when that process catches the signal (deckReloadPlan());
 * otherwise it restarts the unit. systemctl kill exits 0 whatever the
 * program does with the signal, so the indicator then reads the unit's
 * journal at each time of DECK_RELOAD_READ_AT_MS for the program's answer
 * (deckReloadOutcome()): reloaded, refused with the old code kept, or
 * reloaded code that failed to start.
 *
 * Pure: the caller says whether the unit file exists, passes the venv
 * python, the command outputs, the timer and the lock text, so node --test
 * loads this module without any gi:// import.
 */

import {_} from './i18n.js';
import {deckPaths} from './deck-layout.js';

export const DECK_UNIT = 'erplibre-home-streamdeck.service';

// The service's entry point, relative to the checkout root.
export const DECK_ENTRY_REL = 'script/install/erplibre_home_deck.sh';

// ActiveState values in which the deck program runs or is about to.
const RUNNING_STATES = ['active', 'activating', 'reloading'];

// SubState values of a program that exited and waits for its restart.
const RESTART_SUBSTATES = ['auto-restart', 'auto-restart-queued'];

// Exit codes of the deck programs that the unit does not restart
// (deck_lock.py of the deck program: BUSY_EXIT, NO_DECK_EXIT).
const BUSY_EXIT = '2';
const NO_DECK_EXIT = '3';

// systemd's ExecMainCode for a main process that exited (CLD_EXITED), as
// opposed to one killed by a signal, whose ExecMainStatus is the signal.
const CLD_EXITED = '1';

// Milliseconds after a start or a restart at which the unit is read. The
// first read leaves a program that finds the deck busy or no visual deck
// the time to exit, and is soon enough for the notice to follow the click.
// The later ones catch a program slower to exit or to crash; spaced by at
// most RestartSec (3 s), one of them lands in the restart wait of a crash
// loop. The last one bounds the series: a program that still runs then
// counts as started.
export const DECK_READ_AT_MS = [1500, 3000, 5000, 8000];

function trimRoot(root) {
    return root.length > 1 ? root.replace(/\/+$/, '') : root;
}

/**
 * Path of the unit file under `configDir`, the user configuration
 * directory ($XDG_CONFIG_HOME, or ~/.config).
 */
export function deckUnitPath(configDir) {
    return `${configDir}/systemd/user/${DECK_UNIT}`;
}

/**
 * The controller openDeckArgv runs without the unit, when it is no file:
 * its path in the deck directory deckPaths(root, isFile) settles on, which
 * is the deck clone when no directory holds the deck program. null with
 * the unit, which decides on its own, or when the controller passes
 * `isFile`. An `isFile` that throws, or that is missing, counts as absent.
 */
export function missingDeckController({unitExists, root, isFile}) {
    if (unitExists)
        return null;
    const {controller} = deckPaths(root, isFile);
    try {
        if (isFile(controller))
            return null;
    } catch (_e) {}
    return controller;
}

/**
 * argv that opens the deck program: `systemctl --user start` on the unit
 * when `unitExists`, else the controller of `root` under `python`, found
 * by deckPaths(root, isFile) (lib/deck-layout.js). null without the unit
 * when `python` is null (the deck venv is missing) or when
 * missingDeckController() names the controller: a python started on a
 * missing file exits at once, after the spawn has succeeded, so the
 * caller says what is missing instead of starting it.
 */
export function openDeckArgv({unitExists, python, root, isFile}) {
    if (unitExists)
        return ['systemctl', '--user', 'start', DECK_UNIT];
    if (python === null || python === undefined)
        return null;
    if (missingDeckController({unitExists, root, isFile}) !== null)
        return null;
    return [python, deckPaths(root, isFile).controller];
}

/**
 * argv that restarts the deck program through the unit, or null when the
 * unit file does not exist: the caller then stops the controller by its
 * pidfile and opens it again.
 */
export function restartDeckArgv({unitExists}) {
    return unitExists ? ['systemctl', '--user', 'restart', DECK_UNIT] : null;
}

/**
 * argv that sends SIGHUP to the unit's main process, which a deck program
 * with hot reload answers by loading its new code in the same process.
 * `systemctl kill` and not `systemctl reload`: a unit written before
 * ExecReload existed refuses a reload, and the signal reaches the program
 * either way. null without the unit file.
 */
export function reloadDeckArgv({unitExists}) {
    // --kill-who is the spelling every systemd accepts; --kill-whom, the
    // newer one, is unknown to older releases.
    return unitExists
        ? ['systemctl', '--user', 'kill', '--kill-who=main', '-s', 'HUP',
            DECK_UNIT]
        : null;
}

/**
 * argv that prints, as Key=Value lines, what deckReloadPlan() reads: the
 * unit's state and its main process.
 */
export function deckMainArgv() {
    return ['systemctl', '--user', 'show', '-p', 'ActiveState',
        '-p', 'SubState', '-p', 'MainPID', DECK_UNIT];
}

/**
 * Whether the process whose /proc/<pid>/status is `statusText` catches
 * SIGHUP: bit 0 of its SigCgt mask (signal 1). null when the text holds
 * no SigCgt line, as when the file could not be read.
 */
export function catchesSighup(statusText) {
    const m = /^SigCgt:\s*([0-9a-fA-F]+)\s*$/m.exec(String(statusText ?? ''));
    if (!m)
        return null;
    return (parseInt(m[1].slice(-1), 16) & 1) === 1;
}

// The deck_lock program name of the controller, which catches SIGHUP
// without reloading.
const CONTROLLER_PROGRAM = 'controller';

/**
 * What a "reload the deck code" click does, from the unit's properties
 * (parseUnitShow() of deckMainArgv()), the main process's status text and
 * the deck lock's holder (parseLockHolder()):
 * - {kind: 'not-running'}: no main process runs;
 * - {kind: 'signal'}: the main process catches SIGHUP, reloadDeckArgv();
 * - {kind: 'restart'}: anything else, restartDeckArgv().
 * A program without a SIGHUP handler dies of the signal, and the unit's
 * Restart=on-failure does not start it again: systemd counts SIGHUP
 * among the clean exit signals. An unreadable status counts as no
 * handler. The controller catches SIGHUP but has no hot reload, so the
 * lock naming it under the main PID also gives a restart.
 */
export function deckReloadPlan({props, statusText, holder = null}) {
    const pid = String(props?.MainPID ?? '0').trim();
    const restarting = RESTART_SUBSTATES.includes(props?.SubState);
    if (!deckRunning(props?.ActiveState) || restarting ||
        !/^[1-9][0-9]*$/.test(pid))
        return {kind: 'not-running'};
    if (holder && holder.pid === pid && holder.program === CONTROLLER_PROGRAM)
        return {kind: 'restart'};
    return catchesSighup(statusText) === true
        ? {kind: 'signal'} : {kind: 'restart'};
}

// Milliseconds after the SIGHUP at which the unit's journal is read for
// the program's answer. The program checks the new code before it
// re-executes, then journals the start's failure once the new code runs.
export const DECK_RELOAD_READ_AT_MS = [1000, 2500, 5000, 8000];

/**
 * argv that prints, one per line without prefix, what the deck unit
 * journaled since `sinceUs`, a time in microseconds since the epoch
 * (GLib.get_real_time()).
 */
export function deckJournalArgv(sinceUs) {
    const us = Math.max(0, Math.floor(Number(sinceUs) || 0));
    const sec = `${Math.floor(us / 1e6)}.${String(us % 1e6).padStart(6, '0')}`;
    return ['journalctl', '--user', '-u', DECK_UNIT, `--since=@${sec}`,
        '-o', 'cat', '--no-pager', '-q'];
}

// The lines the deck program's hot reload journals (hot_reload.py of the
// deck program), behind its "[erplibre-home] " prefix.
const RELOAD_REFUSED = /SIGHUP: hot reload refused, old code kept: (.*)$/;
const RELOAD_REFUSED_SAME = 'SIGHUP: same files as the refused reload';
const RELOAD_STARTED = 'SIGHUP, reloading';
const RELOAD_START_FAILED = 'start after a hot reload failed';

/**
 * The deck program's answer to a SIGHUP, from `journal`, the output of
 * deckJournalArgv() since the signal:
 * - null: no answer journaled yet;
 * - {kind: 'refused', problem}: the new code failed its check and the
 *   old code still runs; `problem` is null when the files are those of
 *   the reload refused before;
 * - {kind: 'reloaded'}: the program re-executed on the new code;
 * - {kind: 'start-failed'}: the re-executed program failed to start and
 *   waits, deck dark, for a fixed source or another SIGHUP.
 * The last answer journaled wins, a start failure over its reload.
 */
export function deckReloadOutcome(journal) {
    let outcome = null;
    for (const line of String(journal ?? '').split('\n')) {
        const refused = RELOAD_REFUSED.exec(line);
        if (refused)
            outcome = {kind: 'refused', problem: refused[1].trim() || null};
        else if (line.includes(RELOAD_REFUSED_SAME))
            outcome = {kind: 'refused', problem: null};
        else if (line.includes(RELOAD_STARTED))
            outcome = {kind: 'reloaded'};
        else if (line.includes(RELOAD_START_FAILED))
            outcome = {kind: 'start-failed'};
    }
    return outcome;
}

/**
 * The notice of a deck code reload's `outcome` (deckReloadOutcome(), null
 * once the last read found no answer).
 */
export function deckReloadNotice(outcome) {
    switch (outcome?.kind) {
    case 'reloaded':
        return _('Deck code reloaded');
    case 'refused':
        return outcome.problem
            ? `${_('Hot reload refused, old code kept:')} ${outcome.problem}`
            : _('Hot reload refused again, files unchanged since the last refusal: old code kept');
    case 'start-failed':
        return _('The reloaded deck code failed to start: deck dark until the source is fixed, see the unit journal');
    default:
        return _('No answer from the deck program to the hot reload: see the unit journal');
    }
}

/**
 * The deck program entries of the device menu: `program` is 'restart'
 * when a program can be restarted (the unit file exists, or the
 * controller's pidfile does without it) and 'start' otherwise, or when
 * `props` (parseUnitShow() of deckMainArgv(), null before it is read)
 * shows the unit stopped; `hotReload` is true only once `props` shows the
 * unit's program running.
 */
export function deckMenuEntries({unitExists, pidfileExists, props = null}) {
    const running = props !== null && deckRunning(props.ActiveState) &&
        !RESTART_SUBSTATES.includes(props.SubState);
    let program = unitExists || pidfileExists ? 'restart' : 'start';
    if (unitExists && props !== null && !running)
        program = 'start';
    return {program, hotReload: unitExists && running};
}

/**
 * Path of the deck lock under `runtimeDir` ($XDG_RUNTIME_DIR), as
 * deck_lock.lock_path() builds it.
 */
export function deckLockPath(runtimeDir) {
    return `${runtimeDir}/erplibre-home/deck.lock`;
}

/**
 * argv that prints, as Key=Value lines, the unit properties
 * deckStartOutcome() reads after a start or a restart.
 */
export function deckStateArgv() {
    return ['systemctl', '--user', 'show', '-p', 'ActiveState',
        '-p', 'SubState', '-p', 'Result', '-p', 'ExecMainCode',
        '-p', 'ExecMainStatus', DECK_UNIT];
}

/**
 * The Key=Value lines of `stdout` as an object; other lines are skipped.
 */
export function parseUnitShow(stdout) {
    const props = {};
    for (const line of String(stdout ?? '').split('\n')) {
        const eq = line.indexOf('=');
        if (eq > 0)
            props[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
    return props;
}

/**
 * What a start left, from the properties parseUnitShow() reads:
 * {kind: 'running'}; 'busy' and 'no-deck' when the program exited with
 * deck_lock's BUSY_EXIT or NO_DECK_EXIT; 'skipped' when ExecCondition
 * kept the program from starting (Result=exec-condition, or, on a systemd
 * that reports a skip as success, no main process ever ran); otherwise
 * 'failed', with the state, the result and a non-zero exit status as
 * `detail`. A program that exited and waits for Restart=on-failure shows
 * ActiveState=activating with SubState=auto-restart, or, from systemd 254
 * on, auto-restart-queued once RestartSec has elapsed: it does not run, and
 * counts as 'failed' under the name of that sub-state.
 */
export function deckStartOutcome(props) {
    const state = props.ActiveState ?? '';
    const restarting = RESTART_SUBSTATES.includes(props.SubState);
    if (deckRunning(state) && !restarting)
        return {kind: 'running'};
    if (props.ExecMainCode === CLD_EXITED) {
        if (props.ExecMainStatus === BUSY_EXIT)
            return {kind: 'busy'};
        if (props.ExecMainStatus === NO_DECK_EXIT)
            return {kind: 'no-deck'};
    }
    if (props.Result === 'exec-condition' ||
        (state === 'inactive' && props.ExecMainCode === '0'))
        return {kind: 'skipped'};
    if (!state)
        return {kind: 'failed', detail: '?'};
    const reasons = props.Result ? [props.Result] : [];
    if (props.ExecMainCode === CLD_EXITED &&
        (props.ExecMainStatus ?? '0') !== '0')
        reasons.push(`status ${props.ExecMainStatus}`);
    const where = restarting ? props.SubState : state;
    return {kind: 'failed',
        detail: reasons.length ? `${where} (${reasons.join(', ')})` : where};
}

/**
 * Whether the reads after a start stop at `props`: the program does not
 * run (deckStartOutcome() is not 'running') and the unit is not on its way
 * down (deactivating), whose end state carries the reason. A running
 * program never settles the series, since it may still exit.
 */
export function deckStartSettled(props) {
    if (deckStartOutcome(props).kind === 'running')
        return false;
    return (props.ActiveState ?? '') !== 'deactivating';
}

/**
 * Reads the unit at each time of `readAt` (milliseconds after the start)
 * until deckStartSettled(), and resolves to deckStartOutcome() of the last
 * read. `wait(ms)` resolves after `ms`; `readProps()` resolves to the
 * unit's properties as parseUnitShow() returns them. Once a read has shown
 * the program running, a later read with Result=success is a stop from
 * outside (a hand-over to a game, a restart click): the start succeeded,
 * and the series ends on 'running'.
 */
export async function awaitDeckStart({wait, readProps,
    readAt = DECK_READ_AT_MS}) {
    let outcome = {kind: 'failed', detail: '?'};
    let elapsed = 0;
    let ran = false;
    for (const at of readAt) {
        await wait(at - elapsed);
        elapsed = at;
        const props = await readProps();
        outcome = deckStartOutcome(props);
        if (outcome.kind === 'running') {
            ran = true;
            continue;
        }
        if (ran && props.Result === 'success' &&
            !RESTART_SUBSTATES.includes(props.SubState))
            return {kind: 'running'};
        if (deckStartSettled(props))
            break;
    }
    return outcome;
}

/**
 * {pid, program} read from the lock's text, each kept only in the form
 * deck_lock.parse_holder() keeps ("?" otherwise); null for an empty text.
 */
export function parseLockHolder(text) {
    const words = String(text ?? '').split(/\s+/).filter(w => w !== '');
    if (!words.length)
        return null;
    const pid = /^[0-9]{1,10}$/.test(words[0]) ? words[0] : '?';
    const program = /^[A-Za-z0-9_-]{1,32}$/.test(words[1] ?? '')
        ? words[1] : '?';
    return {pid, program};
}

/**
 * The notice for `outcome` (deckStartOutcome), translated, or null when the
 * program runs. `holder` is parseLockHolder() of the lock, for 'busy';
 * `checkStderr` is the entry point's --check output, for 'skipped', whose
 * last line names the condition that failed. A check that prints nothing
 * (its condition holds again by the time it runs, or it cannot run) leaves
 * the notice naming the skip and its possible causes.
 */
export function deckStartNotice(outcome, {holder = null, checkStderr = ''} = {}) {
    let why;
    switch (outcome.kind) {
    case 'running':
        return null;
    case 'busy':
        why = holder
            ? `${_('the deck is held by')} ${holder.program} (PID ${holder.pid})`
            : `${_('the deck is held by')} ${_('another program')}`;
        break;
    case 'no-deck':
        why = _('no visual Stream Deck is plugged in');
        break;
    case 'skipped':
        why = lastLine(checkStderr) ||
            _('its start condition is not met (DECK_PROGRAM=none, no venv or no Stream Deck plugged in)');
        break;
    default:
        why = outcome.detail ?? '?';
    }
    return `${_('The deck program did not start:')} ${why}`;
}

/**
 * Whether `state`, the output of deckStateArgv(), says the deck program
 * runs or is about to.
 */
export function deckRunning(state) {
    return RUNNING_STATES.includes(String(state ?? '').trim());
}

/**
 * argv of the entry point's own condition check in the checkout `root`:
 * it exits 1 with its reason on one stderr line when no program can run.
 */
export function deckCheckArgv(root) {
    return [`${trimRoot(root)}/${DECK_ENTRY_REL}`, '--check'];
}

/**
 * Why a start through the unit left no program running: the last
 * non-empty line of `checkStderr` (the check's reason), else the unit's
 * `state` trimmed, else "?".
 */
export function deckStartFailure(state, checkStderr) {
    return lastLine(checkStderr) || String(state ?? '').trim() || '?';
}

// The last non-empty line of `text`, trimmed; "" when there is none.
function lastLine(text) {
    const lines = String(text ?? '').split('\n')
        .map(l => l.trim()).filter(l => l !== '');
    return lines.length ? lines[lines.length - 1] : '';
}
