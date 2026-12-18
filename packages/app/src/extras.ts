import { RequestError } from '@octokit/request-error'
import { queues } from 'void/queues'

import { readGithubToken } from './account.ts'
import type { ExtrasPrSnapshot } from './extras-github.ts'
import {
  deleteBranchAtOid,
  fetchExtrasPr,
  isRefUpdateRejected,
  isUnavailableGrant,
  searchMergedPrs
} from './extras-github.ts'
import { decideBranchSafety, pendingActions, restackSucceeded } from './extras-policy.ts'
import {
  findExtrasFork,
  getExtrasPr,
  listEnabledExtrasForks,
  listExtrasUserIds,
  listPendingExtrasPrs,
  markExtrasScan,
  markExtrasHandled,
  findStackIdsForPr,
  readRestackDependency,
  saveMergedHead,
  recordMergedPr
} from './extras-settings.ts'
import type { ExtrasFork, ExtrasPr } from './extras-settings.ts'
import { canWrite, fetchPrs } from './github.ts'
import { getStack } from './stack.ts'

const SCAN_OVERLAP_MS = 24 * 60 * 60 * 1000

function scanStart(fork: ExtrasFork) {
  if (fork.mergedScanAt) {
    return fork.mergedScanAt.getTime() - SCAN_OVERLAP_MS
  }
  return Math.min(
    fork.deleteEnabledAt?.getTime() ?? Infinity,
    fork.syncEnabledAt?.getTime() ?? Infinity
  )
}

// The cron only fans out work. GitHub search pagination and all mutations happen in queue consumers.
export async function enqueueExtrasScans(): Promise<void> {
  const userIds = await listExtrasUserIds()
  for (const userId of userIds) {
    await queues['extras-scan'].send({ userId })
  }
}

export async function scanExtrasMergedPrs(userId: string): Promise<void> {
  const token = await readGithubToken(userId)
  if (!token) {
    return
  }

  const forks = await listEnabledExtrasForks(userId)
  if (forks.length === 0) {
    return
  }

  const byName = new Map(forks.map(fork => [fork.fork.toLowerCase(), fork]))
  const since = new Date(Math.min(...forks.map(scanStart)))
  const completedAt = new Date()

  let after: string | null = null
  let capped = false
  do {
    let page: Awaited<ReturnType<typeof searchMergedPrs>>
    try {
      page = await searchMergedPrs(token, since, after)
    } catch (error) {
      if (isUnavailableGrant(error)) {
        return
      }
      throw error
    }
    // GitHub search never returns more than 1000 results, so newer PRs can stay invisible for this window.
    capped ||= page.issueCount > 1000
    for (const pr of page.prs) {
      const fork = byName.get(pr.fork.toLowerCase())
      if (fork) {
        await recordMergedPr(fork, {
          prId: pr.id,
          headRef: pr.headRef,
          mergedAt: new Date(pr.mergedAt)
        })
      }
    }
    after = page.hasNextPage ? page.endCursor : null
  } while (after)

  // Include PRs still waiting for a restack, even when they no longer appear in search.
  for (const pending of await listPendingExtrasPrs(userId)) {
    const fork = byName.get(pending.fork.toLowerCase())
    if (!fork) {
      continue
    }
    const actions = pendingActions(fork, pending)
    if (actions.deleteMergedBranch || actions.syncDefaultBranch) {
      await queues['extras-pr'].send({ userId, prId: pending.prId })
    }
  }

  if (capped) {
    // Keep the cursor so a capped search is retried instead of silently skipping the PRs past 1000 forever.
    return
  }

  for (const fork of forks) {
    await markExtrasScan(userId, fork.fork, completedAt)
  }
}

export async function processExtrasPr(userId: string, prId: string): Promise<void> {
  const stored = await getExtrasPr(userId, prId)
  if (!stored) {
    return
  }
  const fork = await findExtrasFork(userId, stored.fork)
  if (!fork) {
    return
  }
  const { deleteMergedBranch: deleteEnabled, syncDefaultBranch: syncEnabled } = pendingActions(
    fork,
    stored
  )
  if (!deleteEnabled && !syncEnabled) {
    return
  }

  const token = await readGithubToken(userId)
  if (!token) {
    return
  }
  if (!stored.headRef) {
    return
  }

  let pr: ExtrasPrSnapshot | null
  try {
    pr = await fetchExtrasPr(token, prId, stored.headRef)
  } catch (error) {
    if (isUnavailableGrant(error)) {
      return
    }
    throw error
  }
  if (!pr) {
    // Keep the PR pending and let a later scan retry after a transient inconsistency or restored access.
    return
  }
  if (pr.state !== 'MERGED' || !pr.mergedAt) {
    if (deleteEnabled) {
      await markExtrasHandled(userId, prId, 'deleteMergedBranch')
    }
    if (syncEnabled) {
      await markExtrasHandled(userId, prId, 'syncDefaultBranch')
    }
    return
  }

  if (deleteEnabled) {
    await deleteMergedBranch(token, userId, stored, pr)
  }
}

