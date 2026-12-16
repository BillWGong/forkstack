import { defineScheduled } from 'void'

import { enqueueExtrasScans } from '../src/extras.ts'

// Merge cleanup is not latency-sensitive. Keep the existing notification poll and its restack timing unchanged.
export const cron = '7 * * * *'

export default defineScheduled(async () => {
  await enqueueExtrasScans()
})
