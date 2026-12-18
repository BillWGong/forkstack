// Request the same evidence when cleaning up a fork branch and its local copy.
export const MERGE_TIMELINE = /* GraphQL */ `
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
`

export interface MergeTimeline {
  pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean }
  nodes: ({ kind: 'PullRequestCommit'; commit: { oid: string } } | { kind: 'MergedEvent' })[]
}

// A later push can move the branch. Only a complete timeline with a single merge proves the tip.
export function headAtMerge({ pageInfo, nodes }: MergeTimeline): string | null {
  if (pageInfo.hasPreviousPage || pageInfo.hasNextPage) {
    return null
  }

  let head = null
  let merged = false
  for (const node of nodes) {
    if (node.kind === 'MergedEvent') {
      if (merged) {
        return null
      }
      merged = true
    } else if (!merged) {
      head = node.commit.oid
    }
  }
  return merged ? head : null
}
