---
inclusion: auto
globs: packages/**/*oracle*.test.ts
---

# Oracle tests (`@tanstack/oracles`)

Rules for writing and changing oracle tests. To choose where to start, use the `oracle-survey` skill (`.kiro/skills/oracle-survey/SKILL.md`).

## Setup per package

- Add the dependencies to the package that owns the oracle, never to the root and never hoisted. The package's own vitest run must resolve everything it needs.
- Pin exact versions: `@tanstack/oracles@0.0.1` and `fast-check@4.11.0` as `devDependencies`. Use `pnpm --filter <package> add -D --save-exact ...`.
- pnpm lists `@tanstack/oracles@0.0.1` in `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. Keep that entry while the version is pinned.
- Import fast-check as `import * as fc from "fast-check"`. oxlint rejects the default-import form.
- There is no lint preset. The oracle lint plugin is ESLint-only and this repository uses oxlint.
- The oracle skills ship inside the package. Look in the package's `node_modules/@tanstack/oracles` for the skills the library provides.

## Rules

- Probe first. Run the code on adversarial input (`__proto__`, empty and duplicate values, case variants, `null`, huge and negative numbers) before writing any law.
- Laws belong to the maintainers. Propose them, get approval in one batch, and record each decision in the oracle file as `Decision by <name> (GitHub <login>), <date>: ...`. Do not invent a default.
- Red first. A property that finds a bug must fail before the fix and pass after it.
- Never weaken an oracle to make it pass: no narrower generator, no looser assertion, no skipped case.
- Run the gap check only through `oracle-gaps`. Start it in the background, write to a unique log made with `mktemp`, poll the log for `^oracle-gaps: (baseline|done|summary|gap)`, and kill it only by its recorded PID.
- An oracle owns only the functions its laws cover. Extract code into a function to narrow `owns`.
- A gap is never "out of scope". Add a law, or drop a mutant that is invalid. Do not report a mutant as "equivalent".
- Keep `oracles-feedback.md` at the repository root uncommitted.

## Pull requests

- Add the label `oracle` to every pull request and issue.
- Base on `main`. Stack only when the change builds on an unmerged oracle (see Stacked Pull Requests in `implementation-workflow.md`). Independent fixes go from `main`.
- A behavior change needs a Tegami note. An oracle that changes no published behavior does not.

## Parallel runs

- Run oracle work in parallel only when the user asks for it. Use one worktree and one branch per package, and at most three or four at a time.
- A fresh worktree needs `pnpm build:pkg` before typecheck or tests.
