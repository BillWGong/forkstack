import { GraphqlResponseError } from '@octokit/graphql'
import { request } from '@octokit/request'
import { RequestError } from '@octokit/request-error'

import { updateRefs } from './git.ts'
import { createClient } from './github.ts'

const SEARCH_MERGED_QUERY = /* GraphQL */ `
  query ($q: String!, $after: String) {
    search(type: ISSUE, query: $q, first: 100, after: $after) {
      issueCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ... on PullRequest {
          id
          headRefOid
          mergedAt
          headRefName
          headRepository {
            nameWithOwner
          }
        }
      }
    }
  }
`

const FORK_QUERY = /* GraphQL */ `
  query ($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      nameWithOwner
      isFork
      viewerPermission
    }
  }
`

const PR_QUERY = /* GraphQL */ `
  query ($id: ID!, $ref: String!) {
    node(id: $id) {
      ... on PullRequest {
        merged
        headRefOid
        baseRepository {
          nameWithOwner
          defaultBranchRef {
            name
            target {
              oid
            }
          }
        }
        headRepository {
          id
          nameWithOwner
          viewerPermission
          defaultBranchRef {
            name
            target {
              oid
            }
          }
          pullRequests(baseRefName: $ref, states: OPEN, first: 1) {
            totalCount
          }
        }
        headRef {
          name
          target {
            oid
          }
          associatedPullRequests(first: 1, states: OPEN) {
            totalCount
          }
          branchProtectionRule {
            id
          }
          rules(first: 1) {
            totalCount
          }
        }
      }
    }
  }
`

const VIEWER_FORKS_QUERY = /* GraphQL */ `
  query ($after: String) {
    viewer {
      repositories(
        first: 100
        after: $after
        affiliations: [OWNER]
        isFork: true
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          nameWithOwner
          viewerPermission
        }
      }
    }
  }
`

interface MergedSearchPr {
  id: string
  headOid: string
  mergedAt: string
  headRef: string
  fork: string
}

interface ViewerFork {
  nameWithOwner: string
  viewerPermission: string | null
}

interface DefaultBranch {
  name: string
  target: { oid: string }
}

export interface ExtrasPrSnapshot {
  merged: boolean
  headRefOid: string
  baseRepository: { nameWithOwner: string; defaultBranchRef: DefaultBranch | null } | null
  headRepository: {
    id: string
    nameWithOwner: string
    viewerPermission: string | null
    defaultBranchRef: DefaultBranch | null
    pullRequests: { totalCount: number }
  } | null
  headRef: {
    name: string
    target: { oid: string } | null
    associatedPullRequests: { totalCount: number }
    branchProtectionRule: { id: string } | null
    rules: { totalCount: number } | null
  } | null
}

interface ViewerForksResult {
  viewer: {
    repositories: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null }
      nodes: ViewerFork[]
    }
  }
}

interface SearchResult {
  search: {
    issueCount: number
    pageInfo: { hasNextPage: boolean; endCursor: string | null }
    nodes: {
      id: string
      headRefOid: string
      mergedAt: string | null
      headRefName: string
      headRepository: { nameWithOwner: string } | null
    }[]
  }
}

export async function searchMergedPrs(
  token: string,
  since: Date,
  after: string | null = null
): Promise<{
  prs: MergedSearchPr[]
  hasNextPage: boolean
  endCursor: string | null
  issueCount: number
}> {
  const q = `is:pr is:merged author:@me merged:>=${since.toISOString()}`
  const result = await createClient(token)<SearchResult>(SEARCH_MERGED_QUERY, { q, after })
  return {
    issueCount: result.search.issueCount,
    prs: result.search.nodes.flatMap(pr =>
      pr.mergedAt && pr.headRepository
        ? [
            {
              id: pr.id,
              headOid: pr.headRefOid,
              mergedAt: pr.mergedAt,
              headRef: pr.headRefName,
              fork: pr.headRepository.nameWithOwner
            }
          ]
        : []
    ),
    hasNextPage: result.search.pageInfo.hasNextPage,
    endCursor: result.search.pageInfo.endCursor
  }
}

