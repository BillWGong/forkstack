import { extrasForkTable, extrasPrTable } from '@schema'
import { and, asc, db, eq, isNotNull, isNull, or, sql } from 'void/db'

import { pendingActions } from './extras-policy.ts'

export type ExtrasFork = typeof extrasForkTable.$inferSelect
export type ExtrasPr = typeof extrasPrTable.$inferSelect

const fields = {
  deleteMergedBranch: { enabled: 'deleteEnabledAt', handled: 'branchHandledAt' },
  syncDefaultBranch: { enabled: 'syncEnabledAt', handled: 'defaultHandledAt' }
} as const

export type ExtrasFeature = keyof typeof fields

export function listExtrasForks(userId: string): Promise<ExtrasFork[]> {
  return db
    .select()
    .from(extrasForkTable)
    .where(eq(extrasForkTable.userId, userId))
    .orderBy(asc(extrasForkTable.fork))
}

export async function findExtrasFork(userId: string, fork: string) {
  return db
    .select()
    .from(extrasForkTable)
    .where(
      and(eq(extrasForkTable.userId, userId), sql`${extrasForkTable.fork} = ${fork} COLLATE NOCASE`)
    )
    .get()
}

export async function addExtrasFork(userId: string, fork: string): Promise<void> {
  await db.insert(extrasForkTable).values({ userId, fork }).onConflictDoNothing()
}

export async function setExtrasFeature(fork: ExtrasFork, feature: ExtrasFeature, enabled: boolean) {
  const keys = fields[feature]
  if ((fork[keys.enabled] !== null) === enabled) {
    return
  }

  await db
    .update(extrasForkTable)
    .set({ [keys.enabled]: enabled ? new Date() : null })
    .where(and(eq(extrasForkTable.userId, fork.userId), eq(extrasForkTable.fork, fork.fork)))

  if (!enabled) {
    await db
      .update(extrasPrTable)
      .set({ [keys.handled]: new Date() })
      .where(
        and(
          eq(extrasPrTable.userId, fork.userId),
          eq(extrasPrTable.fork, fork.fork),
          isNull(extrasPrTable[keys.handled])
        )
      )
  }
}

const enabled = or(
  isNotNull(extrasForkTable.deleteEnabledAt),
  isNotNull(extrasForkTable.syncEnabledAt)
)

export function listEnabledExtrasForks(userId: string): Promise<ExtrasFork[]> {
  return db
    .select()
    .from(extrasForkTable)
    .where(and(eq(extrasForkTable.userId, userId), enabled))
}

export async function listExtrasUserIds(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ userId: extrasForkTable.userId })
    .from(extrasForkTable)
    .where(enabled)
  return rows.map(row => row.userId)
}

export async function markExtrasScan(userId: string, fork: string, at: Date) {
  await db
    .update(extrasForkTable)
    .set({ mergedScanAt: at })
    .where(and(eq(extrasForkTable.userId, userId), eq(extrasForkTable.fork, fork)))
}

export async function recordMergedPr(
  fork: ExtrasFork,
  pr: Pick<ExtrasPr, 'prId' | 'headRef' | 'mergedAt' | 'headOid'>
) {
  const actions = pendingActions(fork, pr)
  if (!actions.deleteMergedBranch && !actions.syncDefaultBranch) {
    return
  }

  const now = new Date()
  await db
    .insert(extrasPrTable)
    .values({
      ...pr,
      userId: fork.userId,
      fork: fork.fork,
      branchHandledAt: actions.deleteMergedBranch ? null : now,
      defaultHandledAt: actions.syncDefaultBranch ? null : now
    })
    .onConflictDoNothing()
}

export async function getExtrasPr(userId: string, prId: string) {
  const row = await db
    .select({ pr: extrasPrTable, fork: extrasForkTable })
    .from(extrasPrTable)
    .innerJoin(
      extrasForkTable,
      and(
        eq(extrasForkTable.userId, extrasPrTable.userId),
        eq(extrasForkTable.fork, extrasPrTable.fork)
      )
    )
    .where(and(eq(extrasPrTable.userId, userId), eq(extrasPrTable.prId, prId)))
    .get()
  return row && { ...row.pr, actions: pendingActions(row.fork, row.pr) }
}

export function listPendingExtrasPrs(userId: string): Promise<ExtrasPr[]> {
  const branchPending = isNull(extrasPrTable.branchHandledAt)
  const defaultPending = isNull(extrasPrTable.defaultHandledAt)
  return db
    .select()
    .from(extrasPrTable)
    .where(and(eq(extrasPrTable.userId, userId), or(branchPending, defaultPending)))
}

export async function markExtrasHandled(userId: string, prId: string, feature: ExtrasFeature) {
  await db
    .update(extrasPrTable)
    .set({ [fields[feature].handled]: new Date() })
    .where(and(eq(extrasPrTable.userId, userId), eq(extrasPrTable.prId, prId)))
}
