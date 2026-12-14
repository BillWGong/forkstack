import { defineHandler } from 'void'
import { renderOgImage } from 'void/image'

import mono from '../../../src/preview/ibm-plex-mono-latin-500-normal.woff2?inline'
import sans from '../../../src/preview/instrument-sans-latin-wght-normal.woff2?inline'
import { stackPreview } from '../../../src/preview/stack.ts'
import { fetchStackPrs } from '../../../src/stack-status.ts'

function fontBytes(url: string) {
  return Uint8Array.from(atob(url.split(',')[1]), char => char.codePointAt(0)!)
}

export const GET = defineHandler(async c => {
  try {
    const prs = await fetchStackPrs(c.req.param('id')!)
    if (!prs?.length) {
      return await c.notFound()
    }

    const png = await renderOgImage(stackPreview(prs[0].baseRepo, prs), {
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
