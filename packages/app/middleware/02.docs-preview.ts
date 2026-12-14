import pages from '@void/md/pages'
import { defineMiddleware } from 'void'

import { socialPreview } from '../src/social-preview.ts'

const covers = new Map([
  ['/docs', '/og/docs-index.png'],
  ['/docs/why', '/og/docs-why.png'],
  ['/docs/contributing', '/og/docs-contributing.png'],
  ['/docs/maintainers', '/og/docs-maintainers.png']
])

export default defineMiddleware(async (c, next) => {
  if (!c.req.path.startsWith('/docs')) {
    return next()
  }

  const path = c.req.path.replace(/\/$/, '')
  const page = pages.find(page => page.path === path)
  if (page && typeof page.frontmatter.description === 'string') {
    const title = page.title.includes('forkstack') ? page.title : `${page.title} · forkstack`
    const url = covers.get(path)
    const image = url ? { url, alt: `forkstack Docs · ${page.title}` } : undefined
    c.set('headDefaults', { meta: socialPreview(path, title, page.frontmatter.description, image) })
  }
  await next()
})
