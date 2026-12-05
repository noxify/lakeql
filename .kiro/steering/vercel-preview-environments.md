---
inclusion: manual
---

# Cleaning up stale Vercel preview environments

Use this when the user asks to clean up GitHub environments left behind by Vercel previews, or when Settings → Environments lists many `preview-pr-*` entries.

## Background

`.github/workflows/vercel-preview.yml` tracks each preview as a GitHub deployment in an environment named `preview-pr-<number>-<app>`. When the pull request closes, the cleanup job deletes the Vercel deployments and marks the GitHub deployments `inactive`. It cannot delete the environment itself: that needs repository administration rights, which the workflow's `GITHUB_TOKEN` does not have. The empty environments therefore pile up and have to be removed locally with a `gh` login that has admin access to the repository.

## Rules

- Only delete environments named `preview-pr-<number>-<app>`. Never touch `Preview`, `Production`, or other environments (the Vercel integration owns those).
- Only delete the environment of a pull request that is not open anymore. Skip open pull requests, their previews are still in use.
- Deleting an environment also deletes its deployment history. It cannot be undone. Show the dry-run list to the user and wait for their confirmation before deleting.
- Use the `gh` CLI. Do not print or store tokens.

## Dry run

Lists the environments that would be deleted and the state of their pull request:

```bash
gh api "repos/{owner}/{repo}/environments" --paginate --jq '.environments[].name' \
  | grep -E '^preview-pr-[0-9]+-' \
  | while read -r env; do
      number="$(echo "$env" | sed -E 's/^preview-pr-([0-9]+)-.*/\1/')"
      state="$(gh pr view "$number" --json state --jq .state)"
      echo "$env  PR #$number  $state"
    done
```

## Delete

Run after the user confirmed the list. It deletes only environments whose pull request is not `OPEN`:

```bash
gh api "repos/{owner}/{repo}/environments" --paginate --jq '.environments[].name' \
  | grep -E '^preview-pr-[0-9]+-' \
  | while read -r env; do
      number="$(echo "$env" | sed -E 's/^preview-pr-([0-9]+)-.*/\1/')"
      state="$(gh pr view "$number" --json state --jq .state)"
      if [ "$state" != "OPEN" ]; then
        gh api -X DELETE "repos/{owner}/{repo}/environments/$env" && echo "deleted $env"
      fi
    done
```

`{owner}` and `{repo}` are filled in by `gh` from the current repository.

## Verify

```bash
gh api "repos/{owner}/{repo}/environments" --jq '.environments[].name'
```

Only the environments of open pull requests and the ones owned by the Vercel integration should remain.
