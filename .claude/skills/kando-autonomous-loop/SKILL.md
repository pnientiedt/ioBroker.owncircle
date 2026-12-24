---
name: kando-autonomous-loop
description: Use when asked to autonomously work one or more Kando targets — boards, stories, or subtasks — to completion, e.g. via /kando-loop. Runs a coordinator loop that dispatches one worker subagent per ticket until nothing workable remains.
---

# Kando autonomous work loop

Work one or more Kando **targets** (board keys and/or `KEY-N` stories/subtasks) autonomously: a **coordinator loop** dispatches a **fresh worker subagent per ticket**, gates each ticket behind TDD and an **independent review**, and continues until nothing workable remains — across every target given, in order. Running `/kando-loop` authorizes spawning worker + reviewer subagents for this task.

**Work is ticket-at-a-time; shipping is batch-at-a-time.** Tickets accumulate on a `kando-loop/<run-id>` branch (one per touched repo); the coordinator merges to the **base branch** and verifies once per **batch** — normally a completed story. See "Batching and the flush".

**`<base>` means the branch you resolved at run start — never assume `main`.**

**BACKGROUND:** the record-then-code gate and TDD contract live in `agents/kando-worker.md`.


## Coordinator loop

Arguments: **targets** (board keys and/or `KEY-N` stories/subtasks) plus two optional flags — `--run <id>` and `--wait`. Take the flags out of the list first. You never implement or review. **Safety counters are cumulative across the whole run.**

- **`--run <id>`**: the run id is given from outside (the suite maps branches to the run); use it verbatim as `<run-id>`. Without it, `<run-id>` is a `YYYYMMDD-HHMMSS` timestamp.
- **`--wait`**: nothing workable → don't stop. Read `wait-mode.md`.

**Role tags come from one file.** Read `.claude/kando.json` once; `tags` there names the roles (`refined`, `claude`, `humanNeeded`, `pendingShip`). Everywhere below, `refined` / `pending-ship` / `human-needed` / `claude` mean the names configured there (defaults as written).

**Where you run.** A repo (everything below as written), or a **project folder** with repos in direct subfolders (submodules excluded). Read `multi-repo.md` at run start (every git there is `git -C <repo>`); branch, `<base>`, verification, delivery and flush are **per touched repo**.

**Before the first ticket, compose the verification commands — once per run, per repo (at first touch).** Read `verify-commands.md` and follow it. Result: a `--watch` command (blocks, exits 0 green / 1 red) and/or a `--probe` command (queries, exits 0 / 1 / 2 pending). A local test suite is a watch, never a probe. They are armed once per FLUSH, not per ticket.

**Resolve `<base>` — once per repo.**

```
git symbolic-ref --short refs/remotes/origin/HEAD    # → origin/master → base is master
```

If that fails, run `git remote set-head origin -a` and retry; with no `origin` at all use `git rev-parse --abbrev-ref HEAD`.

**Then cut the run's loop branch.** Tickets land there; only you touch `<base>`. **Work happens in your own git worktree per repo (`.kando-loop/<run-id>/<repo>`), never in the main checkout**. Never check out `<base>`: work from `origin/<base>`, push `HEAD:<base>`. Local `<base>`: fast-forwarded at the very end (`retire-branch.md`).

- A **dirty working tree is a hard stop.** Refuse to start. When the only dirt is the files `kando-mcp init` installs (`.claude/agents`, `commands`, `hooks`, `skills`, `.claude/kando.json`, `.mcp.json`, `.gitignore`, `CLAUDE.md`), say exactly that in the stop message and tell the user to commit them (e.g. `chore: kando-mcp installieren`), re-run — still stop, never commit them yourself.
- `git fetch origin --prune`.
- **Prune leftovers *before* cutting the branch.** `git branch --merged origin/<base> --list 'kando-loop/*'` and delete every one it names, locally and on `origin`. `git worktree prune` first; never delete the current branch or this run's own `<run-id>` branch (a fresh branch counts as merged). A **not** fully merged `kando-loop/*` branch is somebody's unshipped work: leave it, say so in your summary.
- Then `git worktree add -b kando-loop/<run-id> <worktree> origin/<base>` (`multi-repo.md`). Dispatches name it as cwd.
- **One branch per repo serves the whole run**, across all boards. After each green flush it is fast-forwarded to `origin/<base>`. At the end it is deleted — read `retire-branch.md` then.

