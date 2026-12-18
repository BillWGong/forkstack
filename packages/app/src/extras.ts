import { headAtMerge } from '@forkstack/core/merge-head'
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
import { canDeleteBranch, pendingActions, restackSucceeded } from './extras-policy.ts'
import {
  findExtrasFork,
  getExtrasPr,
  listEnabledExtrasForks,
  listExtrasUserIds,
  listPendingExtrasPrs,
  markExtrasScan,
  markExtrasHandled,
  readRestackDependency,
  saveMergedHead,
  recordMergedPr
} from './extras-settings.ts'
import type { ExtrasFork, ExtrasPr } from './extras-settings.ts'
import { canWrite, fetchPrs } from './github.ts'
import { findStackId, getStack } from './stack.ts'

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
  const actions = pendingActions(fork, stored)
  if (!actions.deleteMergedBranch) {
    return
  }

  const token = await readGithubToken(userId)
  if (!token) {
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
    return
  }

  const repo = pr.headRepository
  if (
    pr.state !== 'MERGED' ||
    !pr.mergedAt ||
    !repo ||
    repo.nameWithOwner.toLowerCase() !== stored.fork.toLowerCase()
  ) {
    await markExtrasHandled(userId, prId, 'deleteMergedBranch')
    return
  }
  if (!canWrite(repo.viewerPermission)) {
    return
  }
  await deleteMergedBranch(token, stored, pr, repo.id)
}

async function deleteMergedBranch(
  token: string,
  stored: ExtrasPr,
  pr: ExtrasPrSnapshot,
  repositoryId: string
) {
  const { userId, prId } = stored
  const head = stored.headOid ?? headAtMerge(pr.timelineItems)
  if (!head || stored.headRef !== pr.headRefName || !canDeleteBranch(pr, head)) {
    await markExtrasHandled(userId, prId, 'deleteMergedBranch')
    return
  }

  if (!stored.headOid) {
    await saveMergedHead(userId, prId, head)
  }
  if (!(await dependentRestackSucceeded(token, stored))) {
    return
  }

  // A user can disable cleanup or unlink the stack while the GitHub checks run.
  const fork = await findExtrasFork(userId, stored.fork)
  const current = await getExtrasPr(userId, prId)
  if (!fork || !current || !pendingActions(fork, current).deleteMergedBranch) {
    return
  }

  try {
    await deleteBranchAtOid(token, repositoryId, stored.headRef, head)
  } catch (error) {
    if (!isRefUpdateRejected(error) && !(error instanceof RequestError && error.status === 404)) {
      throw error
    }
  }
  await markExtrasHandled(userId, prId, 'deleteMergedBranch')
}

async function dependentRestackSucceeded(token: string, stored: ExtrasPr) {
  const stackId = await findStackId(stored.prId)
  if (!stackId) {
    return true
  }
  const stack = await getStack(stackId)
  if (!stack || stack.userId !== stored.userId) {
    return false
  }
  const index = stack.prs.findIndex(pr => pr.id === stored.prId)
  if (index === -1) {
    return false
  }

  const ids = stack.prs.slice(index + 1).map(pr => pr.id)
  if (ids.length === 0) {
    return true
  }

  const above = await fetchPrs(token, ids)
  // GitHub omits inaccessible PRs. An incomplete result cannot prove they are closed.
  if (above.length !== ids.length) {
    return false
  }
  const open = above.filter(pr => pr.state === 'OPEN')
  const dependency = open.length > 0 ? await readRestackDependency(stackId) : undefined
  return restackSucceeded(dependency, open, stored.mergedAt)
}
