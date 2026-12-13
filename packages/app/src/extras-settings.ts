import { extrasForkTable, extrasPrTable } from '@schema'
import { and, asc, db, eq, isNull, or } from 'void/db'

export type ExtrasFeature = 'deleteMergedBranch' | 'syncDefaultBranch'

export interface ExtrasFork {
  userId: string
  fork: string
  deleteMergedBranch: boolean
  syncDefaultBranch: boolean
  deleteEnabledAt: Date | null
  syncEnabledAt: Date | null
  mergedScanAt: Date | null
}

export interface ExtrasPr {
  userId: string
  prId: string
  fork: string
  headRef: string
  headOid: string | null
  mergedAt: Date
  branchHandledAt: Date | null
  defaultHandledAt: Date | null
}

export function listExtrasForks(userId: string): Promise<ExtrasFork[]> {
  return db
    .select()
    .from(extrasForkTable)
    .where(eq(extrasForkTable.userId, userId))
    .orderBy(asc(extrasForkTable.fork))
}

export async function findExtrasFork(userId: string, fork: string): Promise<ExtrasFork | null> {
  const rows = await listExtrasForks(userId)
  return rows.find(row => row.fork.toLowerCase() === fork.toLowerCase()) ?? null
}

export async function addExtrasFork(userId: string, fork: string): Promise<void> {
  await db.insert(extrasForkTable).values({ userId, fork }).onConflictDoNothing()
}

export async function setExtrasFeature(
  fork: ExtrasFork,
  feature: ExtrasFeature,
  enabled: boolean
): Promise<void> {
  if (fork[feature] === enabled) {
    return
  }

  const now = new Date()
  const values =
    feature === 'deleteMergedBranch'
      ? { deleteMergedBranch: enabled, deleteEnabledAt: enabled ? now : null }
      : { syncDefaultBranch: enabled, syncEnabledAt: enabled ? now : null }

  await db
    .update(extrasForkTable)
    .set(values)
    .where(and(eq(extrasForkTable.userId, fork.userId), eq(extrasForkTable.fork, fork.fork)))

  if (!enabled) {
    // Queued messages and later hourly scans must not execute an authorization the user has withdrawn.
    const handledAt =
      feature === 'deleteMergedBranch'
        ? { branchHandledAt: new Date() }
        : { defaultHandledAt: new Date() }
    await db
      .update(extrasPrTable)
      .set(handledAt)
      .where(
        and(
          eq(extrasPrTable.userId, fork.userId),
          eq(extrasPrTable.fork, fork.fork),
          isNull(
            feature === 'deleteMergedBranch'
              ? extrasPrTable.branchHandledAt
              : extrasPrTable.defaultHandledAt
          )
        )
      )
  }
}

export async function listEnabledExtrasForks(userId: string): Promise<ExtrasFork[]> {
  const forks = await listExtrasForks(userId)
  return forks.filter(fork => fork.deleteMergedBranch || fork.syncDefaultBranch)
}

export async function listExtrasUserIds(): Promise<string[]> {
  const rows = await db
    .select({ userId: extrasForkTable.userId })
    .from(extrasForkTable)
    .where(
      or(eq(extrasForkTable.deleteMergedBranch, true), eq(extrasForkTable.syncDefaultBranch, true))
    )
  return [...new Set(rows.map(row => row.userId))]
}

export async function markExtrasScan(userId: string, fork: string, at: Date): Promise<void> {
  await db
    .update(extrasForkTable)
    .set({ mergedScanAt: at })
    .where(and(eq(extrasForkTable.userId, userId), eq(extrasForkTable.fork, fork)))
}

export async function recordMergedPr(input: {
  userId: string
  prId: string
  fork: string
  headRef: string
  mergedAt: Date
}): Promise<boolean> {
  const rows = await db
    .insert(extrasPrTable)
    .values(input)
    .onConflictDoNothing()
    .returning({ prId: extrasPrTable.prId })
  return rows.length > 0
}

export async function getExtrasPr(userId: string, prId: string): Promise<ExtrasPr | null> {
  const row = await db
    .select()
    .from(extrasPrTable)
    .where(and(eq(extrasPrTable.userId, userId), eq(extrasPrTable.prId, prId)))
    .get()
  return row ?? null
}

export async function listPendingExtrasPrs(userId: string): Promise<ExtrasPr[]> {
  const branchPending = isNull(extrasPrTable.branchHandledAt)
  const defaultPending = isNull(extrasPrTable.defaultHandledAt)
  return db
    .select()
    .from(extrasPrTable)
    .where(and(eq(extrasPrTable.userId, userId), or(branchPending, defaultPending)))
}

export async function markUnenabledFeaturesHandled(
  userId: string,
  prId: string,
  features: { delete: boolean; sync: boolean }
): Promise<void> {
  // Nothing to mark, and Drizzle rejects an empty `set`.
  if (features.delete && features.sync) {
    return
  }
  await db
    .update(extrasPrTable)
    .set({
      ...(features.delete ? {} : { branchHandledAt: new Date() }),
      ...(features.sync ? {} : { defaultHandledAt: new Date() })
    })
    .where(and(eq(extrasPrTable.userId, userId), eq(extrasPrTable.prId, prId)))
}
export async function markExtrasHandled(
  userId: string,
  prId: string,
  feature: ExtrasFeature
): Promise<void> {
  const values =
    feature === 'deleteMergedBranch'
      ? { branchHandledAt: new Date() }
      : { defaultHandledAt: new Date() }
  await db
    .update(extrasPrTable)
    .set(values)
    .where(and(eq(extrasPrTable.userId, userId), eq(extrasPrTable.prId, prId)))
}
