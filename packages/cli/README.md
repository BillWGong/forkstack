# forkstack

The CLI of [forkstack](https://forkstack.dev), for stacked pull requests from a fork to its upstream repository.

It needs the [GitHub CLI](https://cli.github.com). Sign in with `gh auth login`, then run `forkstack login` once. It opens, and prints, a link where you sign in on [forkstack.dev](https://forkstack.dev) with the same GitHub account, and the CLI saves a forkstack token for its calls to forkstack. Over SSH, open the link on any device. In CI, set `FORKSTACK_TOKEN` instead. If you already used forkstack, upgrade the CLI first, then log in again.

```bash
npm install -g forkstack
```

Or install it as a GitHub CLI extension, which needs no Node.js, and run it as `gh forkstack`:

```bash
gh extension install liangmiQwQ/gh-forkstack
```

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

The stack is read from git: each branch builds on the one below it. Nothing is stored locally.

Your fork is the `origin` remote, and the upstream repository is the `upstream` remote, or your fork's parent on GitHub. Pass `--fork <remote>` or `--upstream <remote>` to use other remotes.

## Submit a stack

Check that `forkstack submit --help` lists `--dry-run` first. Older versions can ignore the flag and push.

Run `forkstack submit --dry-run` to check the destination, branch order, new and existing PRs, and stack link before pushing. Use the same options you plan to submit with, such as `--draft` or `--exclude <branch>`.

Run `forkstack submit --edit` to write all new PRs in one editor session. For scripts and agents, `forkstack submit --body-file prs.md` reads the same [Markdown format](https://forkstack.dev/docs/contributing#write-pr-descriptions). Use `-` to read from standard input.

Plain `forkstack submit` uses each branch's first unique commit subject as the title and leaves the description empty. All three modes preserve titles and descriptions on existing PRs.
