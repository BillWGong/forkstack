import type { ExtrasPrSnapshot } from './extras-github.ts'
import type { ExtrasFork, ExtrasPr } from './extras-settings.ts'
import type { RefUpdate } from './git.ts'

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

export function mergedBranchDeletion(
  pr: ExtrasPrSnapshot,
  { headRef, headOid }: ExtrasPr
): RefUpdate | null {
  const repo = pr.headRepository
  const ref = pr.headRef
  // The PR records its own head even when the live branch has moved or disappeared.
  const expected = headOid ?? pr.headRefOid
  if (!expected || pr.headRefOid !== expected || ref?.target?.oid !== expected) {
    return null
  }
  if (
    !repo?.defaultBranchRef ||
    ref.name !== headRef ||
    headRef === repo.defaultBranchRef.name ||
    ref.branchProtectionRule ||
    ref.rules?.totalCount !== 0 ||
    ref.associatedPullRequests.totalCount !== 0 ||
    repo.pullRequests?.totalCount !== 0
  ) {
    return null
  }
  return { ref: headRef, beforeOid: expected, afterOid: '0'.repeat(40) }
}

export function defaultBranchSync(pr: ExtrasPrSnapshot): RefUpdate | null {
  const fork = pr.headRepository?.defaultBranchRef
  const afterOid = pr.baseRepository?.defaultBranchRef?.target?.oid
  if (!pr.isCrossRepository || !fork?.target || !afterOid || fork.target.oid === afterOid) {
    return null
  }
  // GitHub checks both the expected tip and fast-forward ancestry in one update.
  return { ref: fork.name, beforeOid: fork.target.oid, afterOid }
}
