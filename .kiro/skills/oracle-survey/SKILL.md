---
name: oracle-survey
description: Rank the LakeQL workspaces by where oracle tests (@tanstack/oracles) would pay off, let the user pick packages, then explore each one with probes, laws and a gap check. Use when the user asks where to try oracles, to survey the repo for oracle candidates, or to start oracle work on a package. Manual runbook only, nothing here runs in CI.
---

# Oracle survey

Finds where an oracle test is worth writing, then runs the oracle workflow per package. The rules for writing the oracle are in `.kiro/steering/oracles.md`. Read them first.

## 1. Inventory

From the repository root:

```bash
node .kiro/skills/oracle-survey/inventory.mts --top 12
```

Use `--json` for machine-readable output. The script reads files and `git log`. It writes nothing and uses no network.

The table lists each workspace with its logic lines, `.tsx` lines, test counts, existing property and oracle tests, the files that fix commits touched most, and six pattern columns. Every pattern column is a lead for a probe. A hit is not a finding until a probe proves it:

- `dynamicKey`: a dynamic key on a plain object loses `__proto__`.
- `sqlInterpolation`, `rawSql`: SQL text built from values.
- `dateFromInput`: zone-less or rolled-over dates.
- `regexFromInput`: a pattern built from input.
- `pathFromValue`: an object-store path built from a raw value.

Show the table to the user and ask which workspaces to explore. Do not pick for them.

## 2. Explore one package

1. Add the per-package devDependencies as in the steering file.
2. Read the package, then probe each lead with a small script. Put probes in a scratch directory outside the repo.
3. Propose laws from what the probes show. Stop and ask the user to approve them in one batch.
4. Write the oracle, see it fail on each real bug, fix the code, and see it pass.
5. Run the gap check with `oracle-gaps` and close every gap.
6. Add a Tegami note when published behavior changed, run `pnpm exec oxfmt`, and validate only the package you changed.
7. Open a pull request with the label `oracle`, based on `main`.

## 3. Several packages in parallel

Only when the user asks. Use two phases so the user stays in control of the laws:

- Phase 1, per package, in its own worktree and branch: explore, probe, propose laws, then stop and report.
- The user approves the laws of all packages in one batch.
- Phase 2, per package: build the oracle, fix oracle-first, run the gap check, open the pull request.

Run three or four packages at a time at most. Run `pnpm build:pkg` first in each fresh worktree.

## Known leads

Findings from earlier surveys that are not fixed yet are in the open pull requests and issues with the label `oracle`. Check them before probing the same spot again.
