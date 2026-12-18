import { discoverStacks } from '@forkstack/core/discovery'
import type { PullRequest } from '@forkstack/core/discovery'
import { diffMembers, nextMembers } from '@forkstack/core/members'
import type { LayerChange } from '@forkstack/core/members'
import { HTTPException } from 'hono/http-exception'
import { env } from 'void/env'

import { keepBranchesForRecovery } from './extras-settings.ts'
import { requireForkAdmin } from './fork-admin.ts'
import { withGithubSignIn } from './github-sign-in.ts'
import { fetchPrs, searchOpenPrs } from './github.ts'
import { requirePushHook } from './push-hook.ts'
import { addCachedSavedPrs } from './stack-cache.ts'
import { markPrs, syncMarkers, unmarkPrs } from './stack-markers.ts'
import { clearStackStatus } from './stack-status.ts'
import { createStack, deleteStack, listStacks, removePrs, replaceStackPrs } from './stack.ts'
import type { StoredStack } from './stack.ts'

// Shared by the "Find stacks" page and the CLI's API, so both save stacks the same way.
// Returns the stack's ID, or `null` when GitHub doesn't show these PRs as a stack, in this order.
// Changing the PRs of a stack that is already saved keeps that stack's ID.
// `token` is the user's stored GitHub grant, for the CLI too, so the checks see the access the user granted forkstack.
// `origin` is this deployment's, where the fork's push webhook delivers.
export async function linkStack(
  userId: string,
  token: string,
  prIds: string[],
  origin: string
): Promise<string | null> {
  // The stack is found again from GitHub, so only the user's own PRs are saved, in the order their commits show.
  const [prs, saved] = await Promise.all([
    withGithubSignIn(searchOpenPrs(token)),
    listStacks(userId)
  ])
  const stack = discoverStacks(prs).find(
    stack => stack.map(pr => pr.id).join(',') === prIds.join(',')
  )
  const fork = stack?.[0].headRepo
  if (!stack || !fork) {
    return null
  }

  // Checked on every binding, even with a hook in place, and before anything is saved or posted, so a failed setup leaves the stack unbound.
  await withGithubSignIn(requireForkAdmin(token, fork))
  await requirePushHook(userId, fork, origin)

  const match = matchSaved(stack, saved)
  switch (match.kind) {
    case 'new': {
      return addStack(userId, stack)
    }
    case 'update': {
      return updateStack(userId, token, match.existing, stack)
    }
    // The PRs are in several saved stacks, or in an archived one.
    default: {
      return null
    }
  }
}

export interface LinkCandidate {
  /** The stack as GitHub shows it, bottom to top. */
  prs: PullRequest[]
  /** What linking changes in the saved stack that shares these PRs, or `null` for a new stack. */
  update: StackUpdate | null
}

export interface StackUpdate {
  stackId: string
  /** The stack as GitHub shows it, which linking sends to update the saved one. */
  prIds: string[]
  /** The stack's PRs before and after the update, bottom to top. */
  layers: LayerChange[]
}

// The stacks a user can link: new ones, and saved ones whose PRs changed on GitHub, such as a new PR on top.
// Saved stacks that already match GitHub are left out, since linking them changes nothing.
export async function findLinkCandidates(
  token: string,
  stacks: PullRequest[][],
  saved: StoredStack[]
): Promise<LinkCandidate[]> {
  const matches = stacks.map(stack => matchSaved(stack, saved))
  // One request reads the saved PRs of every possible update, since merged PRs are not in the search.
  const savedPrs = await fetchPrs(
    token,
    matches.flatMap(match => (match.kind === 'update' ? match.existing.prs.map(pr => pr.id) : []))
  )

  const candidates: LinkCandidate[] = []
  for (const [index, stack] of stacks.entries()) {
    const match = matches[index]
    switch (match.kind) {
      case 'new': {
        candidates.push({ prs: stack, update: null })
        break
      }
      case 'update': {
        const before = savedPrs.filter(pr => match.existing.prs.some(saved => saved.id === pr.id))
        const members = nextMembers(before, stack)
        if (!sameIds(match.existing.prs, members)) {
          candidates.push({
            prs: stack,
            update: {
              stackId: match.existing.id,
              prIds: stack.map(pr => pr.id),
              layers: diffMembers(before, members)
            }
          })
        }
        break
      }
      // `linkStack` refuses these PRs, so they are not offered.
      case 'conflict': {
        break
      }
    }
  }
  return candidates
}

type SavedMatch = { kind: 'new' } | { kind: 'update'; existing: StoredStack } | { kind: 'conflict' }

