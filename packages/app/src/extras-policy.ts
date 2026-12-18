import type { ExtrasPrSnapshot } from './extras-github.ts'
import type { ExtrasFork } from './extras-settings.ts'

export function pendingActions(
  fork: ExtrasFork,
  pr: { mergedAt: Date; branchHandledAt?: Date | null; defaultHandledAt?: Date | null }
) {
  return {
    deleteMergedBranch:
      !pr.branchHandledAt && fork.deleteEnabledAt !== null && pr.mergedAt >= fork.deleteEnabledAt,
    syncDefaultBranch:
      !pr.defaultHandledAt && fork.syncEnabledAt !== null && pr.mergedAt >= fork.syncEnabledAt
  }
}

export function canDeleteBranch(pr: ExtrasPrSnapshot, mergeHead: string) {
  const repo = pr.headRepository
  const ref = repo?.headRef
  if (!repo?.defaultBranchRef || ref?.target?.oid !== mergeHead) {
    return false
  }
  if (ref.branchProtectionRule || ref.rules.nodes.length > 0 || ref.rules.pageInfo.hasNextPage) {
    return false
  }
  return (
    pr.headRefName !== repo.defaultBranchRef.name &&
    ref.associatedPullRequests.totalCount === 0 &&
    repo.pullRequests.totalCount === 0
  )
}

interface RestackEvidence {
  status: { state: string; at: string } | null
  heads: Record<string, string> | null
}

// A newer failure or a push to any dependent layer invalidates a successful restack.
export function restackSucceeded(
  evidence: RestackEvidence | undefined,
  openAbove: { id: string; headOid: string }[],
  mergedAt: Date
): boolean {
  if (openAbove.length === 0) {
    return true
  }
  if (evidence?.status?.state !== 'done' || !evidence.heads) {
    return false
  }
  const { status, heads } = evidence
  return new Date(status.at) >= mergedAt && openAbove.every(pr => heads[pr.id] === pr.headOid)
}
