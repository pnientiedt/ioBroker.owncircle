# `--wait` — keep the run alive when nothing is workable

Read this when the run was started with `--wait` and the final re-check (`finish.md`) came back `{ "none": true }`. Without `--wait` you retire the branch and stop; with it you **wait and keep going**.

1. **Ship first.** Run the exit flush for every repo with batch commits (the SKILL.md flush, per repo) and wait for its verdict. Open flushes are delivered **before** you wait; a parked `pending-ship` ticket must not sit idle while the loop sleeps. Do not retire the loop branches — the run continues.
2. **Show the waiting state.** Write the run header with `state: waiting — no workable refined ticket (stalled: <n>) — next check <HH:MM>` and say the same in your turn's text, so the suite's status line and a human glancing at the session both see it.
3. **Check sparsely, at no Claude cost while idle.** Do not poll with Claude. Arm one `Monitor` (`persistent: false`) whose command only sleeps and then prints a single line, e.g. `node -e "setTimeout(()=>console.log('kando-loop wake'),900000)"` (cross-platform; no tokens are used while it runs). End your turn. Use a backoff — a longer interval each time nothing came: 5 min, 15 min, then 30 min (cap); reset to 5 min after work.
4. **On wake**: call `next_task(targets: [...], requireTag: <refined>)` once — a single cheap call.
   - `{ "none": true }` → back to step 2 with the next, longer interval. Do not run the stalled/exhausted classification again until something changes.
   - A task → leave the waiting state, run header back to normal, and continue at step 1 of the coordinator loop (safety counters still cumulative).
5. **The stop conditions still hold**: max-tasks, the circuit breaker, a red flush and a `3` waiter exit stop the loop even with `--wait` (end via `finish.md`). A human ends a waiting run by interrupting the session.

The wait is the one place a timer is allowed besides `async-fallback.md`'s armed wake; it is **not** a poll loop in Claude.
