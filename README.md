# WordBot Diamond v8.6 beta

NYT Wordle browser-console helper. The primary build is [wordbot-v6.js](./wordbot-v6.js) (the filename is retained for compatibility).

## Run
1. Open NYT Wordle.
2. Open DevTools → Console.
3. Paste the complete contents of wordbot-v6.js.
4. Wait for the public word lists to load.

## v8.6 beta upgrades
- Decision transparency: top 10 ranked guesses with entropy, expected remaining candidates, worst-case partition size, score, and lookahead estimates when available.
- Decision history: inspect WordBot.decisionHistory to see the selected guess, candidate count, strategy, search depth, and ranked alternatives.
- Time-budgeted multi-ply search: iterative deepening continues to the deepest completed ply within a 5-second per-worker budget (default maximum depth is capped internally for safety).
- Average-case and worst-case strategy modes, plus configurable blended weighting.
- Memoized recursive search over feedback partitions.
- Two Web Workers by default (configurable up to four) shard root guesses; typed-array feedback matrix storage and a time budget keep search bounded.
- Adaptive search guard: recursive lookahead is only attempted below exactCandidateLimit; otherwise the solver uses the fast one-ply score.
- 49-second speed test: automatically runs once on first load per browser profile, measuring full simulated games per second with the one-ply pipeline.
- Persistent benchmark history: saves the latest result and up to 20 recent results in that browser's localStorage. Results are local to each browser/device and are not uploaded or shared between users.
- Full answer-set accuracy panel: the “Test all downloaded answers” button evaluates both the previous baseline and v8.6 beta strategy against every answer in the downloaded archive. The panel displays v8.6 beta solve percentage, wins, average guesses, and the percentage/count solved in each guess; the completed comparison is saved locally and restored on reload.
- Comparative benchmark: runs the v6.5 one-ply baseline and v8.6 beta configured search against the loaded answer archive, reporting average, win rate, distribution, worst solved turn, losses, and elapsed time.
- Duplicate-aware Wordle feedback, candidate filtering, hard-mode checks, dynamic endgame candidate threshold, and verified key-by-key typing are preserved.
- The opening remains configurable through CFG.opening (default: SALET).
- The active answer pool loads from `wordle-answer-book.json` (1,969 current/past entries including the live prior/today words), not the much larger accepted-guess dictionary.
- Historical answers live separately in `wordle-historical-answers.json`: 2,002 dated puzzles and 1,969 unique answers through 2026-12-11.
- EFF is a tie-break signal for words that have actually appeared as Wordle answers. It is subordinate to W/H/E and does not add historical answers to the active candidate pool.
- `WordBot.answerBook` exposes both active and historical counts/coverage.

## Console API
- WordBot.suggest()
- WordBot.step()
- WordBot.autoSolve()
- WordBot.benchmark() — compares previous baseline with v8.6 beta across the loaded answer archive
- WordBot.fullAccuracy — most recently saved full accuracy comparison
- WordBot.benchmark({ limit: 100 }) — run the comparison on the first 100 answers
- WordBot.benchmark() — compares previous baseline with v8.6 beta
- WordBot.benchmarkSpeed({ durationMs: 49000 }) — measures complete-game throughput
- WordBot.lastBenchmark — latest locally saved speed result
- WordBot.benchmarkHistory — up to 20 locally saved speed results
- WordBot.benchmark({ limit: 100 })
- WordBot.selfTest()
- WordBot.decisionHistory
- WordBot.rankings
- WordBot.config
- WordBot.answerBook
- WordBot.destroy()

## Configuration
Edit the CFG object near the top of the script:
- searchDepth: Infinity for deadline-driven iterative deepening, or a finite maximum depth
- searchTimeMs: per-worker search budget (default 5000 ms)
- searchRootTopK: number of high-ranking root guesses receiving lookahead
- exactCandidateLimit: maximum candidate count for recursive lookahead
- workerCount: 1–4
- strategy: "average", "worst", or "balanced"
- averageWeight and worstWeighting: blended strategy weights

## Verification status and limitations
- The v8.6 beta JavaScript source passed a syntax parse check after the GitHub update.
- Regression tests are included in WordBot.selfTest(), but have not been run in a live NYT session as part of this release.
- The full answer-set benchmark must be started from the panel; it is not run automatically because configured lookahead can take a long time. The benchmark marks the dataset as a 2,315-answer set only when the loaded archive contains exactly 2,315 entries; otherwise it warns that the result is not a verified official-list benchmark.
- The lookahead is a bounded finite-depth search over candidate-answer guesses in deeper plies. It is not a proof of globally optimal Wordle play, and it does not search every legal information-gathering word at every recursive node.
- The default opening is SALET; there is not yet a large, empirically optimized opening-book database.
- Branch-and-bound pruning and a proof-grade exact endgame solver are not implemented yet.
- Worker search is time-limited. If the budget expires, completed shallower search results are retained; otherwise the one-ply heuristic remains available.
- The live answer feed is community-maintained, not an official NYT guarantee. NYT may ignore synthetic keyboard clicks; the script verifies every typed character and stops before Enter if the row is incomplete.

## Speed benchmark persistence
The first load in each browser profile automatically runs a 49-second throughput test. Results are saved in localStorage on that browser/device. The public GitHub script contains the feature so everyone gets it, but one user's measured results are not shared with other users. Run `WordBot.benchmarkSpeed({ durationMs: 49000 })` to repeat it.
