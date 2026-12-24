## Kando loop — delivery

<!-- kando:delivery-unfilled — remove this line once the section below is filled in -->

The autonomous loop always delivers after merging a batch to this repo's base branch; this section says what that means HERE. Replace this text with a few lines the loop can follow, for example:

- "Pushing the base branch deploys; wait for the pipeline run of the merge commit."
- "Bump the version (`npm version patch`), push the branch and the tag, wait for the publish workflow."
- "Nothing to deliver — merge and verify with `npm test`."

Until this is filled in, the loop merges and verifies with the repo's own tests, but does not mark tickets shipped.

## Kando autonomous loop — deploy authorization

The `/kando-loop` command runs an autonomous work loop that **spawns worker and reviewer subagents** (the Agent/Task tool) and lets them **commit and push to a `kando-loop/*` branch**, and lets the loop **merge that branch to this repo's base branch — whatever it is called (`main`, `master`, …) — and trigger the deploy** once a batch of tickets is worth shipping — that is its intended, sanctioned flow. The coordinator, not a worker, is what touches the base branch. Do not gate the loop's subagent dispatch, its branch pushes, or its deploys behind asking. (Added by the Kando MCP installer so /kando-loop runs under auto mode; delete this section to withdraw the authorization.)
