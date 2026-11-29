// A stylesheet that fails to load is not yet a fault the student sees.
//
// styles.js asks for it once more, and when the tab turns out to run the
// previous deploy (whose hashed file the server no longer has) it reloads the
// page onto the new build. The browser's own error event fires before either
// has happened. Reporting it there and then meant that every tab opened
// before a deploy raised "load failed: link ..." even though the page fixed
// itself a second later: the ops watcher's issue for it could never close,
// because old tabs kept the count going whatever was fixed.
//
// So the report is held for a few seconds:
//   - the page recovers (the file loads on a retry, or the page is reloading
//     for the new build): nothing is reported as an error; the recovery is
//     noted as its own kind, which the watcher is not sent;
//   - nothing recovers it: the error is reported exactly as before, also
//     when the visitor leaves while it is still held.
//
// "It loaded" is the browser's load event for a stylesheet with the same
// address, never the link's `sheet` property: Chrome gives a link that
// failed an empty sheet all the same (seen in a real browser, 29 Nov 2026).
//
// Pure: the timers and both reports are passed in, so the rules are tested in
// Node (scripts/test-load-watch.mjs).

export const HOLD_MS = 8000;

//   report(msg)               the failure, as before
//   recoveredNote(key, how)   how = "retry" | "reload"
export function createLoadWatch({ report, recoveredNote = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, holdMs = HOLD_MS }) {
  const pending = new Map();      // key -> { msg, timer }

  function settle(key, how) {
    const p = pending.get(key);
    if (!p) return false;
    clearTimer(p.timer);
    pending.delete(key);
    if (how) recoveredNote(key, how); else report(p.msg);
    return true;
  }

  return {
    // The browser said a stylesheet failed. The retry's own failure arrives
    // here too, under the same key: one held report, not two.
    failed(key, msg) {
      if (pending.has(key)) return false;
      pending.set(key, { msg, timer: setTimer(() => settle(key, null), holdMs) });
      return true;
    },
    // The browser said a stylesheet with this address loaded: the retry worked.
    loaded(key) {
      return settle(key, "retry");
    },
    // The page is about to fix itself (a reload onto the new build): every
    // held failure was the old build's.
    recovering(how = "reload") {
      for (const key of [...pending.keys()]) settle(key, how);
    },
    // The visitor is leaving: what is still held was not recovered.
    flush() {
      for (const key of [...pending.keys()]) settle(key, null);
    },
    get held() { return pending.size; },
  };
}
