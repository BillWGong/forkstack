import type { PullRequest } from '@forkstack/core/discovery'
import { findReviewBase } from '@forkstack/core/review'
import { env } from 'void/env'
import { kv } from 'void/kv'

import { fetchDiffSize, fetchPrsWithCounts } from './github.ts'
import type { CountedPr, DiffSize } from './github.ts'
import { applySigningSettings, readRebaseOptions } from './restack.ts'
import type { CachedRebaseOptions, RebaseOptions } from './restack.ts'
import { getStack } from './stack.ts'
import type { StoredStack } from './stack.ts'

const STATUS_SECONDS = 60
// Pushes invalidate the snapshot. Recheck periodically in case a webhook is missed.
const BUTTON_SECONDS = 15 * 60
// Two fixed commits always have the same diff. Expire old ranges to reclaim space after rebases.
const RANGE_SECONDS = 30 * 24 * 60 * 60

const prsByStack = kv.map<{ prs: CountedPr[]; fetchedAt: number }>('stack-snapshots')
const optionsByStack = kv.map<CachedRebaseOptions>('rebase-options-v2')
const sizesByRange = kv.map<DiffSize>('diff-sizes')

// Pages and review redirects need fresh status even when no one pushed.
export function fetchStackPrs(stackId: string): Promise<PullRequest[] | null> {
  return readStackPrs(stackId, STATUS_SECONDS)
}

async function cachedPrs(stackId: string, maxAgeSeconds: number) {
  const cached = await prsByStack.get(stackId)
  return cached && Date.now() - cached.fetchedAt < maxAgeSeconds * 1000 ? cached.prs : null
}

// The page and its image must agree on membership, even while a KV invalidation propagates.
export async function loadStackView(stackId: string) {
  const [stack, cached] = await Promise.all([getStack(stackId), cachedPrs(stackId, STATUS_SECONDS)])
  if (!stack) {
    return null
  }

  const current =
    cached &&
    cached.length === stack.prs.length &&
    cached.every(
      (pr, i) => pr.id === stack.prs[i].id && (!stack.archivedAt || pr.state === 'MERGED')
    )
  const ready = current ? cached : null
  const prs = ready ? Promise.resolve(ready) : refreshStackPrs(stackId, stack.prs)
  return { stack, ready, prs }
}

async function readStackPrs(stackId: string, maxAgeSeconds: number): Promise<CountedPr[] | null> {
  const cached = await cachedPrs(stackId, maxAgeSeconds)
  if (cached) {
    return cached
  }

  const stack = await getStack(stackId)
  return stack ? refreshStackPrs(stackId, stack.prs) : null
}

async function refreshStackPrs(stackId: string, members: StoredStack['prs']) {
  const prs = await fetchPrsWithCounts(
    env.GITHUB_BOT_TOKEN,
    members.map(pr => pr.id)
  )
  await prsByStack.put(stackId, { prs, fetchedAt: Date.now() }, { ttl: BUTTON_SECONDS })
  return prs
}

// Only for showing the state: starting a rebase reads GitHub again, since a cached state may be a minute old.
export async function fetchRebaseOptions(stack: StoredStack): Promise<RebaseOptions> {
  const options = await readThrough(optionsByStack, stack.id, STATUS_SECONDS, () =>
    readRebaseOptions(stack.prs.map(pr => pr.id))
  )
  return applySigningSettings(options, stack.userId)
}

export async function fetchOwnDiffSize(stackId: string, prId: string): Promise<DiffSize | null> {
  const stack = await readStackPrs(stackId, BUTTON_SECONDS)
  const pr = stack?.find(pr => pr.id === prId)
  if (!stack || !pr) {
    return null
  }

  const base = findReviewBase(stack, prId)
  if (!base) {
    // The whole PR can change as upstream moves, even if its head stays the same.
    return { additions: pr.additions, deletions: pr.deletions, partial: false }
  }

  return readThrough(sizesByRange, `${base}..${pr.headOid}`, RANGE_SECONDS, () =>
    fetchDiffSize(env.GITHUB_BOT_TOKEN, pr, base)
  )
}

// Pushes, rebases and membership changes can all change which commits belong to a PR.
export async function clearStackStatus(stackId: string): Promise<void> {
  await Promise.all([prsByStack.delete(stackId), optionsByStack.delete(stackId)])
}

// `null` means there is nothing to read, so it is not cached.
async function readThrough<T>(
  map: ReturnType<typeof kv.map<NonNullable<T>>>,
  key: string,
  ttl: number,
  load: () => Promise<T>
): Promise<T> {
  const cached = await map.get(key)
  if (cached) {
    return cached
  }

  const value = await load()
  if (value !== null && value !== undefined) {
    await map.put(key, value, { ttl })
  }
  return value
}
