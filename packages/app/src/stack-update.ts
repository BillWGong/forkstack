import { discoverStacks } from '@forkstack/core/discovery'
import type { LayerChange } from '@forkstack/core/members'
import { findLayersBelow } from '@forkstack/core/restack-plan'

import { keepAdminStacks } from './fork-admin.ts'
import { isRejectedGithubGrant } from './github-sign-in.ts'
import { fetchRestackState, searchOpenPrs } from './github.ts'
import type { RestackState } from './github.ts'
import { requirePushHook } from './push-hook.ts'
import { needsRestack, queueRestack } from './restack-job.ts'
import { findLinkCandidates, saveMembers } from './stack-link.ts'
import type { LinkCandidate, StackUpdate } from './stack-link.ts'
import { membersAfter } from './stack-members.ts'
import { listStacks } from './stack.ts'
import type { StoredStack } from './stack.ts'

export interface CheckedCandidate extends LinkCandidate {
  update: CheckedUpdate | null
}

export type CheckedUpdate = ConfirmableUpdate | UnreadableUpdate

export interface ConfirmableUpdate extends StackUpdate {
  /** `rebase` when a PR got a push and the PRs above it still hold its old commits. */
  kind: 'update' | 'rebase'
}

// No page offers this update, since forkstack can't tell whether the lower PRs left the stack or only need a rebase.
interface UnreadableUpdate extends StackUpdate {
  kind: 'unreadable'
}

/** The saved stacks whose PRs changed on GitHub. */
export async function findStackUpdates(
  token: string,
  saved: StoredStack[]
): Promise<ConfirmableUpdate[]> {
  if (saved.every(stack => stack.archivedAt)) {
    return []
  }

  const candidates = await searchLinkCandidates(token, saved)
  return candidates
    .map(candidate => candidate.update)
    .filter(update => update !== null && update.kind !== 'unreadable')
}

// Reads the user's open PRs from GitHub. Only stacks in forks the user administers can be linked, so the others are left out.
export async function searchLinkCandidates(
  token: string,
  saved: StoredStack[]
): Promise<CheckedCandidate[]> {
  const stacks = discoverStacks(await searchOpenPrs(token))
  const candidates = await findLinkCandidates(token, await keepAdminStacks(token, stacks), saved)
  const updates = candidates.map(candidate => candidate.update).filter(update => update !== null)
  return Promise.all(
    candidates.map(async ({ prs, update }) => ({
      prs,
      update: update && (await checkUpdate(token, update, updates))
    }))
  )
}

async function checkUpdate(
  token: string,
  update: StackUpdate,
  updates: StackUpdate[]
): Promise<CheckedUpdate> {
  // A split stack has an update per part, and keeping a PR in one part would take it from the other.
  const split = updates.some(other => other !== update && other.stackId === update.stackId)
  return split ? { ...update, kind: 'update' } : keepLayersBelow(token, update)
}

// After a push to the bottom PR, the PRs above miss its new commits, so GitHub shows them as a stack without it.
async function keepLayersBelow(token: string, update: StackUpdate): Promise<CheckedUpdate> {
  const bottom = update.layers.findIndex(layer => layer.pr.id === update.prIds[0])
  const removed = update.layers
    .slice(0, bottom)
    .filter(({ pr, change }) => change === 'removed' && pr.state === 'OPEN')
    .map(layer => layer.pr.id)
  if (removed.length === 0) {
    return { ...update, kind: 'update' }
  }

  const state = await readRestackState(token, [...removed, update.prIds[0]])
  if (!state) {
    return { ...update, kind: 'unreadable', layers: keepLayers(update.layers, removed) }
  }

  const below = findLayersBelow(state.layers.slice(0, -1), state.layers.at(-1)!)
  if (below.length === 0) {
    return { ...update, kind: 'update' }
  }

  const belowIds = below.map(layer => layer.prId)
  return { ...update, kind: 'rebase', layers: keepLayers(update.layers, belowIds) }
}

// One stack that can't be checked must not break the others on the page.
async function readRestackState(token: string, ids: string[]): Promise<RestackState | null> {
  try {
    return await fetchRestackState(token, ids)
  } catch (error) {
    if (isRejectedGithubGrant(error)) {
      throw error
    }
    // oxlint-disable-next-line no-console -- record failed checks in the Worker log
    console.error('Could not check the stack update', ids, error)
    return null
  }
}

function keepLayers(layers: LayerChange[], ids: string[]): LayerChange[] {
  return layers.map(layer => (ids.includes(layer.pr.id) ? { ...layer, change: 'kept' } : layer))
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
