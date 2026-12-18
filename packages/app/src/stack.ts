import type { PullRequest } from '@forkstack/core/discovery'
import { stackPrTable, stackTable } from '@schema'
import { and, asc, db, desc, eq, exists, inArray, isNull, sql } from 'void/db'
import type { SQL } from 'void/db'

export interface StoredStack {
  id: string
  /** The forkstack user who linked the stack, the only one who can change it. */
  userId: string
  /** The stack's PRs, bottom to top. */
  prs: StoredPr[]
  repo: { baseRepo: string; headRepo: string }
  /** When every PR had merged, or `null` while any is open. */
  archivedAt: Date | null
}

export interface StoredPr {
  /** GitHub's GraphQL node ID. */
  id: string
  commentId: string | null
}

// Newest first, so the stack the user just linked is on top.
export function listStacks(userId: string): Promise<StoredStack[]> {
  return queryStacks(eq(stackTable.userId, userId))
}

export async function getStack(id: string): Promise<StoredStack | null> {
  const stacks = await queryStacks(eq(stackTable.id, id))
  return stacks.at(0) ?? null
}

export async function findStackId(prId: string): Promise<string | null> {
  const rows = await db
    .select({ stackId: stackPrTable.stackId })
    .from(stackPrTable)
    .where(eq(stackPrTable.prId, prId))
  return rows.at(0)?.stackId ?? null
}

// D1 has no interactive transactions, so the inserts go in one batch to keep a stack from being saved without its PRs.
export async function createStack(userId: string, prs: PullRequest[]): Promise<string> {
  const bottom = prs.at(0)
  if (!bottom?.headRepo) {
    throw new Error('A stack needs a pull request from a fork.')
  }

  const id = crypto.randomUUID()
  const rows = prs.map((pr, position) => ({ prId: pr.id, stackId: id, position }))

  await db.batch([
    db
      .insert(stackTable)
      .values({ id, userId, baseRepo: bottom.baseRepo, headRepo: bottom.headRepo }),
    db.insert(stackPrTable).values(rows)
  ])
  return id
}

// Rewrites which PRs belong to a stack without changing its id, so links to it keep working.
// Comment ids of PRs that stay are kept. New PRs have none until a marker is posted.
export async function replaceStackPrs(stack: StoredStack, prs: PullRequest[]): Promise<boolean> {
  const commentIds = new Map(stack.prs.map(pr => [pr.id, pr.commentId]))
  const rows = prs.map(pr => ({
    prId: pr.id,
    commentId: commentIds.get(pr.id) ?? null
  }))

  // Skip both writes if the stack was archived while the owner was checking GitHub.
  // The array keys from json_each supply the new positions in the same D1 batch.
  const active = activeStackExists(stack.id)
  const current = and(eq(stackPrTable.stackId, stack.id), active)
  const replacements = db
    .select({
      prId: sql`json_extract(value, '$.prId')`.as('prId'),
      stackId: sql`${stack.id}`.as('stackId'),
      position: sql`key`.as('position'),
      commentId: sql`json_extract(value, '$.commentId')`.as('commentId')
    })
    .from(sql`json_each(${JSON.stringify(rows)})`)
    .where(active)
  const [, inserted] = await db.batch([
    db.delete(stackPrTable).where(current),
    db.insert(stackPrTable).select(replacements).returning({ id: stackPrTable.prId })
  ])
  return inserted.length > 0
}

export async function deleteStack(id: string): Promise<void> {
  await db.delete(stackTable).where(eq(stackTable.id, id))
}

function activeStack(id: string) {
  return and(eq(stackTable.id, id), isNull(stackTable.archivedAt))
}

function activeStackExists(id: string) {
  return exists(db.select({ id: stackTable.id }).from(stackTable).where(activeStack(id)))
}

// Check the complete, ordered membership in the write itself. A cached or partial
// GitHub response must not archive a stack that now includes another open PR.
export async function archiveStack(id: string, prIds: string[]): Promise<Date | null> {
  const members = db
    .select({ prId: stackPrTable.prId })
    .from(stackPrTable)
    .where(eq(stackPrTable.stackId, id))
    .orderBy(asc(stackPrTable.position))
  const archived = await db
    .update(stackTable)
    .set({ archivedAt: new Date() })
    .where(
      and(
        activeStack(id),
        sql`(select json_group_array(prId) from (${members})) = ${JSON.stringify(prIds)}`
      )
    )
    .returning({ archivedAt: stackTable.archivedAt })
  return archived.at(0)?.archivedAt ?? null
}

export async function saveCommentId(prId: string, commentId: string): Promise<void> {
  await db.update(stackPrTable).set({ commentId }).where(eq(stackPrTable.prId, prId))
}

export async function removePrs(stackId: string, prIds: string[]): Promise<boolean> {
  const removed = await db
    .delete(stackPrTable)
    .where(
      and(
        eq(stackPrTable.stackId, stackId),
        activeStackExists(stackId),
        inArray(stackPrTable.prId, prIds)
      )
    )
    .returning({ id: stackPrTable.prId })
  return removed.length > 0
}

async function queryStacks(where: SQL): Promise<StoredStack[]> {
  const rows = await db
    .select({
      stackId: stackTable.id,
      userId: stackTable.userId,
      baseRepo: stackTable.baseRepo,
      headRepo: stackTable.headRepo,
      archivedAt: stackTable.archivedAt,
      prId: stackPrTable.prId,
      commentId: stackPrTable.commentId
    })
    .from(stackTable)
    .innerJoin(stackPrTable, eq(stackPrTable.stackId, stackTable.id))
    .where(where)
    .orderBy(desc(stackTable.createdAt), asc(stackPrTable.position))

  const stacks = new Map<string, StoredStack>()
  for (const row of rows) {
    const stack = stacks.get(row.stackId) ?? {
      id: row.stackId,
      userId: row.userId,
      prs: [],
      repo: { baseRepo: row.baseRepo, headRepo: row.headRepo },
      archivedAt: row.archivedAt
    }
    stack.prs.push({ id: row.prId, commentId: row.commentId })
    stacks.set(row.stackId, stack)
  }

  return [...stacks.values()]
}
