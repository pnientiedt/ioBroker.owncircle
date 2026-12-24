# Async dispatch fallback

Read this only when the Agent tool has no `run_in_background` parameter, or a dispatch / `SendMessage` returns before the subagent is done, and you are waiting for a notification.

Write the run header (base, branch, batch list, base sha, review round) **before you end your turn**, then end it and wait. Do not poll, sleep, or start other work.

**Fallback if the notification never arrives:** before ending the turn, arm one `ScheduleWakeup` of 1800 seconds — that armed wake is the **only permitted timer**. Record the wake count (start 0) in the run header. On wake, look for evidence **specific to the wait you are in**:

- **Worker round** (first dispatch or a `SendMessage` fix round): the **only completion evidence** is a NEW `done` or `blocked` comment on the ticket posted after the dispatch/SendMessage. An earlier round's `done` comment is stale. A commit alone is never sufficient — it only proves the worker started or is mid-fix.
- **`review passed — push the branch` round**: it posts no new `done` comment. Evidence is `git ls-remote origin kando-loop/<run-id>` returning the same sha as local `HEAD`.
- **Reviewer dispatch**: a new `review · pass <round>` comment for the current round.

Evidence found: proceed as if notified. None: increment the wake count and re-arm. **After 3 wakes** with no evidence, stop waiting: tag the ticket `human-needed` and treat it as `blocked`. A wake that fires after the notification already arrived is stale: ignore it (or cancel it). The fallback **never redispatches** — a live subagent may still be running.
