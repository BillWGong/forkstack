import { beforeAll, beforeEach } from 'vite-plus/test'

import { sqlite } from './database.ts'

export * from './database.ts'

beforeAll(() => {
  sqlite.exec(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES ('user', 'User', 'a@example.org', 1, 0, 0), ('other', 'Other', 'b@example.org', 1, 0, 0)`)
})

beforeEach(() => {
  sqlite.exec(
    'DELETE FROM extras_pr; DELETE FROM extras_fork; DELETE FROM stack_pr; DELETE FROM stack'
  )
})
