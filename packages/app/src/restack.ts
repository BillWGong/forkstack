import { planLayers, rebaseTargets } from '@forkstack/core/restack-plan'
import type { LayerPlan } from '@forkstack/core/restack-plan'
import { RequestError } from '@octokit/request-error'
import { env } from 'void/env'

import { readGithubToken } from './account.ts'
import { createGit } from './git.ts'
import type { Git, RefUpdate } from './git.ts'
import { canWrite, fetchRestackState, fetchViewerPermission } from './github.ts'
import { prepareSigning, previewSigning, signingRequirements } from './rebase-signing.ts'
import { replayLayer } from './replay.ts'
import type { Signer } from './signing.ts'
import type { StoredStack } from './stack.ts'

export type RestackResult =
  | { state: 'done'; updated: number }
  | { state: 'conflict'; prId: string; commit: string }
  | { state: 'ambiguous'; prId: string; merge?: string }
  | { state: 'diverged'; prId: string; merge: string }
  | { state: 'unsupported' }
  | { state: 'too-large'; commits: number }
  | { state: 'signed-out' }
  | { state: 'no-access'; repo: string }
  | { state: 'needs-signature' }
  | { state: 'needs-confirmation' }
  | { state: 'unverified'; reason: string }

// Keep the exact heads for cleanup without exposing them in the live status.
type RestackRun = RestackResult & { heads?: Record<string, string> }

// Each replayed commit costs about five GitHub requests, and a Worker invocation can only make so many.
const MAX_COMMITS = 100

async function inspectRestack(token: string, prIds: string[]) {
  const state = await fetchRestackState(token, prIds)
  if (!state) {
    return { state: 'unsupported' } as const
  }
  const plans = planLayers(state.layers, state.merged)
  if ('ambiguous' in plans) {
    return {
      state: 'ambiguous',
      prId: state.layers[plans.ambiguous].prId,
      merge: plans.merge
    } as const
  }
  return {
    state: 'ready',
    stack: state,
    plans,
    targets: rebaseTargets(plans, state.mainOid)
  } as const
}

export interface RebaseOptions {
  onMain: boolean
  layersOnly: boolean
  problem: string | null
  confirmUnsigned?: string
}

export interface RebaseRequest {
  onMain: boolean
  confirmUnsigned?: string
}

export type CachedRebaseOptions = Awaited<ReturnType<typeof readRebaseOptions>>

// Anyone viewing the stack reads the options, so the bot reads GitHub for them.
export async function readRebaseOptions(prIds: string[]) {
  const plan = await inspectRestack(env.GITHUB_BOT_TOKEN, prIds)
  if (plan.state === 'ready') {
    return { ...plan.targets, signing: signingRequirements(plan.stack), problem: null }
  }
  const problem =
    plan.state === 'ambiguous'
      ? `The commits belonging to each layer could not be determined${plan.merge ? `, because of merge ${plan.merge.slice(0, 7)}` : ''}. Rebase locally.`
      : 'This stack cannot be rebased automatically. Check the pull requests on GitHub.'
  return { onMain: false, layersOnly: false, signing: null, problem }
}

export async function applySigningSettings(
  { signing, ...targets }: CachedRebaseOptions,
  ownerId: string
): Promise<RebaseOptions> {
  if (!targets.onMain || !signing) {
    return targets
  }
  const preview = await previewSigning(signing, ownerId)
  if (preview.problem) {
    return { onMain: false, layersOnly: false, problem: preview.problem }
  }
  return { ...targets, ...preview }
}

// Read GitHub again when the queued job runs; a branch can move after the request.
// The whole rebase runs with the stack owner's OAuth grant and key, even when a maintainer or a merge started it.
// GitHub then attributes the pushes to the author, so upstream applies its usual workflow approval policy to them.
export async function restack(stack: StoredStack, request: RebaseRequest): Promise<RestackRun> {
  const token = await readGithubToken(stack.userId)
  if (!token) {
    return { state: 'signed-out' }
  }

  try {
    return await restackAs(token, stack, request)
  } catch (error) {
    // GitHub answers 401 once the owner revokes forkstack's grant.
    if (error instanceof RequestError && error.status === 401) {
      return { state: 'signed-out' }
    }
    throw error
  }
}

