import { planLayers } from '@forkstack/core/restack-plan'
import type { LayerPlan } from '@forkstack/core/restack-plan'
import { countMerged } from '@forkstack/core/stack-health'
import { define } from 'gunshi'
import c from 'picocolors'

import { COMMAND } from '../command.ts'
import { execInteractive } from '../exec.ts'
import { flattenLayer } from '../flatten.ts'
import { assertClean, currentBranch, git, isAncestor, readForkHead } from '../git.ts'
import { findLatestPr } from '../github.ts'
import { readLayerState } from '../layers.ts'
import { findLocalStack } from '../local-stack.ts'
import {
  clearRebaseState,
  isGitRebasing,
  readRebaseState,
  saveRebaseState
} from '../rebase-state.ts'
import type { RebaseState } from '../rebase-state.ts'
import { findRemotes, REMOTE_ARGS } from '../remotes.ts'
import type { Remotes } from '../remotes.ts'
import { findTrunk } from '../trunk.ts'
import type { Trunk } from '../trunk.ts'

export const rebase = define({
  name: 'rebase',
  description: 'Rebase the stack onto the latest trunk locally, then force-push it',
  args: {
    ...REMOTE_ARGS,
    continue: { type: 'boolean', description: 'Continue after resolving a conflict' },
    abort: { type: 'boolean', description: 'Undo the rebase and restore every branch' }
  },
  run: async ctx => {
    const state = await readRebaseState()
    if (ctx.values.continue || ctx.values.abort) {
      if (!state) {
        throw new Error('No forkstack rebase is in progress.')
      }
      await (ctx.values.abort ? abort(state) : resume(state))
      return
    }
    if (state) {
      throw new Error(
        `A forkstack rebase is in progress. Run \`${COMMAND} rebase --continue\` or \`--abort\`.`
      )
    }

    const remotes = await findRemotes(ctx.values)
    const merged = await restack(remotes, await findTrunk(remotes, { fetch: true }))
    for (const name of merged) {
      console.log(`${c.cyan(name)} was merged, and can be deleted.`)
    }
  }
})

// Rebases each layer onto the new head of the one below it, and the lowest open layer onto the latest trunk.
// Stops with the state saved when a layer conflicts, which `readRebaseState` tells callers. Returns the merged layers.
export async function restack(remotes: Remotes, trunk: Trunk): Promise<string[]> {
  // 1. Read the stack and find each layer's own commits, the same way the server does
  const branch = await currentBranch()
  await assertClean()

  const stack = await findLocalStack(trunk.oid, branch, remotes.forkRemote)
  const prs = await Promise.all(stack.map(layer => findLatestPr(remotes, layer.name)))
  // A branch without a PR still needs rebasing.
  const merged = countMerged(prs.map(pr => pr?.state ?? 'OPEN'))
  if (merged === null) {
    throw new Error(
      'The stack is broken: a PR was closed, or merged above an open one. Rebase it by hand.'
    )
  }

  // Keep the push leases across conflict resolution, even if an IDE fetches newer fork heads.
  const originals = await Promise.all(
    stack.slice(merged).map(async layer => ({
      ref: layer.name,
      oid: layer.headOid,
      pushedOid: await readForkHead(remotes.forkRemote, layer.name)
    }))
  )
  // A lease only detects pushes after the last fetch.
  // Refuse to discard fetched remote commits missing from the local stack.
  for (const { ref, oid, pushedOid } of originals) {
    if (pushedOid && !(await isAncestor(pushedOid, oid))) {
      throw new Error(
        `Your fork's copy of \`${ref}\` has commits missing locally. Run \`${COMMAND} sync\` before rebasing.`
      )
    }
  }

  const layers = await Promise.all(stack.map(layer => readLayerState(layer, trunk.oid)))
  const plans = planLayers(layers, merged)
  if ('ambiguous' in plans) {
    const merge = plans.merge ? `, because of merge ${plans.merge.slice(0, 7)}` : ''
    throw new Error(
      `Can't tell \`${stack[plans.ambiguous].name}\`'s own commits from its parent's${merge}. Rebase it by hand.`
    )
  }

  // 2. Flatten the layers that merged their parent or the trunk, before any branch moves
  const pending = await planPending(plans, branch)

  // 3. Replay the layers. The state is saved first, so a conflict can be continued or undone.
  await replay({
    branch,
    forkRemote: remotes.forkRemote,
    originals,
    pending,
    onto: trunk.oid
  })

  return stack.slice(0, merged).map(layer => layer.name)
}

