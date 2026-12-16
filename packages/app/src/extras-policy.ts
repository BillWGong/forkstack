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
