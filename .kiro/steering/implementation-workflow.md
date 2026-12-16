# LakeQL Implementation Workflow

## Command Policy

Use the repository's local package manager and scripts.

- Use `pnpm` scripts from the root or affected package.
- Use `pnpm --filter <package> <script>` for focused package checks.
- Use `pnpm exec <tool>` when no suitable repository script exists.
- Do not use `npx` for formatting, linting, typechecking, building, or tests.
- Do not use globally installed `oxfmt`, `oxlint`, `tsc`, `turbo`, or `vitest` when a repository script or local executable is available.

## Worktree Build Prerequisites

Several root checks depend on the `@lakeql/*` packages being built first, because they resolve those packages' emitted `dist/` output and `.d.ts` types rather than their TypeScript source:

- `pnpm build:docs` (`turbo build --filter='docs'`) — the docs app imports built package entry points (for example `@lakeql/cli` metadata and `@lakeql/create-app`); without a prior package build its build fails to resolve them.
- `pnpm typecheck` (`turbo typecheck`) — type-checking against the `@lakeql/*` packages needs their emitted declaration files.

In a freshly created worktree the Turbo cache and `dist/` are empty, so these fail unless the packages are built first. In the main checkout they often pass only because a previous build already populated `dist/`.

Therefore, in a fresh worktree, build the packages before running the docs build or typecheck:

```bash
pnpm build:pkg   # turbo build --filter='@lakeql/*' — populates every package's dist/
pnpm build:docs  # or: pnpm typecheck
```

`pnpm build:pkg` is the authoritative one-shot. If only one package's output is needed, `pnpm --filter @lakeql/<package> build` is enough. This ordering is a worktree/cache concern, not a substitute for the Validation Scope rules below — still validate only the surface you changed.

## Preferred Commands

```bash
pnpm format
pnpm lint
pnpm typecheck
pnpm test -- --run
```

For a package:

```bash
pnpm --filter @lakeql/<package> typecheck
pnpm --filter @lakeql/<package> test -- --run
pnpm --filter @lakeql/<package> build
```

Use the actual package name and only scripts that exist in its `package.json`. Package tests are run with `-- --run` so Vitest does not enter watch mode.

## Validation Scope

Validate the surface you actually changed, and no more:

- For a package change, run that package's checks (`pnpm --filter @lakeql/<package> typecheck | test -- --run | build`).
- For an app, template, tooling, workspace-config, or CI change, run the narrowest relevant check for that surface (e.g. `pnpm --filter docs build` for the docs app, a YAML parse for a workflow file).
- When a change spans several packages, the package-wide checks are:

```bash
pnpm --filter "./packages/*" typecheck
pnpm --filter "./packages/*" build
pnpm --filter "./packages/*" test -- --run
pnpm exec oxfmt --check packages
pnpm exec oxlint packages
```

Do not pull unrelated surfaces into a change's validation. If a change genuinely requires touching more than its primary surface, state the reason and run the narrowest relevant check for each additional surface.

## Focused Validation

After editing a package, validate in this order:

1. package diagnostics, if available;
2. package `typecheck`;
3. focused package test;
4. package `build` when exports or package boundaries changed;
5. root formatting and lint checks before integration.

For a direct local tool invocation, use:

```bash
pnpm exec oxfmt --check <paths>
pnpm exec oxlint <paths>
pnpm exec tsc --noEmit -p <tsconfig>
pnpm exec vitest run <test-file>
```

## Editing and Scope

- Do not reformat unrelated files.
- Do not modify package READMEs with duplicated feature documentation.
- Keep package READMEs short; complete documentation belongs in `apps/docs` after the package APIs are stable.
- Keep changes inside the active feature scope.
- If a public interface or package dependency outside the scope is required, stop and report the architectural dependency before editing.

## Spec and Branch Discipline

