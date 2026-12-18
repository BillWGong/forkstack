import { readFileSync, readdirSync } from 'node:fs'

import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterAll } from 'vite-plus/test'

export { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'

// Each test file mocks void/db with its own migrated SQLite database.
export const sqlite = new Database(':memory:')
export const db = drizzle(sqlite)

const dir = new URL('../db/migrations/', import.meta.url)
for (const file of readdirSync(dir).toSorted()) {
  if (file.endsWith('.sql')) {
    sqlite.exec(readFileSync(new URL(file, dir), 'utf8'))
  }
}

afterAll(() => sqlite.close())
