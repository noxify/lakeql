# Release workflow

This repository uses [Tegami](https://tegami.fuma-nama.dev) for versioning and publishing.

## Write changelog files

Create pending changelog files under `.tegami/` as `YYYY-MM-DD-{hash}.md`.

See the [changelog format docs](https://tegami.fuma-nama.dev/changelog) for details.

### Example

```md
---
packages:
  "npm:@acme/ui": patch
---

### Fix button hover state

The hover color now matches the design system.
```

### Package references

Use package names, ids, or groups in frontmatter. For example:

- `"@acme/ui"` — package name
- `"npm:@acme/ui"` — package id
- `"group:acme"` — every package in a group

Rules:

- Include YAML frontmatter with `packages`
- Include at least one `#`, `##`, or `###` heading in the body
- Write user-facing release notes under each heading
- Do not edit the publish lock file (`.tegami/publish-lock.yaml`) or package `CHANGELOG.md` files directly
- After creating or updating a `.tegami/` file, run `pnpm format:fix` so the note matches the repository's `oxfmt` formatting (for example, prose is not manually line-wrapped). The CI format check (`pnpm format`) runs `oxfmt --check` across the whole repo, including `.tegami/`, so an unformatted note fails CI even when all code paths are clean.

## Release lines

- `canary` is the integration branch that feature and bug pull requests target. `main` is the stable line and ships to `latest` and production.
- Hotfixes for the current stable line go to `main` and are then ported to `canary` by cherry-picking the change with its `.tegami/` note, never a Version Packages commit. After each graduation `canary` is re-based on `main`.
- The Version Packages pull requests (`tegami/version-packages-<branch>`) are pushed by `github-actions[bot]`, so their workflow runs wait for approval ("Approve and run", or `gh api -X POST repos/noxify/lakeql/actions/runs/<id>/approve`) before the required checks report. This is intended: the pull request is rewritten on every merge to its line, and its checks should only run when it is about to be merged. A blocked Version Packages pull request is not a CI failure.
- Rules and details: `.kiro/steering/implementation-workflow.md` (Release Lines). The lines are defined in `scripts/tegami.mts`.
- Shared release logic stays identical on every release branch, but package entries follow the workspace of their branch: a package that exists only on `canary` is not synced to `main` and reaches it with the graduation merge. See the steering file above.

## TypeScript source conventions

- Use extensionless relative import and export specifiers in TypeScript source files (for example, `from "./adapter"`, not `from "./adapter.js"`). Package build tooling owns emitted file extensions.
- Treat every public export as API-reference material. Provide a summary JSDoc comment and document public members whose purpose is not obvious from their type.
- For public generic declarations and generic callable members, use `@template` to explain each type parameter. Use `@param`, `@returns`, and `@throws` where they explain a public call contract beyond its TypeScript signature.

## Oracle tests

- Oracle tests use `@tanstack/oracles`. Rules: `.kiro/steering/oracles.md`.
- To choose where to start, run the `oracle-survey` skill (`.kiro/skills/oracle-survey/SKILL.md`).
- Add the label `oracle` to every pull request and issue from oracle work.

## Vercel previews

- Vercel's Git integration deploys `main` to production and every push to `canary` as a preview deployment (`git.deploymentEnabled` in `apps/docs/vercel.json` and `apps/editor/vercel.json`). Pushes to other branches do not create deployments.
- The `canary` deployments are public at `canary.lakeql.dev` (docs) and `canary-editor.lakeql.dev` (editor). Both hosts send `X-Robots-Tag: noindex, nofollow` (`headers` in the same `vercel.json` files), so search engines index only production.
- To get a preview for a pull request, add a label: `preview:docs`, `preview:editor`, or `preview` for both. `.github/workflows/vercel-preview.yml` then builds and deploys the selected apps, and tracks each app as a GitHub deployment (environment `preview-pr-<number>-<app>`) with the preview URL. Closing or merging the pull request removes the previews.
- Only add the label when a preview is actually needed, and avoid pushing many small commits to a labeled pull request.
