import { GraphqlResponseError } from '@octokit/graphql'
import { RequestError } from '@octokit/request-error'
import { queues } from 'void/queues'

import { readGithubToken } from './account.ts'
import { searchMergedPrs } from './extras-github.ts'
import { isEnabledForMerge } from './extras-policy.ts'
import {
  findExtrasFork,
  getExtrasPr,
  listEnabledExtrasForks,
  listExtrasUserIds,
  listPendingExtrasPrs,
  markExtrasScan,
  markUnenabledFeaturesHandled,
  recordMergedPr
} from './extras-settings.ts'
import type { ExtrasFork } from './extras-settings.ts'

const SCAN_OVERLAP_MS = 24 * 60 * 60 * 1000

export interface ScanMessage {
  userId: string
}

export interface PrMessage {
  userId: string
  prId: string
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

  // Use the oldest pending fork's window. A newly enabled fork contributes its own enable time and is filtered later by mergedAt.
  const starts = forks.flatMap(fork => {
    const enabledAt = [fork.deleteEnabledAt, fork.syncEnabledAt]
      .filter((date): date is Date => date !== null)
      .map(date => date.getTime())
    const enabled = Math.min(...enabledAt)
    return Number.isFinite(enabled)
      ? [fork.mergedScanAt ? fork.mergedScanAt.getTime() - SCAN_OVERLAP_MS : enabled]
      : []
  })
  if (starts.length === 0) {
    return
  }
  const since = new Date(Math.min(...starts))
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
      const fork = forks.find(configured => configured.fork.toLowerCase() === pr.fork.toLowerCase())
      if (!fork) {
        continue
      }
      const mergedAt = new Date(pr.mergedAt)
      if (!enabledForAnyFeature(fork, mergedAt)) {
        continue
      }

      await recordMergedPr({
        userId,
        prId: pr.id,
        fork: fork.fork,
        headRef: pr.headRef,
        mergedAt
      })
      const deleteEnabled = isEnabledForMerge(
        fork.deleteMergedBranch,
        fork.deleteEnabledAt,
        mergedAt
      )
      const syncEnabled = isEnabledForMerge(fork.syncDefaultBranch, fork.syncEnabledAt, mergedAt)
      await markUnenabledFeaturesHandled(userId, pr.id, {
        delete: deleteEnabled,
        sync: syncEnabled
      })
    }
    after = page.hasNextPage ? page.endCursor : null
  } while (after)

  for (const pending of await listPendingExtrasPrs(userId)) {
    const fork = forks.find(
      configured => configured.fork.toLowerCase() === pending.fork.toLowerCase()
    )
    if (!fork) {
      continue
    }
    const deletePending =
      !pending.branchHandledAt &&
      isEnabledForMerge(fork.deleteMergedBranch, fork.deleteEnabledAt, pending.mergedAt)
    const syncPending =
      !pending.defaultHandledAt &&
      isEnabledForMerge(fork.syncDefaultBranch, fork.syncEnabledAt, pending.mergedAt)
    if (deletePending || syncPending) {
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

function enabledForAnyFeature(fork: ExtrasFork, mergedAt: Date): boolean {
  return (
    isEnabledForMerge(fork.deleteMergedBranch, fork.deleteEnabledAt, mergedAt) ||
    isEnabledForMerge(fork.syncDefaultBranch, fork.syncEnabledAt, mergedAt)
  )
}

export async function processExtrasPr(userId: string, prId: string): Promise<void> {
  const stored = await getExtrasPr(userId, prId)
  if (!stored) {
    return
  }
  // Deleting the merged branch and syncing the default branch are added in the following changes.
  await findExtrasFork(userId, stored.fork)
}

function isUnavailableGrant(error: unknown): boolean {
  if (error instanceof GraphqlResponseError) {
    return false
  }
  if (!(error instanceof RequestError)) {
    return false
  }
  if (error.status === 401 || error.status === 404) {
    return true
  }
  if (error.status !== 403) {
    return false
  }
  const headers = error.response?.headers ?? {}
  if (headers['retry-after'] || headers['x-ratelimit-remaining'] === '0') {
    return false
  }
  return !/rate limit|abuse/i.test(error.message)
}