- Keep one feature scope per branch; derive a descriptive branch name from the task.
- For a non-trivial feature, complete its `design.md`, `requirements.md`, and `tasks.md` before coding; small, well-scoped changes do not require a spec.
- Base a feature branch on the branch it will integrate into, and integrate back through that same branch.
- Do not add shims, deprecated aliases, re-exports, or fallback paths for backward compatibility on your own initiative. Unpublished code and internal refactors get none.
- If a change would break the public API of a published package, stop before implementing it. Describe the non-breaking alternatives, give a short example of each, and compare their pros and cons (including what a compatibility path costs to keep and which major removes it). Then let the user decide. Record the chosen approach in the design, and name the major that removes any compatibility path.
- Update tasks and record validation results before declaring a slice complete.

## Release Lines

`canary` is the integration branch: feature and bug pull requests target it and are based on it. `main` is the stable line (`latest`, production deploys). The lines are defined in `scripts/tegami.mts`. Which parts of the release setup must stay identical on every release branch is listed below.

- Features and normal fixes go to `canary`.
- `main` only receives graduation merges from `canary` and hotfixes for the current stable line.
- Port a hotfix to `canary` by cherry-picking the change together with its `.tegami/` note. Never cherry-pick a Version Packages commit.
- After each graduation, re-base `canary` on `main`. Otherwise the prerelease counter only advances and a later `major` does not produce a new major.
- Shared release logic stays identical on every release branch: the `lines` table, branch resolution, the release-command guard, group settings and the plugin configuration in `scripts/tegami.mts`, and the release workflows (`.github/workflows/release.yml`, and the triggers in `ci.yml` and `tests.yml`). A pull request that changes any of these opens the same change against every release branch.
- Package entries (`packages` in `scripts/tegami.mts`) follow the workspace of their branch. A package that exists only on `canary` is listed only on `canary` and reaches `main` with the graduation merge. Open no pull request against `main` for it.
- When a hotfix cherry-pick conflicts only in `packages`, keep the target branch's list.

## Stacked Pull Requests

Use a GitHub stack when a change builds on another open pull request, typically because both touch the same files. Each layer stays its own pull request with its own topic, Tegami note and validation. Independent changes still get their own pull request from `canary`, outside any stack.

Stacks use the `github/gh-stack` extension of the GitHub CLI (`gh extension install github/gh-stack`):

```bash
gh stack add <branch>          # new layer on top of the current branch
gh stack link <pr> <pr> ...    # link open pull requests, bottom to top
gh stack sync                  # rebase every layer onto its base branch and push
gh stack merge <stack> --squash
```

- Create a layer from the top branch of the stack, then open its pull request against the branch below.
- Keep stacks short, usually two to four layers. A change to a lower layer rebases everything above it and reruns its checks.
- `gh stack sync` force-pushes the stack branches with `--force-with-lease`. Ask before running it on a stack that someone else also pushes to.
- The base branch requires branches to be up to date. After another pull request lands on `canary` (or `main` for a hotfix), run `gh stack sync` before merging.
- Merge with `gh stack merge <stack> --squash`, or from the stack view on GitHub. It merges every layer up to the chosen one, bottom to top, and either all of them land or none do. Always pass `--squash`; without it, `--yes` reuses the last merge method.
- After the merge, update the base branch, delete the local layer branches and run `gh stack unstack --local`.

## Release Notes and Tegami

At feature-slice completion, determine whether the change is release-relevant:

- Create a pending `.tegami/YYYY-MM-DD-{hash}.md` changelog file when the slice changes a published package's public API, runtime behavior, CLI behavior, or user-facing functionality.
- Include every affected package in the Tegami frontmatter and write a concise user-facing note under a Markdown heading.
- Do not create a changeset for internal-only tests, documentation-only work, architecture notes, or refactors with no published behavior change.
- Do not edit package `CHANGELOG.md` files or `.tegami/publish-lock.yaml` directly.
- Follow the repository rules in `AGENTS.md` and use the Tegami file format documented there.

Release-note creation is part of feature completion, but version selection and publishing remain a separate release workflow.
