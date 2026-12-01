# js/coach

This folder holds three features. Read the matching doc (paths from the repo root) before changing a file:

- Coach agent, prompts, tools, replay (`js/coach/agent.js`, `js/coach/persona.js`, `js/coach/turnSystem.js`, `js/coach/replay.js`): `docs/agents/coach.md`. Run the replay set before and after any change to the prompt, the tools or the facts.
- Report card (`reportCard*.js`): `docs/agents/report-card.md`. Test: `node scripts/test-report-card.mjs`.
- Behaviour detectors (`bias*.js`): `docs/agents/behaviour.md`. Test: `node scripts/test-bias-core.mjs`.
