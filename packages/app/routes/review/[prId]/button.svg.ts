import * as v from 'valibot'
import { defineHandler } from 'void'

import { renderReviewButton } from '../../../src/button.ts'
import type { DiffSize } from '../../../src/github.ts'
import { fetchOwnDiffSize } from '../../../src/stack-status.ts'
import { findStackId } from '../../../src/stack.ts'

const PARAMS = v.object({ prId: v.string() })
const QUERY = v.object({
  theme: v.optional(v.picklist(['light', 'dark']), 'light')
})

// Let the proxy pick up pushes quickly. The underlying comparisons are cached separately.
export const GET = defineHandler.withValidator({ params: PARAMS, query: QUERY })(async (
  c,
  { params, query }
) => {
  let size: DiffSize | undefined
  try {
    const stackId = await findStackId(params.prId)
    const result = stackId && (await fetchOwnDiffSize(stackId, params.prId))
    if (!result) {
      return await c.notFound()
    }
    size = result
  } catch (error) {
    // Keep the review link visible even when GitHub can't provide the count.
    // oxlint-disable-next-line no-console -- record the fallback in the Worker log
    console.error('Failed to load review diff size', error)
  }

  return c.body(renderReviewButton(query.theme, size), 200, {
    'Content-Type': 'image/svg+xml',
    'Cache-Control': 'public, max-age=60'
  })
})
