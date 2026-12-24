---
description: Autonomously work Kando targets (board keys and/or KEY-N stories/subtasks) over one repo or a project with several repos.
argument-hint: <target> [target ...] [--wait] [--run <id>]
model: sonnet
---

Load the `kando-autonomous-loop` skill and run its coordinator loop for the target(s): **$ARGUMENTS**

Targets are board keys and/or `KEY-N` stories/subtasks, e.g. `KDO KSU` (all boards are ONE joint selection) or a single ticket such as `KDO-173`. Flags: `--run <id>` fixes the run id from outside (branch names `kando-loop/<id>`); `--wait` keeps the run alive when nothing is workable and checks again sparsely instead of stopping. The loop works **refined tickets only** and, from a project folder, over every repo of the project (the worker picks the repo per ticket). Safety counters are **cumulative across the whole run**.

This is an autonomous, unattended run: you WILL spawn one worker subagent per ticket; each worker commits and pushes to the run's `kando-loop/*` branch, and you merge, deliver and verify per repo once a batch is worth shipping. Honor every safety limit in the skill — respect-assignee scope, the high `human-needed` bar, circuit breaker = 3 consecutive human-needed, max-tasks = 25, and halt on any verify / push / deploy failure. If no target was given above, ask for one before starting.