async function deleteMergedBranch(
  token: string,
  userId: string,
  stored: ExtrasPr,
  pr: ExtrasPrSnapshot
): Promise<void> {
  const repo = pr.repository
  if (!repo || repo.nameWithOwner.toLowerCase() !== stored.fork.toLowerCase()) {
    await markExtrasHandled(userId, stored.prId, 'deleteMergedBranch')
    return
  }
  if (!canWrite(repo.viewerPermission)) {
    // Access can be restored by signing in again or changing repository permissions. Leave this pending.
    return
  }

  const mergeHeadOid = pr.mergeHeadOid ?? stored.headOid
  const decision = decideBranchSafety({
    prState: pr.state,
    prMergedAt: pr.mergedAt,
    prFork: repo.nameWithOwner,
    configuredFork: stored.fork,
    headRefName: pr.headRefName,
    mergeHeadOid,
    currentOid: pr.head?.oid ?? null,
    defaultBranch: repo.defaultBranch,
    openHeadPrs: pr.head?.openHeadPrs ?? 0,
    openBasePrs: repo.openBasePrs,
    protectedRef: pr.head?.protected ?? false,
    rulesComplete: pr.head?.rulesComplete ?? true
  })

  if (decision.action === 'skip') {
    await markExtrasHandled(userId, stored.prId, 'deleteMergedBranch')
    return
  }
  if (decision.action === 'already-gone') {
    if (mergeHeadOid && !stored.headOid) {
      await saveMergedHead(userId, stored.prId, mergeHeadOid)
    }
    await markExtrasHandled(userId, stored.prId, 'deleteMergedBranch')
    return
  }
  if (!stored.headOid) {
    await saveMergedHead(userId, stored.prId, decision.expectedOid)
  }

  if (!(await dependentRestacksSucceeded(token, userId, stored))) {
    return
  }

  const currentFork = await findExtrasFork(userId, stored.fork)
  if (!currentFork || !pendingActions(currentFork, stored).deleteMergedBranch) {
    return
  }

  try {
    await deleteBranchAtOid(token, repo.id, pr.headRefName, decision.expectedOid)
  } catch (error) {
    if (isRefUpdateRejected(error)) {
      // The branch moved or became protected after the reads. Keep it and treat this PR as handled; a later push creates a new PR/head for review.
      await markExtrasHandled(userId, stored.prId, 'deleteMergedBranch')
      return
    }
    if (error instanceof RequestError && error.status === 404) {
      await markExtrasHandled(userId, stored.prId, 'deleteMergedBranch')
      return
    }
    throw error
  }
  await markExtrasHandled(userId, stored.prId, 'deleteMergedBranch')
}

async function dependentRestacksSucceeded(
  token: string,
  userId: string,
  stored: ExtrasPr
): Promise<boolean> {
  const stackIds = await findStackIdsForPr(stored.prId)
  for (const stackId of stackIds) {
    const stack = await getStack(stackId)
    if (!stack || stack.userId !== userId) {
      return false
    }
    const index = stack.prs.findIndex(pr => pr.id === stored.prId)
    if (index === -1) {
      return false
    }
    const positions = new Map(stack.prs.map((pr, position) => [pr.id, position]))
    const ids = stack.prs.map(pr => pr.id)
    let prs: Awaited<ReturnType<typeof fetchPrs>>
    try {
      prs = await fetchPrs(token, ids)
    } catch {
      return false
    }
    const loaded = new Set(prs.map(pr => pr.id))
    if (ids.some(id => !loaded.has(id))) {
      return false
    }
    const openAbove = prs
      .filter(pr => pr.state === 'OPEN' && (positions.get(pr.id) ?? -1) > index)
      .map(pr => ({ id: pr.id, headOid: pr.headOid }))
    if (openAbove.length === 0) {
      continue
    }

    const dependency = await readRestackDependency(stackId)
    if (!dependency || !restackSucceeded(dependency, openAbove, stored.mergedAt)) {
      return false
    }
  }
  return true
}
