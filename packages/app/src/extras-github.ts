import { RequestError } from '@octokit/request-error'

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
  mergedAt: string
  headRef: string
  fork: string
}

interface ViewerFork {
  nameWithOwner: string
  viewerPermission: string | null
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
