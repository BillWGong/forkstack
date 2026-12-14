import { setTimeout } from 'node:timers/promises'

import type { PullRequest } from '@forkstack/core/discovery'
import { define } from 'gunshi'
import c from 'picocolors'

import { createStack, getStack, listStacks } from '../api.ts'
import type { ApiError, StackSummary } from '../api.ts'
import { COMMAND } from '../command.ts'
import { currentBranch, git } from '../git.ts'
import { createPr, findOpenPr } from '../github.ts'
import { findLocalStack } from '../local-stack.ts'
import type { LocalBranch } from '../local-stack.ts'
import { readDescriptions } from '../pr-descriptions.ts'
import { findRemotes, REMOTE_ARGS } from '../remotes.ts'
import type { Remotes } from '../remotes.ts'
import { findTrunk } from '../trunk.ts'

// GitHub's search finds a new PR a few seconds after it opens, and the server finds stacks through the search.
const SEARCH_RETRIES = 6
const SEARCH_DELAY_MS = 5000

export const submit = define({
  name: 'submit',
  description: 'Push every branch in the stack to your fork, open their PRs and link the stack',
  args: {
    ...REMOTE_ARGS,
    'dry-run': { type: 'boolean', description: 'Preview the push, pull requests and stack link' },
    'body-file': {
      type: 'string',
      description: 'Read new PR titles and descriptions from Markdown (use - for stdin)'
    },
    draft: { type: 'boolean', description: 'Open new PRs as drafts' },
    exclude: {
      type: 'string',
      multiple: true,
      description: 'Leave a local branch out of the stack. Repeat to leave out more than one.'
    }
  },
  run: async ctx => {
    const remotes = await findRemotes(ctx.values)
    const plan = await planSubmission(remotes, ctx.values)
    if (ctx.values['dry-run']) {
      preview(remotes, plan)
      return
    }

    const names = plan.layers.map(layer => layer.name)
    await git('push', '--quiet', '--force-with-lease', remotes.forkRemote, ...names)
    console.log(`Pushed ${names.map(name => c.cyan(name)).join(', ')} to ${remotes.fork}`)

    const prIds = plan.below.map(pr => pr.id)
    for (const layer of plan.layers) {
      const pr = layer.existing ?? (await createPr(remotes, plan.base, layer.name, layer.content))
      prIds.push(pr.id)
      console.log(`${layer.existing ? 'Updated' : 'Opened'} #${pr.number} ${c.dim(pr.url)}`)
    }

    if (plan.unchanged) {
      console.log('The stack is linked on forkstack already.')
      return
    }
    await linkStack(
      prIds,
      plan.layers.some(layer => !layer.existing),
      plan.linked?.id
    )
  }
})

async function planSubmission(
  remotes: Remotes,
  options: { exclude?: string[]; draft?: boolean; 'body-file'?: string }
) {
  const trunk = await findTrunk(remotes, { fetch: true })
  const stack = await findLocalStack(trunk.oid, await currentBranch(), remotes.forkRemote, options)
  const stacks = await listStacks()
  const below = stack.length > 1 ? [] : await findRecordedStackBelow(stack[0], stacks)
  const file = options['body-file']
  const descriptions =
    file === undefined
      ? null
      : await readDescriptions(
          file,
          stack.map(branch => branch.name)
        )
  const layers = await Promise.all(
    stack.map(async (branch, index) => {
      const name = branch.name
      const existing = await findOpenPr(remotes, name)
      if (existing) {
        return { name, existing }
      }

      const parent = index > 0 ? stack[index - 1] : below.at(-1)
      const description = descriptions
        ? descriptions.get(name)
        : await defaultDescription(branch, parent)
      if (!description) {
        throw new Error(`Missing \`<!-- forkstack: ${name} -->\` for the new PR.`)
      }
      const content = { ...description, draft: options.draft ?? false }
      return { name, existing, content }
    })
  )

  // Keep a slot for each new PR so adding a layer always counts as an update.
  const ids = [...below.map(pr => pr.id), ...layers.map(layer => layer.existing?.id)]
  const linked = stacks.find(stack => stack.prIds.some(id => ids.includes(id)))
  const unchanged =
    linked?.prIds.length === ids.length && linked.prIds.every((id, i) => id === ids[i])
  return { base: trunk.branch, below, layers, linked, unchanged }
}

async function defaultDescription(branch: LocalBranch, parent?: Pick<LocalBranch, 'commits'>) {
  const own = branch.commits.filter(oid => !parent?.commits.includes(oid))
  const message = await git('show', '--no-patch', '--format=%B', own.at(-1)!)
  return { title: message.split('\n', 1)[0] || branch.name, body: '' }
}

function preview(remotes: Remotes, plan: Awaited<ReturnType<typeof planSubmission>>) {
  console.log(`Would push to ${remotes.fork} and target ${remotes.upstream}:${plan.base}`)
  for (const pr of plan.below) {
    console.log(`  ${pr.headRef} — keep #${pr.number} (already on GitHub)`)
  }
  for (const layer of plan.layers) {
    const action = layer.existing
      ? `use #${layer.existing.number}`
      : `open ${layer.content.draft ? 'draft ' : ''}PR: ${layer.content.title}`
    console.log(`  ${c.cyan(layer.name)} — ${action}`)
  }
  if (plan.unchanged) {
    console.log('The stack is linked on forkstack already.')
  } else {
    console.log(plan.linked ? 'Would update the stack link.' : 'Would create a stack link.')
  }
}

// A single branch is no stack, unless it adds a layer on top of a stack forkstack recorded whose lower branches aren't checked out here.
async function findRecordedStackBelow(
  branch: LocalBranch,
  summaries: StackSummary[]
): Promise<PullRequest[]> {
  const stacks = await Promise.all(summaries.map(summary => getStack(summary.id)))
  const below = stacks.find(stack => {
    const top = stack.prs.at(-1)!
    return top.headOid !== branch.headOid && branch.commits.includes(top.headOid)
  })
  if (!below) {
    throw new Error(
      `\`${branch.name}\` has no branch above or below it, so it is not a stack. Create the next branch on top of it, or run \`${COMMAND} checkout\` to get the rest of its stack.`
    )
  }
  return below.prs
}

// A PR is in at most one stack. Adding a branch updates that stack in place, so its URL stays the same.
// The previous stack is not deleted first: if linking the new PR fails, the PRs that were already linked stay linked.
async function linkStack(prIds: string[], opened: boolean, linkedId?: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      const id = await createStack(prIds)
      const updated = linkedId === id
      console.log(
        c.green(updated ? 'Updated the stack on forkstack.' : 'Linked the stack on forkstack.')
      )
      return
    } catch (error) {
      if (!opened || attempt === SEARCH_RETRIES || (error as ApiError).status !== 409) {
        throw error
      }
      await setTimeout(SEARCH_DELAY_MS)
    }
  }
}