export async function fetchForkMetadata(token: string, fork: string) {
  const [owner, name] = fork.split('/')
  const result = await createClient(token)<{
    repository: (ViewerFork & { isFork: boolean }) | null
  }>(FORK_QUERY, { owner, name })
  return result.repository
}

export async function fetchViewerForks(token: string): Promise<ViewerFork[]> {
  const request = createClient(token)
  const forks: ViewerFork[] = []
  let after: string | null = null
  do {
    const result: ViewerForksResult = await request<ViewerForksResult>(VIEWER_FORKS_QUERY, {
      after
    })
    forks.push(...result.viewer.repositories.nodes)
    after = result.viewer.repositories.pageInfo.hasNextPage
      ? result.viewer.repositories.pageInfo.endCursor
      : null
  } while (after)
  return forks
}

export async function fetchExtrasPr(
  token: string,
  prId: string,
  headRef: string
): Promise<ExtrasPrSnapshot | null> {
  const { node } = await createClient(token)<{ node: ExtrasPrSnapshot | null }>(PR_QUERY, {
    id: prId,
    ref: headRef
  })
  return node
}

export interface CompareResult {
  /** The fork head is an ancestor of the upstream head and the fork has no commit upstream lacks. */
  fastForward: boolean
  forkOid: string
  upstreamOid: string
}

export async function compareDefaultBranch(
  token: string,
  upstream: string,
  forkOwner: string,
  forkBranch: string,
  upstreamBranch: string,
  forkOid: string,
  upstreamOid: string
): Promise<CompareResult | null> {
  try {
    const { data } = await request('GET /repos/{owner}/{repo}/compare/{basehead}', {
      headers: { authorization: `token ${token}` },
      owner: upstream.split('/')[0],
      repo: upstream.split('/')[1],
      basehead: `${forkOwner}:${forkBranch}...${upstreamBranch}`,
      per_page: 1
    })
    return {
      // The merge base is the fork tip exactly when the upstream head contains all fork commits.
      fastForward: data.merge_base_commit.sha === forkOid && data.behind_by === 0,
      forkOid,
      upstreamOid
    }
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) {
      return null
    }
    throw error
  }
}

export async function fastForwardBranch(
  token: string,
  repositoryId: string,
  branch: string,
  expectedOid: string,
  upstreamOid: string
): Promise<void> {
  await updateRefs(token, repositoryId, [
    {
      ref: branch,
      beforeOid: expectedOid,
      afterOid: upstreamOid
    }
  ])
}

// GitHub uses 422 for a failed beforeOid precondition, a non-fast-forward update, or a protected ref.
export function isRefUpdateRejected(error: unknown): boolean {
  if (error instanceof RequestError) {
    return error.status === 409 || error.status === 422
  }
  // GraphQL answers a rejected updateRefs mutation with errors in an HTTP 200 response.
  if (error instanceof GraphqlResponseError) {
    return (
      error.errors?.some(
        item =>
          item.type === 'UNPROCESSABLE' || /beforeOid|protected|fast[- ]forward/i.test(item.message)
      ) ?? false
    )
  }
  return false
}

// A revoked grant or an inaccessible repository cannot recover by retrying this message.
// GitHub also uses 403 for primary/secondary rate limits, so those remain retryable.
export function isUnavailableGrant(error: unknown): boolean {
  if (!(error instanceof RequestError)) {
    return false
  }
  if (error.status === 401 || error.status === 404) {
    return true
  }
  if (error.status !== 403) {
    return false
  }
  const headers = error.response?.headers ?? {}
  if (headers['retry-after'] || headers['x-ratelimit-remaining'] === '0') {
    return false
  }
  return !/rate limit|abuse/i.test(error.message)
}
