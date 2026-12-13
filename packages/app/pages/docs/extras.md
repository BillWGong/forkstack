---
title: Extra Tools
description: Clean up merged PR branches and fast-forward your fork's default branch after upstream merges.
---

# Extra Tools

Extras are optional tools that are unrelated to managing a stack. Configure them in [Settings → Extras](/settings/extras), for any fork you can push to. A linked stack is not required.

Both tools are off by default and have independent switches for each fork. They apply to standalone and stacked PRs from that fork. forkstack checks merged PRs hourly; this is separate from the faster notifications that trigger automatic stack restacks.

Newly enabled tools only process PRs merged after they are enabled. Closing a PR without merging does nothing.

## Delete the merged PR's branch

This removes the PR's source branch from your fork only when it is safe:

- The PR was actually merged.
- The branch still points to the head commit at merge time.
- It is not the default branch or a protected branch.
- No other open PR uses it as a head or base branch.
- For a stacked PR, every dependent restack above it has completed successfully and those layers have not moved since.

A failed or incomplete restack keeps the branch so it can be used for recovery. New commits on the branch also keep it. If the branch was already deleted, forkstack treats that as done and `forkstack sync` can use the merged PR's head SHA when checking your local branch.

## Sync the default branch with upstream

This fast-forwards the fork's own default branch after an upstream PR from that fork merges. It uses the default branch names reported by GitHub, so a branch called `develop` or `trunk` works too. If the upstream default branch has not moved, there is nothing to update.

forkstack never force-pushes or resets the default branch. If the fork has commits upstream does not have, its history has diverged, or the branch changes concurrently, it is left untouched. This option is independent of branch deletion.
