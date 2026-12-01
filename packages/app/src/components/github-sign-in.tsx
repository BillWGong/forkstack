import type { ReactNode } from 'react'
import { ErrorBoundary, useErrorBoundary } from 'react-error-boundary'

import { needsGithubSignIn } from '../github-sign-in.ts'
import { ReauthorizeButton } from './reauthorize.tsx'

// Forms with `throwOnError: false` keep the error inline, so they need the button here too.
export function renderFormSignInError(callbackURL: string) {
  return (error: { message: string }) =>
    needsGithubSignIn(error) ? (
      <span className='flex flex-col items-start gap-3'>
        {error.message}
        <ReauthorizeButton callbackURL={callbackURL} />
      </span>
    ) : (
      error.message
    )
}

// Shown where GitHub data failed to load because GitHub rejected the user's sign-in. Signing in again comes back to `callbackURL`.
export function SignInAgain({ error, callbackURL }: { error: unknown; callbackURL: string }) {
  return (
    <section className='card flex flex-col items-center gap-3 px-6 py-16 text-center' role='alert'>
      <span className='i-lucide-plug text-3xl text-neutral-500' />
      <h2 className='font-medium'>Sign in with GitHub again</h2>
      <p className='max-w-sm text-sm text-neutral-500'>{(error as Error).message}</p>
      {/* The button aligns itself to the start, so a row keeps it centered here. */}
      <div className='mt-2 flex'>
        <ReauthorizeButton callbackURL={callbackURL} />
      </div>
    </section>
  )
}

/**
 * Shows `SignInAgain`, then `fallback`, when `data` rejects because GitHub rejected the user's sign-in.
 * Other errors go on to the page's error boundary, as they did without this one.
 */
export function GithubSignInBoundary({
  data,
  callbackURL,
  fallback = null,
  children
}: {
  data: Promise<unknown>
  callbackURL: string
  fallback?: ReactNode
  children: ReactNode
}) {
  return (
    <ErrorBoundary
      // oxlint-disable-next-line react-perf/jsx-no-new-array-as-prop -- ErrorBoundary takes these as props, and the React Compiler memoizes them.
      resetKeys={[data]}
      // oxlint-disable-next-line react-perf/jsx-no-jsx-as-prop -- ErrorBoundary takes its fallback as a prop, and the React Compiler memoizes it.
      fallback={<SignInFallback callbackURL={callbackURL}>{fallback}</SignInFallback>}
    >
      {children}
    </ErrorBoundary>
  )
}

// An error thrown from a boundary's fallback goes to the boundary above it.
function SignInFallback({ callbackURL, children }: { callbackURL: string; children: ReactNode }) {
  const { error } = useErrorBoundary()
  if (!needsGithubSignIn(error)) {
    throw error
  }

  return (
    <>
      <SignInAgain error={error} callbackURL={callbackURL} />
      {children}
    </>
  )
}
