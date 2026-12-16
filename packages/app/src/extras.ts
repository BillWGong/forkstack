import { queues } from 'void/queues'

import { readGithubToken } from './account.ts'
import { isUnavailableGrant, searchMergedPrs } from './extras-github.ts'
import { pendingActions } from './extras-policy.ts'
import {
  findExtrasFork,
  getExtrasPr,
  listEnabledExtrasForks,
  listExtrasUserIds,
  listPendingExtrasPrs,
  markExtrasScan,
  recordMergedPr
} from './extras-settings.ts'
import type { ExtrasFork } from './extras-settings.ts'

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
  // Deleting the merged branch and syncing the default branch are added in the following changes.
  await findExtrasFork(userId, stored.fork)
}
