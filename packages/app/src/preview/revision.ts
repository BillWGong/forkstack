import type { PullRequest } from '@forkstack/core/discovery'

import { sha256 } from '../hash.ts'

export function previewState(pr: Pick<PullRequest, 'state' | 'isDraft'>) {
  return pr.state === 'OPEN' && pr.isDraft ? 'DRAFT' : pr.state
}

// Ignore commits, checks and comments. Only the ordered PRs and their labels belong on the card.
export async function previewRevision(prs: PullRequest[]) {
  const rows = prs.map(pr => [pr.number, pr.title, previewState(pr)])
  const hash = await sha256(JSON.stringify([prs[0]?.baseRepo, rows]))
  return hash.slice(0, 16)
}

export function previewUrls(path: string, revision: string | null) {
  const url = `${path}/preview.png${revision ? `?v=${revision}` : ''}`
  return { url, twitterUrl: `${url}${revision ? '&' : '?'}layout=twitter` }
}
