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
