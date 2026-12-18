import { RequestError } from '@octokit/request-error'
import { queues } from 'void/queues'

import { readGithubToken } from './account.ts'
import type { ExtrasPrSnapshot } from './extras-github.ts'
import {
  compareDefaultBranch,
  fastForwardBranch,
  fetchExtrasPr,
  isRefUpdateRejected,
  isUnavailableGrant,
  searchMergedPrs
} from './extras-github.ts'
import { mergedBranchDeletion, pendingActions } from './extras-policy.ts'
import {
  getExtrasPr,
  listEnabledExtrasForks,
  listExtrasUserIds,
  listPendingExtrasPrs,
  markExtrasScan,
  markExtrasHandled,
  recordMergedPr
} from './extras-settings.ts'
import type { ExtrasFork, ExtrasPr } from './extras-settings.ts'
import { updateRefs } from './git.ts'
import { canWrite } from './github.ts'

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
          headOid: pr.headOid,
          headRef: pr.headRef,
          mergedAt: new Date(pr.mergedAt)
        })
      }
    }
    after = page.hasNextPage ? page.endCursor : null
  } while (after)

  // Include PRs still pending from an earlier scan, even when they no longer appear in search.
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
  const { actions } = stored
  if (!actions.deleteMergedBranch && !actions.syncDefaultBranch) {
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
  if (!pr.merged || !repo || repo.nameWithOwner.toLowerCase() !== stored.fork.toLowerCase()) {
    if (actions.deleteMergedBranch) {
      await markExtrasHandled(userId, prId, 'deleteMergedBranch')
    }
    if (actions.syncDefaultBranch) {
      await markExtrasHandled(userId, prId, 'syncDefaultBranch')
    }
    return
  }
  if (!canWrite(repo.viewerPermission)) {
    return
  }

  if (actions.syncDefaultBranch) {
    await syncDefaultBranch(token, stored, repo, pr.baseRepository)
  }
  if (!actions.deleteMergedBranch) {
    return
  }
  const update = mergedBranchDeletion(pr, stored)
  if (update) {
    // The user may have disabled cleanup while the GitHub checks ran.
    const current = await getExtrasPr(userId, prId)
    if (!current?.actions.deleteMergedBranch) {
      return
    }
    try {
      await updateRefs(token, repo.id, [update])
    } catch (error) {
      const alreadyGone = error instanceof RequestError && error.status === 404
      if (!alreadyGone && !isRefUpdateRejected(error)) {
        throw error
      }
    }
  }
  await markExtrasHandled(userId, prId, 'deleteMergedBranch')
}

async function syncDefaultBranch(
  token: string,
  stored: ExtrasPr,
  repo: NonNullable<ExtrasPrSnapshot['headRepository']>,
  base: ExtrasPrSnapshot['baseRepository']
) {
  const { userId, prId } = stored
  const fork = repo.defaultBranchRef
  const upstream = base?.defaultBranchRef
  if (!fork || !upstream || base.nameWithOwner.toLowerCase() === repo.nameWithOwner.toLowerCase()) {
    await markExtrasHandled(userId, prId, 'syncDefaultBranch')
    return
  }
  const comparison = await compareDefaultBranch(
    token,
    base.nameWithOwner,
    repo.nameWithOwner.split('/')[0],
    fork.name,
    upstream.name,
    fork.target.oid,
    upstream.target.oid
  )
  if (!comparison?.fastForward || comparison.forkOid === comparison.upstreamOid) {
    await markExtrasHandled(userId, prId, 'syncDefaultBranch')
    return
  }

  const current = await getExtrasPr(userId, prId)
  if (!current?.actions.syncDefaultBranch) {
    return
  }
  try {
    await fastForwardBranch(token, repo.id, fork.name, comparison.forkOid, comparison.upstreamOid)
  } catch (error) {
    if (!isRefUpdateRejected(error)) {
      throw error
    }
  }
  await markExtrasHandled(userId, prId, 'syncDefaultBranch')
}