async function restackAs(
  token: string,
  stack: StoredStack,
  { onMain, confirmUnsigned }: RebaseRequest
): Promise<RestackRun> {
  // 1. Plan from the current refs, including merged PRs that mark where the open layers start.
  const plan = await inspectRestack(
    token,
    stack.prs.map(pr => pr.id)
  )
  if (plan.state !== 'ready') {
    return plan
  }
  const { stack: state, plans, targets } = plan
  if (!(onMain ? targets.onMain : targets.layersOnly)) {
    return completedRestack(plans, [])
  }

  // A layer that merged its parent or the base branch is replayed twice, once to check it and once onto its new parent.
  const commits = plans.reduce((sum, plan) => sum + plan.commits.length * (plan.flatten ? 2 : 1), 0)
  if (commits > MAX_COMMITS) {
    return { state: 'too-large', commits }
  }

  const { signer, problem } = await prepareSigning(state, stack.userId, confirmUnsigned)
  if (problem) {
    return { state: problem }
  }

  // 2. Replay the commits in the fork, on a scratch branch the merge API can work on
  // Checked when the job runs, since the owner may have lost access after saving the stack.
  if (!canWrite(await fetchViewerPermission(token, state.repo))) {
    return { state: 'no-access', repo: state.repo }
  }

  const git = createGit(token, state.repo)
  // A layer leaving its merged parent goes onto the base branch, which already holds the parent's commits.
  const onto = onMain || plans[0].onParent ? state.mainOid : plans[0].baseOid
  const result = await withScratchBranch(git, plans[0].headOid, scratch =>
    replayLayers(git, scratch, onto, plans, signer)
  )

  // 3. Move the branches. Layers below a conflict are still rebased, since they don't depend on it.
  if (result.updates.length > 0) {
    await git.updateBranches(state.repositoryId, result.updates)
  }

  return result.stopped ?? completedRestack(plans, result.updates)
}

function completedRestack(plans: LayerPlan[], updates: RefUpdate[]): RestackRun {
  // Reading the refs again would mistake a concurrent push for the result of this restack.
  const moved = new Map(updates.map(update => [update.ref, update.afterOid]))
  const heads = Object.fromEntries(
    plans.map(plan => [plan.prId, moved.get(plan.ref) ?? plan.headOid])
  )
  return { state: 'done', updated: updates.length, heads }
}

async function withScratchBranch<T>(git: Git, oid: string, run: (scratch: string) => Promise<T>) {
  const scratch = `forkstack/restack-${crypto.randomUUID()}`
  await git.createBranch(scratch, oid)
  try {
    return await run(scratch)
  } finally {
    await git.deleteBranch(scratch)
  }
}

async function replayLayers(
  git: Git,
  scratch: string,
  onto: string,
  plans: LayerPlan[],
  signer: Signer | null
): Promise<{ updates: RefUpdate[]; stopped: RestackResult | null }> {
  const updates: RefUpdate[] = []

  let base = onto
  for (const plan of plans) {
    const replayed = await (plan.flatten
      ? flattenLayer(git, scratch, base, plan, plan.flatten, signer)
      : replayLayer(git, scratch, base, plan, signer))
    if ('conflict' in replayed) {
      return { updates, stopped: { state: 'conflict', prId: plan.prId, commit: replayed.conflict } }
    }
    // Every new commit is signed with the same key, so no branch moves once GitHub rejects one of them.
    if ('unverified' in replayed) {
      return { updates: [], stopped: { state: 'unverified', reason: replayed.unverified } }
    }
    if ('diverged' in replayed) {
      return { updates, stopped: { state: 'diverged', prId: plan.prId, merge: replayed.diverged } }
    }

    if (replayed.head !== plan.headOid) {
      updates.push({ ref: plan.ref, beforeOid: plan.headOid, afterOid: replayed.head })
    }
    base = replayed.head
  }

  return { updates, stopped: null }
}

// Dropping the merges must not drop edits recorded only in them, such as a conflict resolution.
// So the layer is first replayed onto the commits it merged, which has to give back the same tree, and only then onto its new parent.
async function flattenLayer(
  git: Git,
  scratch: string,
  onto: string,
  plan: LayerPlan,
  { merge, tip, main }: NonNullable<LayerPlan['flatten']>,
  signer: Signer | null
) {
  const merged = main ? await mergeTips(git, scratch, tip, main) : tip
  if (!merged) {
    return { diverged: merge }
  }
  const checked = await replayLayer(git, scratch, merged, plan, signer)
  if (!('head' in checked)) {
    return checked
  }

  const [flat, original] = await Promise.all([
    git.getCommit(checked.head),
    git.getCommit(plan.headOid)
  ])
  if (flat.tree !== original.tree) {
    return { diverged: merge }
  }
  return onto === merged ? checked : replayLayer(git, scratch, onto, plan, signer)
}

// Returns a commit with both the parent side and the base branch commit the layer merged, or `null` when the two conflict.
// A new commit is only made when neither one has the other. The layer is then always replayed again onto its target, so that commit is never pushed.
async function mergeTips(
  git: Git,
  scratch: string,
  tip: string,
  main: string
): Promise<string | null> {
  const status = await git.compare(tip, main)
  if (status === 'identical' || status === 'behind') {
    return tip
  }
  if (status === 'ahead') {
    return main
  }

  await git.moveBranch(scratch, tip)
  const tree = await git.merge(scratch, main)
  return tree && git.createCommit(tree, tip, 'forkstack scratch')
}
