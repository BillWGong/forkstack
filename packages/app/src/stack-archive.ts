import type { PullRequest } from '@forkstack/core/discovery'

import { restackIfMerged } from './restack-job.ts'
import { syncMarkers } from './stack-markers.ts'
import { archiveStack } from './stack.ts'

// Finish the comments before making the stack read-only so a failed write can retry on the next view or notification.
export async function syncStack(stackId: string, prs: PullRequest[]): Promise<Date | null> {
  await restackIfMerged(stackId, prs)
  const synced = await syncMarkers(stackId, prs)
  if (synced && prs.length > 0 && prs.every(pr => pr.state === 'MERGED')) {
    return archiveStack(
      stackId,
      prs.map(pr => pr.id)
    )
  }
  return null
}
