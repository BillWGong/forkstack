import { graphql } from '@octokit/graphql'
import { RequestError } from '@octokit/request-error'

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
      id
      nameWithOwner
      isFork
      viewerPermission
      defaultBranchRef {
        name
        target {
          oid
        }
      }
      parent {
        nameWithOwner
        defaultBranchRef {
          name
          target {
            oid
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

export interface MergedSearchPr {
  id: string
  mergedAt: string
  headRef: string
  fork: string
}

export interface ForkMetadata {
  id: string
  nameWithOwner: string
  isFork: boolean
  viewerPermission: string | null
  defaultBranch: string | null
  defaultOid: string | null
  parent: { nameWithOwner: string; defaultBranch: string; defaultOid: string } | null
}

interface ViewerForksResult {
  viewer: {
    repositories: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null }
      nodes: { nameWithOwner: string; viewerPermission: string | null }[]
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

interface ForkResult {
  repository: {
    id: string
    nameWithOwner: string
    isFork: boolean
    viewerPermission: string | null
    defaultBranchRef: { name: string; target: { oid: string } } | null
    parent: {
      nameWithOwner: string
      defaultBranchRef: { name: string; target: { oid: string } } | null
    } | null
  } | null
}

function client(token: string) {
  return graphql.defaults({ headers: { authorization: `token ${token}` } })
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
  const result = await client(token)<SearchResult>(SEARCH_MERGED_QUERY, { q, after })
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

export async function fetchForkMetadata(token: string, fork: string): Promise<ForkMetadata | null> {
  const [owner, name] = fork.split('/')
  const result = await client(token)<ForkResult>(FORK_QUERY, { owner, name })
  const repo = result.repository
  if (!repo) {
    return null
  }
  return {
    id: repo.id,
    nameWithOwner: repo.nameWithOwner,
    isFork: repo.isFork,
    viewerPermission: repo.viewerPermission,
    defaultBranch: repo.defaultBranchRef?.name ?? null,
    defaultOid: repo.defaultBranchRef?.target.oid ?? null,
    parent: repo.parent?.defaultBranchRef
      ? {
          nameWithOwner: repo.parent.nameWithOwner,
          defaultBranch: repo.parent.defaultBranchRef.name,
          defaultOid: repo.parent.defaultBranchRef.target.oid
        }
      : null
  }
}

export async function fetchViewerForks(
  token: string
): Promise<{ nameWithOwner: string; viewerPermission: string | null }[]> {
  const request = client(token)
  const forks: { nameWithOwner: string; viewerPermission: string | null }[] = []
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
  if (error instanceof RequestError) {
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
  return false
}
