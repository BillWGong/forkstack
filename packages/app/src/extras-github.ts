import { GraphqlResponseError } from '@octokit/graphql'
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

const PR_QUERY = /* GraphQL */ `
  query ($id: ID!, $ref: String!, $headRef: String!) {
    node(id: $id) {
      ... on PullRequest {
        id
        state
        mergedAt
        headRefName
        baseRefName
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
          pullRequests(baseRefName: $ref, states: OPEN, first: 100) {
            totalCount
          }
          headRef: ref(qualifiedName: $headRef) {
            target {
              oid
            }
            associatedPullRequests(first: 100, states: OPEN) {
              totalCount
            }
            branchProtectionRule {
              id
            }
            rules(first: 100) {
              pageInfo {
                hasNextPage
              }
              nodes {
                type
              }
            }
          }
        }
        timelineItems(last: 100, itemTypes: [MERGED_EVENT, PULL_REQUEST_COMMIT]) {
          pageInfo {
            hasPreviousPage
          }
          nodes {
            kind: __typename
            ... on PullRequestCommit {
              commit {
                oid
              }
            }
            ... on MergedEvent {
              createdAt
            }
          }
        }
      }
    }
  }
`

const UPDATE_REFS_MUTATION = /* GraphQL */ `
  mutation ($repositoryId: ID!, $updates: [RefUpdate!]!) {
    updateRefs(input: { repositoryId: $repositoryId, refUpdates: $updates }) {
      clientMutationId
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

export interface ExtrasPrSnapshot {
  id: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  mergedAt: string | null
  headRefName: string
  baseRefName: string
  baseRepository: {
    nameWithOwner: string
    defaultBranch: string
    defaultOid: string
  } | null
  mergeHeadOid: string | null
  repository: {
    id: string
    nameWithOwner: string
    viewerPermission: string | null
    defaultBranch: string
    defaultOid: string
    openBasePrs: number
  } | null
  head: {
    oid: string
    openHeadPrs: number
    protected: boolean
    rulesComplete: boolean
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
      mergedAt: string | null
      headRefName: string
      headRepository: { nameWithOwner: string } | null
    }[]
  }
}

type TimelineNode =
  | { kind: 'PullRequestCommit'; commit: { oid: string } }
  | { kind: 'MergedEvent'; createdAt: string }

interface PrResult {
  node: {
    id: string
    state: ExtrasPrSnapshot['state']
    mergedAt: string | null
    headRefName: string
    baseRefName: string
    baseRepository: {
      nameWithOwner: string
      defaultBranchRef: { name: string; target: { oid: string } } | null
    } | null
    headRepository: {
      id: string
      nameWithOwner: string
      viewerPermission: string | null
      defaultBranchRef: { name: string; target: { oid: string } } | null
      pullRequests: { totalCount: number }
      headRef: {
        target: { oid: string } | null
        associatedPullRequests: { totalCount: number }
        branchProtectionRule: { id: string } | null
        rules: { pageInfo: { hasNextPage: boolean }; nodes: { type: string }[] }
      } | null
    } | null
    timelineItems: {
      pageInfo: { hasPreviousPage: boolean }
      nodes: TimelineNode[]
    }
  } | null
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

export async function fetchExtrasPr(
  token: string,
  prId: string,
  headRef: string
): Promise<ExtrasPrSnapshot | null> {
  const result = await createClient(token)<PrResult>(PR_QUERY, {
    id: prId,
    ref: headRef,
    headRef: `refs/heads/${headRef}`
  })
  const pr = result.node
  if (!pr) {
    return null
  }

  const repository = pr.headRepository
  return {
    id: pr.id,
    state: pr.state,
    mergedAt: pr.mergedAt,
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    baseRepository: pr.baseRepository?.defaultBranchRef
      ? {
          nameWithOwner: pr.baseRepository.nameWithOwner,
          defaultBranch: pr.baseRepository.defaultBranchRef.name,
          defaultOid: pr.baseRepository.defaultBranchRef.target.oid
        }
      : null,
    mergeHeadOid: pr.timelineItems.pageInfo.hasPreviousPage
      ? null
      : headAtMerge(pr.timelineItems.nodes),
    repository: repository?.defaultBranchRef
      ? {
          id: repository.id,
          nameWithOwner: repository.nameWithOwner,
          viewerPermission: repository.viewerPermission,
          defaultBranch: repository.defaultBranchRef.name,
          defaultOid: repository.defaultBranchRef.target.oid,
          openBasePrs: repository.pullRequests.totalCount
        }
      : null,
    head: repository?.headRef?.target
      ? {
          oid: repository.headRef.target.oid,
          openHeadPrs: repository.headRef.associatedPullRequests.totalCount,
          protected:
            repository.headRef.branchProtectionRule !== null ||
            repository.headRef.rules.nodes.length > 0,
          rulesComplete: !repository.headRef.rules.pageInfo.hasNextPage
        }
      : null
  }
}

// The merge event separates commits that were in the PR at merge time from pushes made afterwards.
// `last: 100` still contains the tip of a long PR, but an absent event or ambiguous history yields null.
export function headAtMerge(nodes: TimelineNode[]): string | null {
  const mergeIndexes = nodes.flatMap((node, index) => (node.kind === 'MergedEvent' ? [index] : []))
  if (mergeIndexes.length !== 1) {
    return null
  }
  for (let i = mergeIndexes[0] - 1; i >= 0; i--) {
    const node = nodes[i]
    if (node.kind === 'PullRequestCommit') {
      return node.commit.oid
    }
  }
  return null
}

export async function updateRefs(
  token: string,
  repositoryId: string,
  updates: { name: string; beforeOid: string; afterOid: string }[]
): Promise<void> {
  await createClient(token)(UPDATE_REFS_MUTATION, { repositoryId, updates })
}

export async function deleteBranchAtOid(
  token: string,
  repositoryId: string,
  branch: string,
  expectedOid: string
): Promise<void> {
  await updateRefs(token, repositoryId, [
    {
      name: `refs/heads/${branch}`,
      beforeOid: expectedOid,
      afterOid: '0000000000000000000000000000000000000000'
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