// A flattened layer is rebased from the commits it merged, starting at its flat head.
async function planPending(plans: LayerPlan[], branch: string): Promise<RebaseState['pending']> {
  try {
    const pending: RebaseState['pending'] = []
    for (const plan of plans) {
      pending.push(
        plan.flatten
          ? { ref: plan.ref, ...(await flattenLayer(plan, plan.flatten)) }
          : { ref: plan.ref, baseOid: plan.baseOid }
      )
    }
    return pending
  } finally {
    await git('checkout', '--quiet', branch)
  }
}

// The user may have finished git's rebase by hand already, so `git rebase --continue` only runs while one is open.
async function resume(state: RebaseState) {
  if (
    (await isGitRebasing()) &&
    !(await execInteractive('git', ['rebase', '--continue'], { GIT_EDITOR: 'true' }))
  ) {
    stopAtConflict(state)
    return
  }

  const [layer, ...rest] = state.pending
  await replay({ ...state, pending: rest, onto: await git('rev-parse', layer.ref) })
}

// Rebases the first pending layer, then the rest on top of it.
async function replay(state: RebaseState): Promise<void> {
  const [layer, ...rest] = state.pending
  if (state.pending.length === 0) {
    await finish(state)
    return
  }

  await saveRebaseState(state)
  // A checked-out branch can't move, so HEAD is detached first.
  if (layer.flatHead) {
    await git('checkout', '--quiet', '--detach')
    await git('update-ref', `refs/heads/${layer.ref}`, layer.flatHead)
  }
  // A layer that sits on its target already keeps its commits, so it isn't pushed again.
  if (layer.baseOid !== state.onto) {
    const args = ['rebase', '--onto', state.onto, layer.baseOid, layer.ref]
    if (!(await execInteractive('git', args))) {
      stopAtConflict(state)
      return
    }
  }

  await replay({ ...state, pending: rest, onto: await git('rev-parse', layer.ref) })
}

async function finish(state: RebaseState) {
  await git('checkout', '--quiet', state.branch)
  await clearRebaseState()
  const refs = await findUnpushed(state.originals, state.forkRemote)
  if (refs.length === 0) {
    console.log('The stack is up to date already.')
    return
  }

  // Explicit leases must not change when a fetch updates the remote-tracking refs.
  await git(
    'push',
    '--quiet',
    ...refs.map(({ ref, pushedOid }) => `--force-with-lease=refs/heads/${ref}:${pushedOid}`),
    state.forkRemote,
    ...refs.map(({ ref }) => `refs/heads/${ref}:refs/heads/${ref}`)
  )
  console.log(c.green(`Pushed ${refs.map(({ ref }) => c.cyan(ref)).join(', ')} to your fork.`))
}

// Commits made on a layer without a rebase need pushing too. Branches not in the fork yet are left to `submit`, which also opens their PRs.
async function findUnpushed(originals: RebaseState['originals'], forkRemote: string) {
  const unpushed: { ref: string; pushedOid: string }[] = []
  for (const { ref, oid, pushedOid } of originals) {
    // Older saved rebases lack the fork head. Their original local head is a conservative lease.
    const pushed = pushedOid === undefined ? await readForkHead(forkRemote, ref) : pushedOid
    if (pushed && pushed !== (await git('rev-parse', ref))) {
      unpushed.push({ ref, pushedOid: pushedOid ?? oid })
    }
  }
  return unpushed
}

// Branches can't move while one of them is checked out, so HEAD is detached until they are restored.
async function abort(state: RebaseState) {
  if (await isGitRebasing()) {
    await git('rebase', '--abort')
  }

  await git('checkout', '--quiet', '--detach')
  for (const original of state.originals) {
    await git('update-ref', `refs/heads/${original.ref}`, original.oid)
  }
  await git('checkout', '--quiet', state.branch)
  await clearRebaseState()
  console.log('Restored every branch of the stack.')
}

function stopAtConflict(state: RebaseState) {
  console.error(
    c.red(
      `\nResolve the conflicts in \`${state.pending[0].ref}\` and \`git add\` them, then run \`${COMMAND} rebase --continue\`. Run \`${COMMAND} rebase --abort\` to undo.`
    )
  )
  process.exitCode = 1
}