// A PR can only be in one stack, so a stack GitHub shows updates the saved stack it shares PRs with.
// Two saved stacks claiming these PRs is left for the user to sort out.
// An archived stack is a finished record, so a new group of PRs does not reopen it.
function matchSaved(stack: PullRequest[], saved: StoredStack[]): SavedMatch {
  const overlapping = saved.filter(existing => sharesPr(existing, stack))
  if (overlapping.length === 0) {
    return { kind: 'new' }
  }
  if (overlapping.length > 1 || overlapping[0].archivedAt) {
    return { kind: 'conflict' }
  }
  return { kind: 'update', existing: overlapping[0] }
}

// The database is saved first, since it is the source of truth, then the markers go on GitHub.
async function addStack(userId: string, stack: PullRequest[]): Promise<string> {
  const id = await createStack(userId, stack)
  await markPrs(stack, id)
  // The dashboard renders the new stack from the cache before GitHub answers.
  await addCachedSavedPrs(userId, stack)
  return id
}

async function updateStack(
  userId: string,
  token: string,
  existing: StoredStack,
  stack: PullRequest[]
): Promise<string> {
  const saved = await withGithubSignIn(
    fetchPrs(
      token,
      existing.prs.map(pr => pr.id)
    )
  )
  await saveMembers(userId, existing, nextMembers(saved, stack))
  return existing.id
}

export async function saveMembers(
  userId: string,
  existing: StoredStack,
  members: PullRequest[]
): Promise<void> {
  if (sameIds(existing.prs, members)) {
    return
  }

  const nextIds = new Set(members.map(pr => pr.id))
  const removed = existing.prs.filter(pr => !nextIds.has(pr.id))
  // Removing a layer removes the dependency evidence Extras uses before deleting its branch.
  await keepBranchesForRecovery(
    userId,
    removed.map(pr => pr.id)
  )
  // The row is updated, not deleted, so a failed marker write still leaves the original URL working.
  // Comments on PRs that stay are edited in place, so they keep their spot in each PR's timeline.
  if (!(await replaceStackPrs(existing, members))) {
    throw new HTTPException(409, { message: 'This stack changed. Reload and retry.' })
  }
  await clearStackStatus(existing.id)
  await unmarkPrs(removed)
  await markPrs(members, existing.id)
  await addCachedSavedPrs(userId, members)
}

function sameIds(a: { id: string }[], b: { id: string }[]) {
  return a.map(pr => pr.id).join(',') === b.map(pr => pr.id).join(',')
}

function sharesPr(existing: StoredStack, stack: PullRequest[]) {
  const ids = new Set(stack.map(pr => pr.id))
  return existing.prs.some(pr => ids.has(pr.id))
}

// An archived stack's comments no longer link to forkstack, so they stay on the PRs as a record of the stack.
export async function unlinkStack(stack: StoredStack): Promise<void> {
  await keepBranchesForRecovery(
    stack.userId,
    stack.prs.map(pr => pr.id)
  )
  await deleteStack(stack.id)
  await clearStackStatus(stack.id)
  if (!stack.archivedAt) {
    await unmarkPrs(stack.prs)
  }
}

// A stack needs two PRs, so when fewer would be left, the whole stack is unlinked.
export async function unlinkPrs(stack: StoredStack, prIds: string[]): Promise<void> {
  const gone = stack.prs.filter(pr => prIds.includes(pr.id))
  const rest = stack.prs.filter(pr => !prIds.includes(pr.id))
  if (rest.length < 2) {
    await unlinkStack(stack)
    return
  }

  await keepBranchesForRecovery(
    stack.userId,
    gone.map(pr => pr.id)
  )
  const removed = await removePrs(
    stack.id,
    gone.map(pr => pr.id)
  )
  if (!removed) {
    throw new HTTPException(409, { message: 'This stack changed. Reload and retry.' })
  }
  await clearStackStatus(stack.id)
  await unmarkPrs(gone)

  // Each remaining comment lists the whole stack, so they are rewritten without the removed PRs.
  const prs = await fetchPrs(
    env.GITHUB_BOT_TOKEN,
    rest.map(pr => pr.id)
  )
  await syncMarkers(stack.id, prs)
}

// The cache fills the first screen before the saved PRs are read, so it only shows stacks that share no PR with a saved stack.
export function excludeSaved(stacks: PullRequest[][], saved: StoredStack[]): PullRequest[][] {
  const savedIds = new Set(saved.flatMap(stack => stack.prs.map(pr => pr.id)))
  return stacks.filter(stack => !stack.some(pr => savedIds.has(pr.id)))
}
