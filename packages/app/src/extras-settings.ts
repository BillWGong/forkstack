import { extrasForkTable, extrasPrTable, stackTable, stackPrTable } from '@schema'
import { and, asc, db, eq, inArray, isNotNull, isNull, or, sql } from 'void/db'

import { pendingActions } from './extras-policy.ts'

export type ExtrasFork = typeof extrasForkTable.$inferSelect
export type ExtrasPr = typeof extrasPrTable.$inferSelect

const fields = {
  deleteMergedBranch: { enabled: 'deleteEnabledAt', handled: 'branchHandledAt' },
  syncDefaultBranch: { enabled: 'syncEnabledAt', handled: 'defaultHandledAt' }
} as const

type ExtrasFeature = keyof typeof fields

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
  pr: Pick<ExtrasPr, 'prId' | 'headRef' | 'mergedAt'>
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
  return db
    .select()
    .from(extrasPrTable)
    .where(and(eq(extrasPrTable.userId, userId), eq(extrasPrTable.prId, prId)))
    .get()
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

export async function saveMergedHead(userId: string, prId: string, headOid: string): Promise<void> {
  await db
    .update(extrasPrTable)
    .set({ headOid })
    .where(
      and(
        eq(extrasPrTable.userId, userId),
        eq(extrasPrTable.prId, prId),
        isNull(extrasPrTable.headOid)
      )
    )
}

export async function keepBranchesForRecovery(userId: string, prIds: string[]): Promise<void> {
  if (prIds.length === 0) {
    return
  }
  await db
    .update(extrasPrTable)
    .set({ branchHandledAt: new Date() })
    .where(
      and(
        eq(extrasPrTable.userId, userId),
        inArray(extrasPrTable.prId, prIds),
        isNull(extrasPrTable.branchHandledAt)
      )
    )
}

export interface RestackDependency {
  status: { state: string; at: string } | null
  heads: Record<string, string> | null
}

export async function readRestackDependency(stackId: string): Promise<RestackDependency | null> {
  const row = await db
    .select({
      status: stackTable.restackStatus,
      heads: stackTable.restackHeads
    })
    .from(stackTable)
    .where(eq(stackTable.id, stackId))
    .get()
  return row ?? null
}

export async function findStackIdsForPr(prId: string): Promise<string[]> {
  const rows = await db
    .select({ stackId: stackPrTable.stackId })
    .from(stackPrTable)
    .where(eq(stackPrTable.prId, prId))
  return rows.map(row => row.stackId)
}
