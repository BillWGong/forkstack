import { describe, expect, it } from 'vite-plus/test'

import { decideBranchSafety, restackSucceeded } from '../src/extras-policy.ts'
import type { BranchSafetyInput } from '../src/extras-policy.ts'

const HEAD = 'a'.repeat(40)
const MERGED = 'b'.repeat(40)

function safety(overrides: Partial<BranchSafetyInput> = {}): BranchSafetyInput {
  return {
    prState: 'MERGED',
    prMergedAt: '2026-12-13T00:00:00Z',
    prFork: 'me/repo',
    configuredFork: 'me/repo',
    headRefName: 'feature',
    mergeHeadOid: HEAD,
    currentOid: HEAD,
    defaultBranch: 'main',
    openHeadPrs: 0,
    openBasePrs: 0,
    protectedRef: false,
    rulesComplete: true,
    ...overrides
  }
}

describe('merged branch safety', () => {
  it('deletes only when the live ref still equals the merge-time head', () => {
    expect(decideBranchSafety(safety())).toEqual({ action: 'delete', expectedOid: HEAD })
    expect(decideBranchSafety(safety({ currentOid: MERGED }))).toEqual({
      action: 'skip',
      reason: 'head-changed'
    })
  })

  it('ignores closed and unmerged PRs', () => {
    expect(decideBranchSafety(safety({ prState: 'CLOSED' }))).toEqual({
      action: 'skip',
      reason: 'not-merged'
    })
  })

  it('preserves default, protected, and incompletely read rule branches', () => {
    expect(decideBranchSafety(safety({ headRefName: 'main' }))).toMatchObject({
      reason: 'default-branch'
    })
    expect(decideBranchSafety(safety({ protectedRef: true }))).toMatchObject({
      reason: 'protected'
    })
    expect(decideBranchSafety(safety({ rulesComplete: false }))).toMatchObject({
      reason: 'protected'
    })
  })

  it('preserves branches used as another open PR head or base', () => {
    expect(decideBranchSafety(safety({ openHeadPrs: 1 }))).toMatchObject({ reason: 'open-pr' })
    expect(decideBranchSafety(safety({ openBasePrs: 1 }))).toMatchObject({ reason: 'open-pr' })
  })

  it('treats a missing ref as already cleaned up, but never guesses a missing merge head', () => {
    expect(decideBranchSafety(safety({ currentOid: null }))).toEqual({ action: 'already-gone' })
    expect(decideBranchSafety(safety({ mergeHeadOid: null }))).toMatchObject({
      reason: 'missing-merge-head'
    })
  })
})

describe('stacked PR restack evidence', () => {
  const mergedAt = new Date('2026-12-13T01:00:00Z')
  const above = [{ id: 'PR_2', headOid: HEAD }]

  it('does not require a restack when no open layer depends on the merged PR', () => {
    expect(restackSucceeded({ status: null, heads: null }, [], mergedAt)).toBe(true)
  })

  it('accepts a successful restack whose recorded heads have not moved', () => {
    expect(
      restackSucceeded(
        {
          status: { state: 'done', at: '2026-12-13T02:00:00Z' },
          heads: { PR_2: HEAD }
        },
        above,
        mergedAt
      )
    ).toBe(true)
  })

  it.each(['running', 'failed', 'conflict', 'diverged', 'signed-out'])(
    'keeps the branch after %s or when no successful result exists',
    state => {
      expect(
        restackSucceeded(
          {
            status: { state, at: '2026-12-13T02:00:00Z' },
            heads: { PR_2: HEAD }
          },
          above,
          mergedAt
        )
      ).toBe(false)
    }
  )

  it('keeps the branch when a layer moved after the successful restack', () => {
    expect(
      restackSucceeded(
        {
          status: { state: 'done', at: '2026-12-13T02:00:00Z' },
          heads: { PR_2: MERGED }
        },
        above,
        mergedAt
      )
    ).toBe(false)
  })
})
