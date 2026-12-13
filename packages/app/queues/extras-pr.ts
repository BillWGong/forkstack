import { defineQueue } from 'void'

import { processExtrasPr } from '../src/extras.ts'

interface Message {
  userId: string
  prId: string
}

export const maxRetries = 5
export const retryDelay = 60

export default defineQueue<Message>(async batch => {
  for (const message of batch.messages) {
    try {
      await processExtrasPr(message.body.userId, message.body.prId)
      message.ack()
    } catch {
      message.retry({ delaySeconds: 60 })
    }
  }
})
