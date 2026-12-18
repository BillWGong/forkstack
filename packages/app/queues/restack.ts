import { defineQueue } from 'void'

import { runRestack } from '../src/restack-job.ts'
import type { RestackJob } from '../src/restack-job.ts'

// A failed restack is not retried, since the user may have pushed in between and should decide again.
export const maxRetries = 0

export default defineQueue<RestackJob>(async batch => {
  for (const message of batch.messages) {
    await runRestack(message.body)
  }
})
