import type { PullRequest } from '@forkstack/core/discovery'

import { gh, graphql } from './gh.ts'
import type { Remotes } from './remotes.ts'

export interface PrRef {
  /** GitHub's GraphQL node ID. */
  id: string
  number: number
  url: string
}

const PR_TEMPLATES_QUERY = /* GraphQL */ `
  query ($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      pullRequestTemplates {
        filename
        body
      }
    }
  }
`

const HEAD_PRS_QUERY = /* GraphQL */ `
  query ($owner: String!, $name: String!, $ref: String!) {
    repository(owner: $owner, name: $name) {
      pullRequests(headRefName: $ref, states: OPEN, first: 100) {
        nodes {
          id
          number
          url
          headRepository {
            nameWithOwner
          }
        }
      }
    }
  }
`

// The newest PR comes first, since a branch name can be reused after its old PR closed.
const LATEST_PR_STATE_QUERY = /* GraphQL */ `
  query ($owner: String!, $name: String!, $ref: String!) {
    repository(owner: $owner, name: $name) {
      pullRequests(headRefName: $ref, first: 100, orderBy: { field: CREATED_AT, direction: DESC }) {
        nodes {
          state
          headRepository {
            nameWithOwner
          }
        }
      }
    }
  }
`

const LATEST_MERGED_PR_HEAD_QUERY = /* GraphQL */ `
  query LatestMergedPrHead($owner: String!, $name: String!, $ref: String!) {
    repository(owner: $owner, name: $name) {
      pullRequests(
        headRefName: $ref
        states: MERGED
        first: 100
        orderBy: { field: CREATED_AT, direction: DESC }
      ) {
        pageInfo {
          hasNextPage
        }
        nodes {
          headRepository {
            nameWithOwner
          }
          timelineItems(last: 100, itemTypes: [MERGED_EVENT, PULL_REQUEST_COMMIT]) {
            pageInfo {
              hasNextPage
              hasPreviousPage
            }
            nodes {
              kind: __typename
              ... on PullRequestCommit {
                commit {
                  oid
                }
              }
            }
          }
        }
      }
    }
  }
`

interface HeadPrsResult {
  repository: {
    pullRequests: { nodes: (PrRef & { headRepository: { nameWithOwner: string } | null })[] }
  }
}

interface LatestPrStateResult {
  repository: {
    pullRequests: {
      nodes: { state: PullRequest['state']; headRepository: { nameWithOwner: string } | null }[]
    }
  }
}

interface PrTemplatesResult {
  repository: { pullRequestTemplates: { filename: string | null; body: string | null }[] | null }
}

export async function getPrTemplate(upstream: string): Promise<string> {
  const [owner, name] = upstream.split('/')
  const result = await graphql<PrTemplatesResult>(PR_TEMPLATES_QUERY, { owner, name })
  const templates = result.repository.pullRequestTemplates ?? []
  // Don't choose between several templates meant for different kinds of changes.
  const template =
    templates.length === 1
      ? templates[0]
      : templates.find(item => item.filename?.toLowerCase() === 'pull_request_template.md')
  return template?.body ?? ''
}

interface LatestMergedPrHeadResult {
  repository: {
    pullRequests: {
      pageInfo: { hasNextPage: boolean }
      nodes: {
        headRepository: { nameWithOwner: string } | null
        timelineItems: {
          pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean }
          nodes: (
            | { kind: 'PullRequestCommit'; commit: { oid: string } }
            | { kind: 'MergedEvent' }
          )[]
        }
      }[]
    }
  }
}

type PrTimeline =
  LatestMergedPrHeadResult['repository']['pullRequests']['nodes'][number]['timelineItems']

// Returns the last PR commit before the first merge event, not the PR's current headRefOid, which may include pushes made after the merge.
function headAtMerge(timeline: PrTimeline): string | null {
  if (timeline.pageInfo.hasNextPage || timeline.pageInfo.hasPreviousPage) {
    return null
  }

  const mergeIndexes = timeline.nodes.flatMap((node, index) =>
    node.kind === 'MergedEvent' ? [index] : []
  )
  if (mergeIndexes.length !== 1) {
    return null
  }

  const mergeIndex = mergeIndexes[0]
  for (let i = mergeIndex - 1; i >= 0; i--) {
    const node = timeline.nodes[i]
    if (node.kind === 'PullRequestCommit') {
      return node.commit.oid
    }
  }
  return null
}

export async function findOpenPr(remotes: Remotes, branch: string): Promise<PrRef | null> {
  const [owner, name] = remotes.upstream.split('/')
  const result = await graphql<HeadPrsResult>(HEAD_PRS_QUERY, { owner, name, ref: branch })
  const pr = result.repository.pullRequests.nodes.find(pr => isFrom(pr.headRepository, remotes))
  return pr ? { id: pr.id, number: pr.number, url: pr.url } : null
}

export function findPrRef(repo: string, number: number): Promise<PrRef> {
  return viewPr([String(number), '--repo', repo])
}

// A branch without a PR yet counts as open, since it still needs rebasing.
export async function findPrState(remotes: Remotes, branch: string): Promise<PullRequest['state']> {
  const [owner, name] = remotes.upstream.split('/')
  const result = await graphql<LatestPrStateResult>(LATEST_PR_STATE_QUERY, {
    owner,
    name,
    ref: branch
  })
  const pr = result.repository.pullRequests.nodes.find(pr => isFrom(pr.headRepository, remotes))
  return pr?.state ?? 'OPEN'
}

export async function findMergedPrHead(remotes: Remotes, branch: string): Promise<string | null> {
  const [owner, name] = remotes.upstream.split('/')
  const result = await graphql<LatestMergedPrHeadResult>(LATEST_MERGED_PR_HEAD_QUERY, {
    owner,
    name,
    ref: branch
  })
  if (result.repository.pullRequests.pageInfo.hasNextPage) {
    return null
  }
  const pr = result.repository.pullRequests.nodes.find(pr => isFrom(pr.headRepository, remotes))
  return pr ? headAtMerge(pr.timelineItems) : null
}

// A fork branch can't be the base of an upstream PR, so every PR in a stack merges into the trunk.
export async function createPr(
  remotes: Remotes,
  base: string,
  branch: string,
  options: { title: string; body: string; draft: boolean }
): Promise<PrRef> {
  const owner = remotes.fork.split('/')[0]
  const args = ['--repo', remotes.upstream, '--base', base, '--head', `${owner}:${branch}`]
  const content = ['--title', options.title, '--body', options.body]
  const url = await gh(['pr', 'create', ...args, ...content, ...(options.draft ? ['--draft'] : [])])
  return viewPr([url])
}

// Other forks may have a branch with the same name, so only PRs from the user's fork count.
function isFrom(repo: { nameWithOwner: string } | null, remotes: Remotes) {
  return repo?.nameWithOwner.toLowerCase() === remotes.fork.toLowerCase()
}

async function viewPr(target: string[]) {
  return JSON.parse(await gh(['pr', 'view', ...target, '--json', 'id,number,url'])) as PrRef
}
