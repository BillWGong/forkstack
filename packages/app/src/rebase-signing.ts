import type { RestackState } from './github.ts'
import { allowsUnsignedRebases, findSigningKey, loadSigner } from './signing-key.ts'

// Only GitHub facts are cached. The owner's key and preferences can change between requests.
export function signingRequirements(state: RestackState, open = state.layers.slice(state.merged)) {
  const verified = open.some(layer => state.verifiedPrIds.has(layer.prId))
  return {
    required: state.requiresSignatures,
    // Two different PRs can point at the same commit.
    verifiedRevision: verified
      ? [state.mainOid, ...open.map(layer => `${layer.prId}@${layer.headOid}`)].join(':')
      : undefined
  }
}

type SigningRequirements = ReturnType<typeof signingRequirements>

// Both the preview and the worker enforce branch rules before considering consent.
async function unsignedRebaseProblem(
  { required, verifiedRevision }: SigningRequirements,
  ownerId: string,
  confirmUnsigned?: string
) {
  if (required) {
    return 'needs-signature'
  }
  if (!verifiedRevision || verifiedRevision === confirmUnsigned) {
    return null
  }
  return (await allowsUnsignedRebases(ownerId)) ? null : 'needs-confirmation'
}

export async function previewSigning(signing: SigningRequirements, ownerId: string) {
  const problem = await unsignedRebaseProblem(signing, ownerId)
  if (!problem || (await findSigningKey(ownerId))) {
    return { problem: null }
  }
  if (problem === 'needs-signature') {
    return {
      problem:
        'The base branch requires signed commits. The stack author can add a signing key in Settings or rebase locally with forkstack rebase.'
    }
  }
  return { problem: null, confirmUnsigned: signing.verifiedRevision }
}

// Only the worker opens the private key. A configured key always takes precedence over consent.
export async function prepareSigning(
  state: RestackState,
  ownerId: string,
  confirmUnsigned?: string
) {
  const signer = await loadSigner(ownerId)
  const problem = signer
    ? null
    : await unsignedRebaseProblem(signingRequirements(state), ownerId, confirmUnsigned)
  return { signer, problem } as const
}
