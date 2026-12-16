import { HTTPException } from 'hono/http-exception'
import * as v from 'valibot'
import { defineHandler, defineHead, definePageAction } from 'void'
import type { InferProps } from 'void'
import { requireAuth } from 'void/auth'

import { getGithubToken } from '../../../src/account.ts'
import { fetchForkMetadata, fetchViewerForks } from '../../../src/extras-github.ts'
import {
  addExtrasFork,
  findExtrasFork,
  listExtrasForks,
  setExtrasFeature
} from '../../../src/extras-settings.ts'
import type { ExtrasFork } from '../../../src/extras-settings.ts'
import { withGithubSignIn } from '../../../src/github-sign-in.ts'
import { canWrite } from '../../../src/github.ts'

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async c => {
  const user = requireAuth(c, { throwRedirect: '/login' })
  const token = await getGithubToken(c, user.id)
  const [forks, viewerForks] = await Promise.all([
    listExtrasForks(user.id),
    withGithubSignIn(fetchViewerForks(token)).catch(error => {
      if (error instanceof HTTPException && error.status === 401) {
        throw error
      }
      // Saved settings still work if GitHub cannot offer the picker. A fork can always be added by name.
      return []
    })
  ])
  return {
    forks: forks.map(publicFork),
    availableForks: viewerForks
      .filter(fork => canWrite(fork.viewerPermission))
      .map(fork => fork.nameWithOwner)
  }
})

const addFork = defineHandler.withValidator({
  body: v.object({ fork: v.string() })
})(async (c, { body }) => {
  const user = requireAuth(c)
  const fork = normalizeFork(body.fork)
  const token = await getGithubToken(c, user.id)
  const metadata = await withGithubSignIn(fetchForkMetadata(token, fork))
  if (!metadata || !metadata.isFork) {
    throw new HTTPException(404, {
      message: `${fork} is not a GitHub fork this token can read.`
    })
  }
  if (!canWrite(metadata.viewerPermission)) {
    throw new HTTPException(403, {
      message: `forkstack needs write access to ${fork} before it can change branches there.`
    })
  }
  await addExtrasFork(user.id, metadata.nameWithOwner)
  // GitHub can canonicalize the name or resolve it to a fork already configured.
  const saved = await findExtrasFork(user.id, metadata.nameWithOwner)
  if (!saved) {
    throw new HTTPException(404, { message: 'Fork settings unavailable.' })
  }
  return publicFork(saved)
})

const setFeature = defineHandler.withValidator({
  body: v.object({
    fork: v.string(),
    feature: v.picklist(['deleteMergedBranch', 'syncDefaultBranch']),
    enabled: v.boolean()
  })
})(async (c, { body }) => {
  const user = requireAuth(c)
  const fork = await findExtrasFork(user.id, body.fork)
  if (!fork) {
    throw new HTTPException(404, { message: 'Add this fork before changing its Extras.' })
  }
  // Turning a tool off must always work, even after GitHub access was revoked or the repository disappeared.
  if (body.enabled) {
    const token = await getGithubToken(c, user.id)
    const metadata = await withGithubSignIn(fetchForkMetadata(token, fork.fork))
    if (!metadata?.isFork || !canWrite(metadata.viewerPermission)) {
      throw new HTTPException(403, {
        message: `forkstack no longer has write access to ${fork.fork}. Restore access before enabling Extras.`
      })
    }
  }
  await setExtrasFeature(fork, body.feature, body.enabled)
})

// Both controls update their own row. Avoid refetching every fork after each click.
export const actions = {
  addFork: definePageAction(addFork, { reload: false }),
  setFeature: definePageAction(setFeature, { reload: false })
}

function publicFork(fork: ExtrasFork) {
  return {
    fork: fork.fork,
    deleteMergedBranch: fork.deleteEnabledAt !== null,
    syncDefaultBranch: fork.syncEnabledAt !== null
  }
}

function normalizeFork(value: string): string {
  const fork = value
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\/$/, '')
    .replace(/\.git$/i, '')
  if (!/^[^/\s]+\/[^/\s]+$/.test(fork)) {
    throw new HTTPException(400, { message: 'Enter a full owner/repo name, such as me/my-fork.' })
  }
  return fork
}

export const head = defineHead(() => ({ title: 'Extras' }))
