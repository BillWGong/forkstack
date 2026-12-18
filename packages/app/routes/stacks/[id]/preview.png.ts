import { defineHandler } from 'void'
import { renderOgImage } from 'void/image'

import mono from '../../../src/preview/ibm-plex-mono-latin-500-normal.woff2?inline'
import sans from '../../../src/preview/instrument-sans-latin-wght-normal.woff2?inline'
import { previewRevision } from '../../../src/preview/revision.ts'
import { stackPreview } from '../../../src/preview/stack.ts'
import { loadStackView } from '../../../src/stack-status.ts'

function fontBytes(url: string) {
  return Uint8Array.from(atob(url.split(',')[1]), char => char.codePointAt(0)!)
}

export const GET = defineHandler(async c => {
  const stackId = c.req.param('id')!
  const layout = c.req.query('layout') ?? 'og'
  if (layout !== 'og' && layout !== 'twitter') {
    return c.notFound()
  }

  try {
    const view = await loadStackView(stackId)
    const prs = await view?.prs
    if (!prs?.length) {
      return await c.notFound()
    }

    // A PR may have changed since the page was fetched. Never cache new artwork at an old revision.
    const version = c.req.query('v')
    if (version !== undefined) {
      const revision = await previewRevision(prs)
      if (version !== revision) {
        const url = new URL(c.req.url)
        url.searchParams.set('v', revision)
        return c.redirect(url)
      }
    }

    const png = await renderOgImage(stackPreview(prs[0].baseRepo, prs, layout), {
      font: ['Instrument Sans', 'sans-serif'],
      fonts: [
        { name: 'Instrument Sans', data: fontBytes(sans) },
        { name: 'IBM Plex Mono', data: fontBytes(mono), weight: 500 }
      ]
    })
    return c.body(png, 200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=300'
    })
  } catch (error) {
    // GitHub or Browser Run can be unavailable when a crawler visits.
    // oxlint-disable-next-line no-console -- record the fallback in the Worker log
    console.error('Failed to render stack preview', error)
    return c.redirect(new URL('/social-preview.png', c.req.url))
  }
})
