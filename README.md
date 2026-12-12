# WordBot Diamond v6

NYT Wordle browser-console helper.

## Run
Open NYT Wordle, open DevTools Console, paste `wordbot-diamond-v6.js`.

## Included
- Exact duplicate-aware Wordle feedback scoring.
- Strict answer-candidate filtering. Zero candidates means contradiction; it never falls back to the full guess dictionary.
- Endgame firewall: with six or fewer candidates, only surviving answer candidates are considered.
- Web Worker ranking plus requestAnimationFrame-sliced fallback.
- RAF, burst, and timed typing modes.
- Waits for board changes instead of relying only on a fixed delay.
- Benchmark simulations use local per-game candidate/history state.
- Randomness only breaks near-equal ranking ties.

## Limitations
The answer list is a historical public list and may not match NYT's current pool. Synthetic keyboard clicks can be ignored by the site. Ranking is a heuristic (entropy, worst bucket, expected remaining), not a proof of globally optimal Wordle play.
