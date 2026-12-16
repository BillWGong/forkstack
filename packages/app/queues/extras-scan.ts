import { defineQueue } from 'void'

import { scanExtrasMergedPrs } from '../src/extras.ts'

interface Message {
  userId: string
}

export const maxRetries = 5
export const retryDelay = 60

export default defineQueue<Message>(async batch => {
  for (const message of batch.messages) {
    try {
      await scanExtrasMergedPrs(message.body.userId)
      message.ack()
    } catch {
      message.retry({ delaySeconds: 60 })
    }
  }
})
