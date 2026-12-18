import type { PullRequest } from '@forkstack/core/discovery'
import { headAtMerge, MERGE_TIMELINE } from '@forkstack/core/merge-head'
import type { MergeTimeline } from '@forkstack/core/merge-head'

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
          id
          state
          headRepository {
            nameWithOwner
          }
        }
      }
    }
  }
`

const MERGE_HEAD_QUERY = /* GraphQL */ `
  query ($id: ID!) {
    node(id: $id) {
      ... on PullRequest {
        ${MERGE_TIMELINE}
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
      nodes: {
        id: string
        state: PullRequest['state']
        headRepository: { nameWithOwner: string } | null
      }[]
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

export async function findOpenPr(remotes: Remotes, branch: string): Promise<PrRef | null> {
  const [owner, name] = remotes.upstream.split('/')
  const result = await graphql<HeadPrsResult>(HEAD_PRS_QUERY, { owner, name, ref: branch })
  const pr = result.repository.pullRequests.nodes.find(pr => isFrom(pr.headRepository, remotes))
  return pr ? { id: pr.id, number: pr.number, url: pr.url } : null
}

export function findPrRef(repo: string, number: number): Promise<PrRef> {
  return viewPr([String(number), '--repo', repo])
}

export async function findLatestPr(remotes: Remotes, branch: string) {
  const [owner, name] = remotes.upstream.split('/')
  const result = await graphql<LatestPrStateResult>(LATEST_PR_STATE_QUERY, {
    owner,
    name,
    ref: branch
  })
  return result.repository.pullRequests.nodes.find(pr => isFrom(pr.headRepository, remotes))
}

export async function findMergedPrHead(id: string) {
  const { node } = await graphql<{ node: { timelineItems: MergeTimeline } | null }>(
    MERGE_HEAD_QUERY,
    { id }
  )
  return node ? headAtMerge(node.timelineItems) : null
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
