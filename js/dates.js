const yearOf = (ms) => new Date(ms + 19_800_000).getUTCFullYear();

/** For toLocaleDateString(): the year of a day, when it is not this one in India.
 *  "5 Nov" read in January could be any year. */
export function yearIfOld(at, now = Date.now()) {
  const ms = +new Date(at);
  return Number.isFinite(ms) && yearOf(ms) !== yearOf(now) ? { year: "numeric" } : {};
}