**On each board's first ticket, call `get_board` once** with **`fields: ["board"]`** and cache the in-progress column and the last column **per board**. `assignee: "me"` resolves to the bot, so no userSub is needed.

Restate the cache as a compact run header at the top of **every** turn:

```
run kando-loop/20260727-153000 | batch TSK-11, TSK-12
repo app: base master | repo infra: base main
board TSK → in-progress "In Progress", last "Done"
```

If the header is missing when you resume, rebuild it: `get_board` per board, `git branch --list 'kando-loop/*'` per repo, the `origin/HEAD` lookup for `<base>`, and the **`pending-ship` tickets** for the batch (the hold is a tag so it survives).

**Loop until nothing is workable:**

1. Call **one** `next_task(targets: [<all targets>], requireTag: <refined>)` — **unless step 7 already did**, in which case use its result. All boards form **one joint selection** (a ticket waiting on another board's ticket comes after it); a single `KEY-N` target is just a one-element list. **`requireTag` is always set: the loop works refined tickets only, no switch.** If it returns `{ "none": true }`, an empty result is NOT automatically "nothing left" — distinguish **exhausted** from **stalled**:

   - **One `search_tickets` call** over the target boards (add `parent: <KEY-N>` for a story target). One call, never per ticket.
   - **Discard** container stories, tickets in the **last column**, and tickets tagged **`pending-ship`** (this run's own parked work).
   - **Name a reason per ticket left**, first that applies: `blocked` (with its `blockedBy`), assigned to someone other than the bot, `snoozed`, tagged `human-needed`, or **not refined** (no `refined` tag on it or its story).
   - **Empty list** → **exhausted**: **flush, then the final re-check** (`finish.md`); only if that comes back empty retire the branch(es) and stop (or, with `--wait`, wait).
   - **Non-empty list** → **stalled**: record tickets and reasons for the final summary; same control flow as exhausted. **Never retry a stalled selection.**

   An unresolved `blockedBy` is normal — the blocker is often a ticket this loop is about to finish. Never clear someone's `blockedBy`.
2. Enforce safety BEFORE dispatching (cumulative):
   - If `done + human-needed ≥ 25` → **flush, then stop (max-tasks)**.
   - If the last **3** results in a row were `human-needed` → **flush, then stop (circuit breaker)**.
3. Record the ticket's **base sha** per repo it will touch (`git rev-parse HEAD` on the loop branch; project folder: see `multi-repo.md`) — the reviewer's diff range for every round. Dispatch ONE worker (Agent tool, **`subagent_type: kando-worker`**, **`model: sonnet`**, **`run_in_background: false`** where available — see "No silent waits") with the one-line **worker dispatch** below. It works TDD-first, commits **locally (no push)**, and reports `ready-for-review` (or `blocked`).
4. **Independent review inner loop** (max **3** rounds) — while the worker reports `ready-for-review`:
   a. Dispatch a **fresh, independent reviewer subagent** (Agent tool, **`subagent_type: kando-reviewer`**, **`model: sonnet`**, **`run_in_background: false`** where available) with the one-line **reviewer dispatch** below (ticket **key**, **diff range** `<base-sha>..HEAD`, round). **Never run `git diff` yourself or paste a diff or the ticket body into the prompt** — the reviewer reads both itself. Every round uses the SAME base sha; from pass 2 also `prev-sha` (delta review).
   b. **No blocking findings** → SendMessage the worker: `review passed — push the branch`. Go to step 5.
   c. **Blocking findings** → SendMessage the worker the findings. It fixes, recommits, and reports `ready-for-review` again. `round++`.
   d. If `round > 3` and still blocking → SendMessage the worker: `block it: <findings>`. It tags `human-needed` + writes a Blocked note; treat the result as `blocked`.
   - Advisory findings never block; the worker may apply low-risk ones.
5. **When the worker reports `pushed`** (its commits are on `kando-loop/<run-id>` in each touched repo), put the ticket into the **hold state** (no pipeline wait here):
   - `ensure_tag <board> pending-ship`, then `update_ticket KEY-N` to apply it, **keeping every tag the ticket already has**. Leave it in the in-progress column: it is not Done until it ships.
   - Add `KEY-N` to this run's **batch list** (with its repos) and restate that list in your run header.
   - The **tag**, not the list, is the durable record: `next_task` skips `pending-ship` tickets.
6. Read the worker's final report and **verify** it via `get_ticket`:
   - `pushed` → the ticket MUST carry `claude` + `pending-ship`, sit in the in-progress column, and carry a `plan` comment and a `done` comment naming the touched repos. It is **not** Done — you set that at the flush.
   - `blocked` → the ticket MUST carry `claude` + `human-needed`. Count it toward the circuit breaker.
7. **Decide whether to flush**, then loop back to step 1. Call `next_task` here and carry its result into step 1 — one call, used for both.

   **Container stories are a hard rule. Everything else is judgement.**

   **Hard rule — a container story ships WHOLE.** It applies when the ticket you just finished was a **subtask**:
   - next task's `storyId` is the **same** → **never flush**.
   - next task's `storyId` **differs**, or it returned `{ "none": true }` → the container is complete → **flush**.

   **Judgement — is this a meaningful package?** Everywhere else, and in particular when you have just finished a **standalone story**, ask: *has enough accumulated that a person would deliberately deploy it?*
   - a substantial fix, a self-contained feature, related fixes → **yes, flush.** A chore, flaky-test fix, docs/config tweak, one-liner → **no**, it rides along.

   **A bare `storyId` comparison is no judgement:** a standalone story reports `undefined` — no story, not a boundary. Only standalone stories: judgement all the way, plus the exit flush.


### Ending the run

When the selection is exhausted or stalled and the exit flush is done (or skipped as empty), read `finish.md`: the final re-check (a fresh `next_task` — never end on a cached "nothing left"), the final summary, and the retire step (read `retire-branch.md`). Max-tasks, the circuit breaker and a red flush skip the re-check.

## Batching and the flush

A **flush** is the only thing that ships: merge the loop branch into `<base>`, push, deliver as the repo describes (`multi-repo.md`), and run the repo's full verification once for the whole batch. In a project folder a flush runs **per touched repo**. **You** do this — never a worker. Triggers:

- **a container story completes** (step 7) — hard rule;
- **your judgement that the accumulation is a meaningful package** (after a standalone story);
- **the run is about to exit** for any reason — nothing is left silently unshipped (except after a red flush that already reverted).

**The loop BLOCKS on a flush.** No ticket starts until the verdict lands. **An empty batch is not a flush** — skip it; build no empty merge commit.

### The procedure

1. **Merge and push — in the worktree, without checking out `<base>`.**

   ```
   git fetch origin
   git checkout --detach origin/<base>
   git merge --no-ff kando-loop/<run-id>        # message names EVERY ticket in the batch
   git push origin HEAD:<base>                  # rejected? fetch, redo from the checkout
   ```

   Record the **merge sha** (`git rev-parse HEAD`), then `git checkout kando-loop/<run-id>`. Then run the repo's **delivery** (`multi-repo.md`). **Gate, single repo too:** no delivery section or still `delivery-unfilled` → merge+verify, remove `pending-ship`, set `human-needed` + comment, do not move to the last column; only an explicit "Nothing to deliver" allows `shipped`.
2. **Arm the waiter against the merge sha** and **end your turn**: `Monitor` with `persistent: true`, command `node .claude/hooks/kando-verify-wait.mjs` with the `--watch '<cmd>'` / `--probe '<cmd>'` you composed (substituting the merge sha and, for `gh run watch`, the run id). Each heartbeat re-invokes you; while `pending`, do nothing but stay visible — no deadline, by design.
3. **Waiter exits `0` (green) — the batch has shipped.** For **each** ticket in the batch, you do the board writes: `update_ticket` to **remove `pending-ship`** (keep `claude` and the rest); `move_ticket` to the **last column**; `add_comment` opening with `shipped`, with the `<base>` commit URL (per repo) and the pipeline run URL. A ticket spanning several repos gets these writes only when **every** repo of it is green. Then per repo (in its worktree) `git checkout kando-loop/<run-id> && git merge --ff-only origin/<base>` (after `git fetch`), clear the batch list, continue.
4. **Waiter exits `1` (red)** → read `red-flush.md` and follow it.
5. **Waiter exits `3`** → **stop the whole loop** (malformed probe, or watch unavailable with no probe). Report the exit code and commands. **Never treat this as green.**
6. **No verification command was composable** → skip step 2: do the step-3 writes immediately; the gate is the workers' green local builds.

## Model tiering

Workers, reviewers and the coordinator all run on **`model: sonnet`** (the coordinator via `/kando-loop` command frontmatter; change `model:` in `.claude/commands/kando-loop.md`, or `inherit`, to override). **Never drop the reviewer to `haiku`** — judging trivial or gamed tests is exactly what the review gate exists for.

## Agent types

`kando-mcp init` installs `kando-worker` and `kando-reviewer` into `.claude/agents/`, tool-restricted for blast radius, not tokens. If a type is unavailable (`Agent type not found`: older `init`, or session started before install), re-dispatch that one agent as `general-purpose`.

## Worker dispatch (one ticket; hands back at the review gate)

The full contract lives in `agents/kando-worker.md` (installed as `.claude/agents/kando-worker.md`). The prompt is one line:

> KEY-N | board KDO | in-progress "In Progress" | last "Done" | run <run-id> (branch kando-loop/<run-id>)

Later turns reach the worker by `SendMessage`: `review passed — push the branch`, `block it: <findings>`, or the findings. It hands back **exactly one line**: `ready-for-review|pushed|blocked: <sha> <≤15 words>` (in a project folder with the touched repos: `<repo>@<sha>, …`); detail goes in its `done` / `blocked` comment.

**`general-purpose` fallback:** read `agents/kando-worker.md` (or `.claude/agents/kando-worker.md`) once and pass its body followed by the line above. Only in this case.

## Reviewer dispatch (independent — never the implementer)

The contract (BLOCKING/ADVISORY, `review · pass N` comment) lives in `agents/kando-reviewer.md`. The prompt is one line:

> KEY-N | diff <base-sha>..HEAD (per repo: <repo>=<base-sha>) | pass N | prev-sha <previous pass HEAD> (pass ≥ 2)

Same fallback: for `general-purpose`, read `agents/kando-reviewer.md` and pass its body plus that line. The reviewer must be a FRESH agent, never the implementer.

## The `human-needed` bar is HIGH

`human-needed` is a **last resort**: set it ONLY when it is genuinely **impossible to proceed without a human** (a product/scope decision with no defensible default; missing access the worker cannot obtain; an external human action). "Hard", "tedious", "not fully sure" are NOT triggers — the worker decides and proceeds. Before a worker may report `blocked` it MUST have read the code, tried alternative approaches, used systematic debugging, and made a real attempt to reach green. (A ticket the reviewer cannot pass in 3 rounds also lands `human-needed` via `block it`.)

## No silent waits

**No wait may depend on a single notification that might not arrive.**

- Worker dispatch, reviewer dispatch and review round-trips are **synchronous** (`run_in_background: false`, where available). If dispatch is asynchronous (no such parameter, or the call returns before the subagent is done): write the run header before you end your turn, **end your turn explicitly**, and wait — no polling or sleeping. For the notification-never-arrives fallback read `async-fallback.md` and follow it.
- The one long wait — **verification after a flush** — is a heartbeat stream via `Monitor`. **Never run a pipeline watch (`gh run watch` etc.) in your own foreground** (no heartbeat, capped at 10 minutes); inside the waiter it is fine.
- **A permission prompt is a silent wait too.** `init` pre-grants the board tools this loop calls; if a dispatch reports a missing permission, re-run `init`.

## Never

- **Never mark a ticket done before its batch's merge commit is on `<base>` AND verification went green.** `pending-ship` is NOT done. Only **you** set done, at step 3 of a green flush
- **Never let a worker push `<base>`.** Workers push `kando-loop/<run-id>` only.
- **Never hardcode `main`, and never check out `<base>`.** `<base>` is resolved per repo at first touch; merge on a detached `origin/<base>`.
- **Never end a run on a cached "nothing left"** (`finish.md`).
- **Never exit with work left on the branch** (every stop path flushes first, except after a red flush that reverted), **nor leave a merged loop branch or worktree behind** — retire per `retire-branch.md`, never `git branch -D`.
- **Never flush mid-container-story**, nor ship a batch nobody would deploy on purpose.
- Never ask for deploy authorization — `/kando-loop` is the standing authorization to push the loop branch, merge to `<base>`, and deliver as each repo describes.
- Never push before the independent review passes (the reviewer is never the implementer).
- Never skip TDD when testable, push a red build, mark done on a red or malformed verification, work a ticket assigned to a human, or lower the `human-needed` bar.
- **Never start a NEW ticket while a flush is red.** Only a bounded fixer (two at most), then revert and stop.
