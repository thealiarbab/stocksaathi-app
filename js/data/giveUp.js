// "Give up after so many milliseconds" for a fetch. AbortSignal.timeout() says
// the same, but Safari before 16 and Chrome before 103 do not have it: there it
// throws before anything is asked. So this works with what every browser has.
export function giveUpAfter(ms) {
  const stop = new AbortController();
  setTimeout(() => stop.abort(new DOMException("No answer in time", "TimeoutError")), ms);
  return stop.signal;
}
