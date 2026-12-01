import type { ErrorPageProps } from '@void/react'

import { ErrorState } from '../../src/components/error-state.tsx'
import { needsGithubSignIn } from '../../src/github-sign-in.ts'

export default function ErrorPage({ error }: ErrorPageProps) {
  if (needsGithubSignIn(error)) {
    return <ErrorState icon='i-lucide-plug' title='Sign in with GitHub again' error={error} />
  }
  return <ErrorState icon='i-lucide-circle-alert' title='Something went wrong' error={error} />
}
