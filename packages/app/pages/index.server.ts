import { HTTPException } from 'hono/http-exception'
import { defineHandler, defineHead } from 'void'
import { getUser } from 'void/auth'

import { socialPreview } from '../src/social-preview.ts'

const TITLE = 'Stacked pull requests from forks'
const DESCRIPTION =
  'Open stacked pull requests from your fork. forkstack links the stack, gives reviewers a diff of each step, and rebases the rest after every merge.'

// Signed-in users come here for their stacks, not the pitch.
export const loader = defineHandler(c => {
  if (getUser()) {
    throw new HTTPException(302, { res: c.redirect('/dashboard') })
  }
})

export const head = defineHead(() => ({
  title: TITLE,
  // The production CSS build drops UnoCSS’s font @import. Keep the same families and weights as uno.config.ts.
  link: import.meta.env.PROD
    ? [
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap'
        }
      ]
    : [],
  meta: [
    { name: 'description', content: DESCRIPTION },
    ...socialPreview('/', `forkstack · ${TITLE}`, DESCRIPTION)
  ]
}))
