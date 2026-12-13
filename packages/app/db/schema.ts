import { index, integer, primaryKey, sqliteTable, text } from 'void/schema-d1'

import { userTable } from '../.void/better-auth-schema.ts'
import type { RestackStatus } from '../src/restack-status.ts'

// The database is the source of truth for stacks. PRs only carry the stack ID as a marker in a bot comment.
export const stackTable = sqliteTable(
  'stack',
  {
    id: text('id').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => userTable.id, { onDelete: 'cascade' }),
    // The repository the stack merges into and the fork its branches live in, so pages can name the stack before GitHub answers.
    baseRepo: text('baseRepo').notNull(),
    headRepo: text('headRepo').notNull(),
    restackStatus: text('restackStatus', { mode: 'json' }).$type<RestackStatus>(),
    // The highest merged PR that already started a rebase by itself, so each merge does it only once.
    restackedMergeId: text('restackedMergeId'),
    // The last successful restack and the open-layer heads it finished with, kept after the visible status expires.
    restackSucceededAt: integer('restackSucceededAt', { mode: 'timestamp_ms' }),
    restackHeads: text('restackHeads', { mode: 'json' }).$type<Record<string, string>>(),
    // Set once every PR merged. The stack stays readable for a while, then is deleted with its bot comments.
    archivedAt: integer('archivedAt', { mode: 'timestamp_ms' }),
    createdAt: integer('createdAt', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
  },
  table => [index('stack_userId_idx').on(table.userId)]
)

export const stackPrTable = sqliteTable(
  'stack_pr',
  {
    // GitHub's GraphQL node ID. It is unique across repositories, so a PR can only join one stack.
    prId: text('prId').primaryKey(),
    stackId: text('stackId')
      .notNull()
      .references(() => stackTable.id, { onDelete: 'cascade' }),
    // Sorts the stack bottom to top. Removing a PR leaves a gap instead of renumbering the rest.
    position: integer('position').notNull(),
    // GraphQL node ID of the bot's marker comment, so it can be deleted later. `null` until the comment is posted.
    commentId: text('commentId')
  },
  table => [index('stack_pr_stackId_idx').on(table.stackId)]
)

// One key per user, for signing the commits a web rebase rewrites. GitHub matches the signature to the committer email.
export const signingKeyTable = sqliteTable('signing_key', {
  userId: text('userId')
    .primaryKey()
    .references(() => userTable.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  email: text('email').notNull(),
  publicKey: text('publicKey').notNull(),
  // Armored and locked with SIGNING_KEY_SECRET as its passphrase, so the database alone can't sign.
  privateKey: text('privateKey').notNull(),
  createdAt: integer('createdAt', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())
})

// Tokens `forkstack login` issues, so the CLI calls this API as the user without a GitHub token of its own.
// Only a hash is stored, so the database alone can't sign anyone in.
export const cliTokenTable = sqliteTable(
  'cli_token',
  {
    // SHA-256 of the token, in hex.
    tokenHash: text('tokenHash').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => userTable.id, { onDelete: 'cascade' }),
    createdAt: integer('createdAt', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
  },
  table => [index('cli_token_userId_idx').on(table.userId)]
)

// A `forkstack login` in progress. Kept in the database so approving and handing out the token can be compared and deleted as one step, which KV can't do.
export const cliLoginTable = sqliteTable('cli_login', {
  id: text('id').primaryKey(),
  secretHash: text('secretHash').notNull(),
  // Shown in the terminal and on the page, so users approve only the login they started.
  code: text('code').notNull(),
  // Set once the user approves the login on the web.
  userId: text('userId').references(() => userTable.id, { onDelete: 'cascade' }),
  expiresAt: integer('expiresAt', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('createdAt', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())
})

// Extras are configured per fork, including forks with no linked stack. The enabled time prevents a newly enabled tool from cleaning up old PRs.
export const extrasForkTable = sqliteTable(
  'extras_fork',
  {
    userId: text('userId')
      .notNull()
      .references(() => userTable.id, { onDelete: 'cascade' }),
    fork: text('fork').notNull(),
    deleteMergedBranch: integer('deleteMergedBranch', { mode: 'boolean' }).notNull().default(false),
    syncDefaultBranch: integer('syncDefaultBranch', { mode: 'boolean' }).notNull().default(false),
    deleteEnabledAt: integer('deleteEnabledAt', { mode: 'timestamp_ms' }),
    syncEnabledAt: integer('syncEnabledAt', { mode: 'timestamp_ms' }),
    // Only advanced after a complete search page sequence; a 24-hour overlap covers GitHub's search indexing delay.
    mergedScanAt: integer('mergedScanAt', { mode: 'timestamp_ms' }),
    createdAt: integer('createdAt', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
  },
  table => [primaryKey({ columns: [table.userId, table.fork] })]
)

// One row per merged PR and user. A skipped action is complete for this PR; a waiting restack remains pending and is checked again next hour.
export const extrasPrTable = sqliteTable(
  'extras_pr',
  {
    userId: text('userId')
      .notNull()
      .references(() => userTable.id, { onDelete: 'cascade' }),
    prId: text('prId').notNull(),
    fork: text('fork').notNull(),
    headRef: text('headRef').notNull(),
    // Null only when GitHub's timeline cannot prove the head at merge time; branch cleanup then stays disabled for this PR.
    headOid: text('headOid'),
    mergedAt: integer('mergedAt', { mode: 'timestamp_ms' }).notNull(),
    // Set after deletion, an idempotent already-gone result, or a permanent safety skip. Null means a later scan may retry, including a waiting restack.
    branchHandledAt: integer('branchHandledAt', { mode: 'timestamp_ms' }),
    defaultHandledAt: integer('defaultHandledAt', { mode: 'timestamp_ms' }),
    createdAt: integer('createdAt', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
  },
  table => [primaryKey({ columns: [table.userId, table.prId] })]
)
