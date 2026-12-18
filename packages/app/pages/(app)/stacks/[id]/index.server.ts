import { findReviewUrl } from '@forkstack/core/review'
import { HTTPException } from 'hono/http-exception'
import { defer, defineHandler, defineHead } from 'void'
import type { InferProps } from 'void'
import { getUser } from 'void/auth'
import type { PageParams } from 'void/routes'

import { needsGithubSignIn } from '../../../../src/github-sign-in.ts'
import { previewRevision, previewUrls } from '../../../../src/preview/revision.ts'
import { canRebase } from '../../../../src/rebase-access.ts'
import { readRestackStatus } from '../../../../src/restack-job.ts'
import { socialPreview } from '../../../../src/social-preview.ts'
import { syncStack } from '../../../../src/stack-archive.ts'
import { describeStack } from '../../../../src/stack-notice.ts'
import { fetchRebaseOptions, loadStackView } from '../../../../src/stack-status.ts'
import { getPublicProfile } from '../../../../src/user.ts'

export type Props = InferProps<typeof loader>

// The bot comment on every PR links here, so anyone can view the stack and its rebase state, signed in or not.
// Its owner can rebase it, and so can a maintainer when the PRs allow edits by maintainers.
export const loader = defineHandler(async c => {
  const stackId = (c.req.param() as PageParams<'/stacks/[id]'>).id
  const view = await loadStackView(stackId)
  if (!view) {
    throw new HTTPException(404, { message: 'This stack does not exist.' })
  }

  const { stack, ready, prs: prsPromise } = view
  // Browsers can stream a cold GitHub read. Link crawlers need the revision in the initial HTML.
  const navigation = c.req.header('sec-fetch-mode') === 'navigate' || c.req.header('x-voidpages')
  const preview = navigation ? ready : await prsPromise.catch(() => null)
  const user = getUser()
  return {
    stackId,
    repo: stack.repo,
    prCount: stack.prs.length,
    revision: preview?.length ? await previewRevision(preview) : null,
    owner: await getPublicProfile(stack.userId),
    archivedAt: stack.archivedAt?.toISOString() ?? null,
    signedIn: Boolean(user),
    github: defer(async () => {
      const prs = await prsPromise
      const reviews = prs.map(pr => ({ ...pr, reviewUrl: findReviewUrl(prs, pr.id) }))
      // Check for a missed merge on active stacks. Completed archives only need read access.
      let archivedAt = stack.archivedAt
      try {
        archivedAt ??= await syncStack(stackId, prs)
      } catch (error) {
        if (prs.length !== stack.prs.length || !prs.every(pr => pr.state === 'MERGED')) {
          throw error
        }
        // A failed final write should not hide the PRs. The next view can retry.
        // oxlint-disable-next-line no-console -- record failed synchronization in the Worker log
        console.error('Could not archive stack', stackId, error)
        return {
          prs: reviews,
          notice: { kind: 'current' as const, label: 'All merged · Archive pending' },
          canRebase: false
        }
      }
      if (archivedAt) {
        return {
          prs: reviews,
          notice: null,
          canRebase: false,
          archivedAt: archivedAt.toISOString()
        }
      }
      const [options, status, rebasable] = await Promise.all([
        fetchRebaseOptions(stack),
        readRestackStatus(stackId),
        user ? canRebase(c, user.id, stack).catch(hideOnSignIn) : false
      ])

      return {
        prs: reviews,
        notice: describeStack(prs, options, status),
        canRebase: rebasable
      }
    })
  }
})

// The stack is public, so a visitor whose GitHub grant was revoked still sees it, only without the rebase button.
// The rebase page asks them to sign in again.
function hideOnSignIn(error: unknown): false {
  if (needsGithubSignIn(error)) {
    return false
  }
  throw error
}

export const head = defineHead<Props>((_c, { stackId, repo, prCount, revision }) => {
  const path = `/stacks/${stackId}`
  const summary = `${prCount} pull request${prCount === 1 ? '' : 's'} in ${repo.baseRepo}`
  // Keep X's title clear of the wordmark on narrow cards. The full repo is in the image.
  const [, name] = repo.baseRepo.split('/')
  const shortName = name.length > 12 ? `${name.slice(0, 11)}…` : name
  const description = `Review the stack from ${repo.headRepo} and see the merge order, checks and reviews for each pull request.`
  return {
    title: `Stack · ${repo.baseRepo}`,
    meta: socialPreview(path, `${summary} · forkstack`, description, {
      ...previewUrls(path, revision),
      twitterTitle: `${prCount} PR${prCount === 1 ? '' : 's'} in ${shortName}`,
      alt: `${summary}, stacked in merge order from bottom to top.`
    })
  }
})
