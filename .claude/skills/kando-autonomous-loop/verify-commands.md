# Composing the verification commands

Read this at run start, once, when composing this repo's verification commands. Read the repo — CI config, `Makefile`, `package.json` — and work out how *it* decides a commit is good. You need **at least one** of:

- **`--watch`** (primary): BLOCKS until the outcome is known, exits `0` green / `1` red.
- **`--probe`** (safety net): QUERIES current status and returns immediately, exiting `0` green / `1` red / `2` pending. Polled on a backoff so a hung watch cannot strand the loop.

Illustrations, not a menu (Buildkite, Jenkins etc. get commands you write by reading the repo):

| Repo | `--watch` | `--probe` |
|---|---|---|
| GitHub Actions | `gh run watch <run-id> --exit-status` | `s=$(gh run list --commit <sha> --json status,conclusion --jq 'if length==0 then 2 elif (.[0].status!="completed") then 2 elif (.[0].conclusion=="success") then 0 else 1 end'); exit "${s:-3}"` |
| GitLab CI | `glab ci status --sha <sha> --wait` | `glab ci status --sha <sha>` wrapped to map to 0/1/2 |
| **No CI at all** | **the repo's own test command, e.g. `npm test`** | *(none — omit it)* |

Pitfalls:

- **A local test suite is a watch, never a probe.** Probes have a short per-invocation timeout; a slower suite is killed, reported `pending`, and re-run forever. Pass it as `--watch` and omit `--probe`.
- **The verdict must be the command's exit code, not something it prints.** `gh ... --jq` prints the number and exits 0, so a probe ending `; exit $?` reports green for a pending run. Capture the output and exit with it; the `${s:-3}` fallback makes a failing CLI halt the loop (exit 3) instead of passing.
- **A probe must never return `2` when no run will ever exist.** A push filtered out by path rules triggers no pipeline. Give the probe a grace period: once the sha is on the target branch and no run appeared within it, return `0`.
- If you can compose neither, skip the wait: the gate is the green-local-build rule in `agents/kando-worker.md`.

Armed once per FLUSH, not once per ticket.
