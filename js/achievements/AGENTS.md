# js/achievements

Before changing files here, read `docs/agents/achievements.md` (path from the repo root): the rules, the pin style the owner approved, and the SQL twin of every rule.

- A rule changes in both places: `js/achievements/core.js` and the `_ach_*` SQL functions. `node scripts/test-achievements.mjs` pins the JS side.
- Never add an achievement that counts trades or asks for daily trading.
