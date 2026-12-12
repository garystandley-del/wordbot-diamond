# WordBot Diamond v6

NYT Wordle browser-console helper. The primary v6 build is [wordbot-v6.js](./wordbot-v6.js).

## Run
1. Open NYT Wordle.
2. Open DevTools → Console.
3. Paste the complete contents of wordbot-v6.js.
4. Wait for the public word lists to load.

## v6 upgrades
- Exact duplicate-aware Wordle feedback scoring.
- Strict answer-candidate filtering. Zero candidates is reported as a contradiction; the solver never falls back to the full guess dictionary.
- Candidate firewall: with six or fewer surviving answers, only a surviving answer can be submitted.
- Exhaustive worker-based guess scoring keeps heavy calculations off the UI thread, with an RAF-sliced fallback if Workers are unavailable.
- RAF typing: burst mode enters all letters in one animation frame and submits on the next; paced mode enters one key per frame.
- Board-change detection replaces the old fixed 2.3-second delay.
- Hard Mode checks green positions, yellow exclusions, minimum letter counts, and duplicate-letter upper bounds.
- Benchmark simulations keep each game's history and candidate pool isolated from the live board.
- Regression checks cover duplicate feedback, encoding, candidate exhaustion, and the opening word.
- Randomness is only used to break effectively equal ranking ties.

## Console API
- WordBot.suggest()
- WordBot.step()
- WordBot.autoSolve()
- WordBot.benchmark()
- WordBot.benchmark({ limit: 100 })
- WordBot.selfTest()
- WordBot.typingMode = "raf-paced" or "raf-burst"
- WordBot.destroy()

## Important limitations
The public answer list may not exactly match NYT's current solution pool. If candidates reach zero, verify the tile colours and list version. NYT may ignore synthetic keyboard clicks; if so, enter the displayed suggestion manually. RAF schedules browser input; it does not make a large search finish inside one frame. Search runs in a Web Worker. The benchmark is a simulation against the public list, not proof of globally optimal Wordle play.
