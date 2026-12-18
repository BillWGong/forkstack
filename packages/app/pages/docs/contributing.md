---
title: Contributing
description: Open a stack of PRs from your fork with the forkstack CLI.
---

# Contributing with forkstack

## Install

forkstack needs the [GitHub CLI](https://cli.github.com). Sign in to it first:

```sh
gh auth login
```

Install forkstack as a GitHub CLI extension, which needs no Node.js, and run it as `gh forkstack`:

```sh
gh extension install liangmiQwQ/gh-forkstack
```

Or install it from npm, and run it as `forkstack`:

```sh
npm install -g forkstack
```

Then sign in to forkstack once. It opens a link on forkstack.dev in your browser, where you sign in with the same GitHub account as `gh` and authorize the CLI. forkstack asks GitHub for access to your public repositories, to push rebases as you, including ones that update workflow files, and to add a push webhook to the forks you link.

```sh
forkstack login
```

forkstack expects your fork as the `origin` remote, and the upstream repository as the `upstream` remote. Without an `upstream` remote, it uses your fork's parent on GitHub. Pass `--fork <remote>` or `--upstream <remote>` to any command to use other remotes.

## Recommended agent skills

If you use a coding agent, we recommend the [`stacked-prs` skill](https://github.com/liangmiQwQ/forkstack/blob/main/skills/stacked-prs/SKILL.md). It helps your agent split a change into reviewable PRs, write a description for each one and apply review feedback to the right branch.

```sh
npx skills add liangmiQwQ/forkstack
```

## Build a stack

If you already have forkstack installed, check `forkstack submit --help` first. **Upgrade before previewing if `--dry-run` is missing.** Older versions can ignore the flag and push.

forkstack finds the stack from git history. Create each branch on top of the previous one, then preview the stack from any of its branches.

```sh
git switch -c refactor-parser main
# commit the first step
git switch -c parser-plugins
# commit the second step, which builds on the first
forkstack submit --dry-run
```

The preview shows the destination fork, upstream base, and branches from bottom to top. It tells you which PRs would open, which PR numbers would be reused, and whether the stack link would change. It can fetch the trunk and query GitHub and forkstack. It never pushes or changes PRs, stack links, or comments.

If you spot a temporary branch, pass `--exclude <branch>` for each branch to leave out. Use the same options for the preview and the submission, including any remote overrides and `--draft` to open new PRs as drafts.

## Write PR descriptions

Run `forkstack submit --edit` to open your Git editor once for all new PRs. Each section starts with a branch marker. Keep that line, edit the title on the next line, and explain what this layer changes and why in the Markdown below it.

```text
<!-- forkstack: refactor-parser -->
refactor: split the parser into modules

Separate tokenization from parsing so plugins can extend either stage.
Existing inputs produce the same output.

<!-- forkstack: parser-plugins -->
feat: load parser plugins

Let callers register a tokenizer for a custom file format.
The built-in tokenizer still handles other files.
```

forkstack suggests a title from the first commit unique to each branch. It fills the body with the upstream repository's PR template if there's a single template or a default `pull_request_template.md`. Plain `forkstack submit` uses the suggested titles and leaves new descriptions empty. Existing PR titles and descriptions stay as they are.

Save and close the editor to submit. To cancel, clear the file and save it or exit the editor with an error. A dry run skips the editor.

Scripts and coding agents can pass the same Markdown with `--body-file prs.md` or pipe it to `--body-file -`. Include one section per new PR. forkstack matches sections by branch name and checks them before pushing. You can check the file during a preview.

```sh
forkstack submit --dry-run --body-file prs.md
```

When the preview looks right, drop `--dry-run` to submit.

## What submit changes

`submit` pushes the selected branches to your fork with `--force-with-lease`, opens any missing upstream PRs, and links the stack.

forkstack links a stack only from a fork you have admin access to, such as one under your own GitHub account, since it adds a push webhook there to see your pushes.

Run `submit` again after adding a branch on top, or after changing any branch. `submit` refuses a single branch, unless it builds on the top PR of a stack you linked before, such as when the lower branches live on another machine.

## Keep it up to date

After changing a lower branch, or when `main` moves on, rebase the stack:

```sh
forkstack rebase
```

It rebases each branch onto the new head of the one below it, and the bottom open branch onto the latest trunk, then force-pushes the branches that differ from your fork. Branches whose PRs merged are skipped.

When a branch conflicts, resolve the conflicts, `git add` them, and run `forkstack rebase --continue`. Run `forkstack rebase --abort` to restore every branch as it was.

You don't need to rebase after a merge. When the bottom PR merges, forkstack rebases the rest on GitHub. You can also rebase from the [dashboard](/dashboard). Merged PRs stay in the stack, so its page and the comment on each PR keep showing the whole stack.

Once every PR has merged, the comments lose their action buttons and the stack moves to **History** on your dashboard. Choose **View** to open the public stack page and share its URL. The link stays the same and has no expiration date. Deleting the stack from History breaks the link and leaves the PRs and their comments on GitHub.

After forkstack rebases on GitHub, your local branches are behind. Bring them up to date:

```bash
forkstack sync
```

It pulls each branch from your fork and replays any commits you made locally on top. Then it rebases the stack like `forkstack rebase`, pushes the branches that differ from your fork, and deletes local branches for merged PRs unless they have unpushed commits. When a branch conflicts while pulling, resolve it, run `git rebase --continue`, then run `forkstack sync` again.

## Signed commits

A rebase on GitHub writes new commits, which drops their signatures. To keep them Verified, open [Settings](/settings/signing) and generate a signing key, then add its public key to your GitHub account as a [GPG key](https://github.com/settings/gpg/new). forkstack signs every later rebase of your stacks with it, including one a maintainer starts or one after a merge. Each commit keeps its author, and you become its committer, with the email you picked for the key. GitHub only verifies the signature when that email is verified on your account.

Without a key, automatic rebases pause when your stack has verified commits. You or a maintainer with edit access can confirm a single unsigned rebase. Rewritten commits lose their signatures. To skip confirmation and allow automatic rebases across all your stacks, enable **Allow unsigned rebases** in [Settings](/settings/signing).

If the base branch requires signed commits, add a signing key or run `forkstack rebase` locally with Git signing enabled.

forkstack keeps the private key encrypted on its server and never shows it. Delete it in Settings at any time, and remove it on GitHub too.

## Commands

| Command                                          | What it does                                                                            |
| ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `forkstack login`                                | Sign in to forkstack in the browser, once                                               |
| `forkstack submit`                               | Push every branch of the stack to your fork, open their upstream PRs and link the stack |
| `forkstack view`                                 | Show the stack with each PR's state, checks and review                                  |
| `forkstack checkout <pr-url \| pr-number \| id>` | Fetch every branch of a stack and check out the top one                                 |
| `forkstack rebase [--continue \| --abort]`       | Rebase the stack onto the latest trunk locally, then force-push it                      |
| `forkstack sync`                                 | Pull the stack from your fork, rebase local commits onto it, and push them              |
| `forkstack unstack`                              | Unlink the stack. Its PRs stay open                                                     |
| `forkstack up`, `down`, `top`, `bottom`, `trunk` | Move around the stack                                                                   |
| `forkstack switch`                               | Pick a branch of the stack to check out                                                 |

`checkout` creates or fast-forwards a local branch for each open PR in the stack. A local branch with commits that were never pushed is left as it is.
