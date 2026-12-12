# WordBot Diamond v6.3

NYT Wordle browser-console helper. The primary v6.3 build is [wordbot-v6.js](./wordbot-v6.js).

## Run
1. Open NYT Wordle.
2. Open DevTools → Console.
3. Paste the complete contents of wordbot-v6.js.
4. Wait for the public word lists to load.

## v6 upgrades
- Exact duplicate-aware Wordle feedback scoring.
- Live answer book: loads the complete past-answer archive plus yesterday's and today's answer; also imports dated future answers when the published schedule contains them.
- Candidate widening: if the curated answer archive leaves zero or one match, checks the full accepted-guess dictionary so valid answers missing from older answer lists are not discarded (this catches words such as AGAVE).
- Candidate firewall: with six or fewer surviving answers, only a surviving answer can be submitted.
- Exhaustive worker-based guess scoring keeps heavy calculations off the UI thread, with an RAF-sliced fallback if Workers are unavailable.
- Verified typing: waits four animation frames, checks that each character actually appeared on the active row, retries missed keys, clears stale partial input, and refuses to press Enter unless the full word matches.
- Board-change detection replaces the old fixed 2.3-second delay.
- Hard Mode checks green positions, yellow exclusions, minimum letter counts, and duplicate-letter upper bounds.
- Benchmark simulations keep each game's history and candidate pool isolated from the live board.
- Regression checks cover duplicate feedback, encoding, candidate exhaustion, and the opening word.
- Deterministic ranking: the large suggestion, first ranking row, Step, and Auto-Solve all use the same selected word.
- `wordle-answer-book.json` contains a dated snapshot of the public answer book; runtime loading refreshes past/current/prior entries from the live source.

## Console API
- WordBot.suggest()
- WordBot.step()
- WordBot.autoSolve()
- WordBot.benchmark()
- WordBot.benchmark({ limit: 100 })
- WordBot.selfTest()
- WordBot.answerBook (loaded date, count, scheduled future entries)
- WordBot.typingMode = "verified-raf"
- WordBot.destroy()

## Important limitations
The selected guess is bound to the current board signature. The large suggestion and top-ranked row always match; every typed character is checked against the live board before Enter. The live answer feed is community-maintained, not an official NYT guarantee. Future answers are included only when a dated public schedule actually exposes them; unknown future answers cannot be guaranteed. If candidates reach zero, verify the tile colours and list version. NYT may ignore synthetic keyboard clicks; if so, enter the displayed suggestion manually. Browser DOM changes can still be blocked by NYT or browser updates, but the bot now detects missing characters and stops before submitting an incomplete word. Search runs in a Web Worker. The benchmark is a simulation against the public list, not proof of globally optimal Wordle play.
