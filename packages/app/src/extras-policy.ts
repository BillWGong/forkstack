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

export interface BranchSafetyInput {
  prState: 'OPEN' | 'CLOSED' | 'MERGED'
  prMergedAt: string | null
  prFork: string | null
  configuredFork: string
  headRefName: string
  mergeHeadOid: string | null
  currentOid: string | null
  defaultBranch: string | null
  openHeadPrs: number
  openBasePrs: number
  protectedRef: boolean
  rulesComplete: boolean
}

export type BranchSkipReason =
  | 'not-merged'
  | 'fork-changed'
  | 'missing-merge-head'
  | 'branch-missing'
  | 'default-branch'
  | 'protected'
  | 'open-pr'
  | 'head-changed'

export type BranchDecision =
  | { action: 'delete'; expectedOid: string }
  | { action: 'already-gone' }
  | { action: 'skip'; reason: BranchSkipReason }

export function decideBranchSafety(input: BranchSafetyInput): BranchDecision {
  if (input.prState !== 'MERGED' || !input.prMergedAt) {
    return { action: 'skip', reason: 'not-merged' }
  }
  if (input.prFork?.toLowerCase() !== input.configuredFork.toLowerCase()) {
    return { action: 'skip', reason: 'fork-changed' }
  }
  if (!input.mergeHeadOid) {
    return { action: 'skip', reason: 'missing-merge-head' }
  }
  if (!input.currentOid) {
    return { action: 'already-gone' }
  }
  if (input.headRefName === input.defaultBranch) {
    return { action: 'skip', reason: 'default-branch' }
  }
  if (input.protectedRef || !input.rulesComplete) {
    return { action: 'skip', reason: 'protected' }
  }
  if (input.openHeadPrs > 0 || input.openBasePrs > 0) {
    return { action: 'skip', reason: 'open-pr' }
  }
  if (input.currentOid !== input.mergeHeadOid) {
    return { action: 'skip', reason: 'head-changed' }
  }
  return { action: 'delete', expectedOid: input.currentOid }
}

export interface RestackEvidence {
  status: { state: string; at: string } | null
  heads: Record<string, string> | null
}

// Every open layer above the merged PR must still have exactly the heads recorded by a successful restack.
// A newer failure or running attempt invalidates that evidence, as does any later push.
export function restackSucceeded(
  evidence: RestackEvidence,
  openAbove: { id: string; headOid: string }[],
  mergedAt: Date
): boolean {
  if (openAbove.length === 0) {
    return true
  }
  // A newer unfinished result replaces the successful snapshot. Only an explicit success proves dependencies were considered; an interrupted worker needs a new restack.
  if (evidence.status?.state !== 'done' || !evidence.heads) {
    return false
  }
  if (new Date(evidence.status.at) < mergedAt) {
    return false
  }
  return openAbove.every(pr => evidence.heads?.[pr.id] === pr.headOid)
}
