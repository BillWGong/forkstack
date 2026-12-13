import { describe, expect, it } from 'vite-plus/test'

import { isEnabledForMerge } from '../src/extras-policy.ts'

describe('per-feature enable times', () => {
  const enabledAt = new Date('2026-12-13T01:00:00Z')

  it('starts disabled and does not process older merges when first enabled', () => {
    expect(isEnabledForMerge(false, null, new Date())).toBe(false)
    expect(isEnabledForMerge(true, enabledAt, new Date('2026-12-13T00:59:59Z'))).toBe(false)
    expect(isEnabledForMerge(true, enabledAt, new Date('2026-12-13T01:00:00Z'))).toBe(true)
  })
})
