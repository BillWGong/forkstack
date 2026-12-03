import type { PullRequest } from '@forkstack/core/discovery'
import { findLayersBelow } from '@forkstack/core/restack-plan'

import { fetchRestackState } from './github.ts'
import { requirePushHook } from './push-hook.ts'
import { needsRestack, queueRestack } from './restack-job.ts'
import { saveMembers, searchLinkCandidates } from './stack-link.ts'
import type { StackUpdate } from './stack-link.ts'
import { listStacks } from './stack.ts'
import type { StoredStack } from './stack.ts'

export interface DashboardUpdate extends StackUpdate {
  /** `rebase` when a PR got a push and the PRs above it still hold its old commits. */
  kind: 'update' | 'rebase'
}

/** The saved stacks whose PRs changed on GitHub. */
export async function findStackUpdates(
  token: string,
  saved: StoredStack[]
): Promise<DashboardUpdate[]> {
  if (saved.every(stack => stack.archivedAt)) {
    return []
  }

  const candidates = await searchLinkCandidates(token, saved)
  const updates = candidates.map(candidate => candidate.update).filter(update => update !== null)
  return Promise.all(updates.map(update => toDashboardUpdate(token, update, updates)))
}

async function toDashboardUpdate(
  token: string,
  update: StackUpdate,
  updates: StackUpdate[]
): Promise<DashboardUpdate> {
  // A split stack has an update per part, and keeping a PR in one part would take it from the other.
  const split = updates.some(other => other !== update && other.stackId === update.stackId)
  return split ? { ...update, kind: 'update' } : keepLayersBelow(token, update)
}

// After a push to the bottom PR, the PRs above miss its new commits, so GitHub shows them as a stack without it.
async function keepLayersBelow(token: string, update: StackUpdate): Promise<DashboardUpdate> {
  const bottom = update.layers.findIndex(layer => layer.pr.id === update.prIds[0])
  const removed = update.layers
    .slice(0, bottom)
    .filter(({ pr, change }) => change === 'removed' && pr.state === 'OPEN')
    .map(layer => layer.pr.id)
  if (removed.length === 0) {
    return { ...update, kind: 'update' }
  }

  const state = await fetchRestackState(token, [...removed, update.prIds[0]])
  const below = state
    ? findLayersBelow(state.layers.slice(0, -1), state.layers.at(-1)!).map(layer => layer.prId)
    : []
  if (below.length === 0) {
    return { ...update, kind: 'update' }
  }

  const layers = update.layers.map(layer =>
    below.includes(layer.pr.id) ? { ...layer, change: 'kept' as const } : layer
  )
  return { ...update, kind: 'rebase', layers }
}

// Returns `false` when GitHub no longer shows the update the user confirmed.
export async function rebaseAndUpdateStack(
  userId: string,
  token: string,
  confirmed: { stackId: string; prIds: string[] },
  origin: string
): Promise<boolean> {
  const saved = await listStacks(userId)
  const stack = saved.find(stack => stack.id === confirmed.stackId)
  const update = (await findStackUpdates(token, saved)).find(
    update =>
      update.kind === 'rebase' &&
      update.stackId === confirmed.stackId &&
      update.prIds.join(',') === confirmed.prIds.join(',')
  )
  if (!stack || !update) {
    return false
  }

  await requirePushHook(userId, stack.repo.headRepo, origin)

  // Checked before saving, so a stack forkstack can't rebase stays as it is.
  const members = membersAfter(update)
  const rebase = await needsRestack({ ...stack, prs: members }, false)
  // Saved before the rebase, which runs later and reads the stack's PRs, so a PR that joins is rebased too.
  await saveMembers(userId, stack, members)
  if (rebase) {
    await queueRestack(stack.id, false)
  }
  return true
}

function membersAfter(update: StackUpdate): PullRequest[] {
  return update.layers.filter(layer => layer.change !== 'removed').map(layer => layer.pr)
}
