import { HTTPException } from 'hono/http-exception'
import * as v from 'valibot'
import { defineHandler, defineHead } from 'void'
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
import { withGithubSignIn } from '../../../src/github-sign-in.ts'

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
      .filter(
        fork =>
          fork.viewerPermission === 'ADMIN' ||
          fork.viewerPermission === 'MAINTAIN' ||
          fork.viewerPermission === 'WRITE'
      )
      .map(fork => fork.nameWithOwner)
  }
})

export const actions = {
  addFork: defineHandler.withValidator({
    body: v.object({ fork: v.string() })
  })(async (c, { body }) => {
    const user = requireAuth(c)
    const fork = normalizeFork(body.fork)
    const token = await getGithubToken(c, user.id)
    const metadata = await withGithubSignIn(fetchForkMetadata(token, fork))
    if (!metadata || !metadata.isFork) {
      throw new HTTPException(404, { message: `${fork} is not a GitHub fork this token can read.` })
    }
    if (!canWrite(metadata.viewerPermission)) {
      throw new HTTPException(403, {
        message: `forkstack needs write access to ${fork} before it can change branches there.`
      })
    }
    await addExtrasFork(user.id, metadata.nameWithOwner)
  }),

  setFeature: defineHandler.withValidator({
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
      if (!metadata || !canWrite(metadata.viewerPermission)) {
        throw new HTTPException(403, {
          message: `forkstack no longer has write access to ${fork.fork}. Restore access before enabling Extras.`
        })
      }
    }
    await setExtrasFeature(fork, body.feature, body.enabled)
  })
}

function publicFork(fork: Awaited<ReturnType<typeof listExtrasForks>>[number]) {
  return {
    fork: fork.fork,
    deleteMergedBranch: fork.deleteMergedBranch,
    syncDefaultBranch: fork.syncDefaultBranch
  }
}

function normalizeFork(value: string): string {
  const fork = value
    .trim()
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\.git\/?$/, '')
  if (!/^[^/\s]+\/[^/\s]+$/.test(fork)) {
    throw new HTTPException(400, { message: 'Enter a full owner/repo name, such as me/my-fork.' })
  }
  return fork
}

function canWrite(permission: string | null): boolean {
  return permission === 'ADMIN' || permission === 'MAINTAIN' || permission === 'WRITE'
}

export const head = defineHead(() => ({ title: 'Extras' }))
