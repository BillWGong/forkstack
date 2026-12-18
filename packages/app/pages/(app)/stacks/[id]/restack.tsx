import type { PullRequest } from '@forkstack/core/discovery'
import { Form, Link, useForm, useRouter } from '@void/react'
import { Suspense, use, useEffect, useEffectEvent, useState } from 'react'
import type { ReactNode } from 'react'
import { ErrorBoundary, useErrorBoundary } from 'react-error-boundary'
import { connectLiveStream } from 'void/live/client'

import { ConfirmButton } from '../../../../src/components/confirm-button.tsx'
import { renderFormSignInError, SignInAgain } from '../../../../src/components/github-sign-in.tsx'
import { ReauthorizeButton } from '../../../../src/components/reauthorize.tsx'
import {
  LoadError,
  PendingIcon,
  PrList,
  PrListSkeleton,
  PrRow,
  StackRepo,
  UNSIGNED_REBASE
} from '../../../../src/components/stack.tsx'
import { needsGithubSignIn } from '../../../../src/github-sign-in.ts'
import { RESTACK_TIMEOUT_MS } from '../../../../src/restack-status.ts'
import type { RestackStatus } from '../../../../src/restack-status.ts'
import type { Props } from './restack.server.ts'

type GitHubData = Awaited<Props['github']>
type ViewProps = Omit<Props, 'github' | 'expiredAt'> & { running: boolean }

export default function RestackPage(props: Props) {
  return <StackRebase key={props.stackId} {...props} />
}

// The live status sits above the Suspense boundary, so its stream stays open while GitHub loads.
// A refresh brings a new `github` promise, which resets the error boundary.
function StackRebase({ github, status: saved, expiredAt, ...props }: Props) {
  const { status, running } = useRestackStatus(props.stackId, saved, expiredAt)
  const view = { ...props, status, running }

  return (
    // oxlint-disable-next-line react-perf/jsx-no-jsx-as-prop, react-perf/jsx-no-new-array-as-prop -- ErrorBoundary takes these as props, and the React Compiler memoizes them.
    <ErrorBoundary resetKeys={[github]} fallback={<RebaseError stackId={props.stackId} />}>
      {/* oxlint-disable-next-line react-perf/jsx-no-jsx-as-prop -- Suspense takes its fallback as a prop, and the React Compiler memoizes it. */}
      <Suspense fallback={<RebaseView {...view} />}>
        <LoadedRebaseView {...view} github={github} />
      </Suspense>
    </ErrorBoundary>
  )
}

function LoadedRebaseView({ github, ...props }: ViewProps & Pick<Props, 'github'>) {
  return <RebaseView {...props} github={use(github)} />
}

// The database rows render right away, and the buttons stay disabled until `github` brings the rebase options.
function RebaseView({
  stackId,
  repo,
  prCount,
  status,
  running,
  isAuthor,
  github
}: ViewProps & { github?: GitHubData }) {
  const prs = github?.prs
  const options = github?.options

  return (
    <div className='flex flex-col gap-6'>
      <RebaseHeader stackId={stackId} />

      {options?.problem && (
        <Notice tone='warning' icon='i-lucide-circle-alert'>
          {options.problem}
        </Notice>
      )}
      {options && !options.problem && !options.onMain && (
        <Notice tone='success' icon='i-lucide-circle-check'>
          This stack is up to date.
        </Notice>
      )}
      {status && (running || (options?.onMain && !options.problem)) && (
        <StatusNotice
          stackId={stackId}
          status={status}
          running={running}
          prs={prs}
          isAuthor={isAuthor}
        />
      )}

      <article className='card overflow-hidden'>
        <header className='card-header'>
          <StackRepo repo={repo} />
        </header>
        <div className='p-2'>
          {prs ? (
            <PrList baseRef={prs[0]?.baseRef ?? ''}>
              {prs.toReversed().map(pr => (
                <PrRow key={pr.id} pr={pr} faded={leftAsIs(prs, status, pr)}>
                  {status?.state === 'conflict' && status.prId === pr.id && <ConflictMark />}
                </PrRow>
              ))}
            </PrList>
          ) : (
            <PrListSkeleton size={prCount} />
          )}
        </div>
      </article>

      <div key={options?.confirmUnsigned} className='flex flex-wrap gap-3'>
        <RestackButton
          stackId={stackId}
          onMain
          confirmUnsigned={options?.confirmUnsigned}
          disabled={running || !options?.onMain}
          icon='i-lucide-git-pull-request-arrow'
          label={`Rebase onto ${prs?.[0]?.baseRef ?? 'base'}`}
          solid
        />
        <RestackButton
          stackId={stackId}
          onMain={false}
          confirmUnsigned={options?.confirmUnsigned}
          disabled={running || !options?.layersOnly}
          icon='i-lucide-layers'
          label={
            options?.onMain && !options.layersOnly ? 'Layers up to date' : 'Restack layers only'
          }
        />
      </div>
    </div>
  )
}

// A conflict leaves the PRs above it as they were, so they are faded.
function leftAsIs(prs: PullRequest[], status: RestackStatus | null, pr: PullRequest) {
  if (status?.state !== 'conflict') {
    return false
  }
  const conflictAt = prs.findIndex(other => other.id === status.prId)
  return conflictAt !== -1 && prs.indexOf(pr) > conflictAt
}

function ConflictMark() {
  return (
    <span className='mr-2 flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400'>
      <span className='i-lucide-git-merge-conflict' />
      Conflict
    </span>
  )
}

// The PRs are read with the visitor's own grant, author or maintainer, so whoever sees a rejected sign-in can fix it.
function RebaseError({ stackId }: Pick<Props, 'stackId'>) {
  const { error } = useErrorBoundary()

  return (
    <div className='flex flex-col gap-6'>
      <RebaseHeader stackId={stackId} />
      {needsGithubSignIn(error) ? (
        <SignInAgain error={error} callbackURL={`/stacks/${stackId}/restack`} />
      ) : (
        <LoadError />
      )}
    </div>
  )
}

function RebaseHeader({ stackId }: Pick<Props, 'stackId'>) {
  return (
    <header className='flex flex-col gap-3'>
      <Link href={`/stacks/${stackId}`} className='nav-link -ml-2.5 self-start'>
        <span className='i-lucide-arrow-left' />
        Stack
      </Link>
      <h1 className='text-2xl font-semibold'>Rebase stack</h1>
      <p className='max-w-2xl text-sm text-neutral-500'>
        Replays each pull request&apos;s own commits onto the one below it, then force-pushes every
        branch that changed. Signed with the author&apos;s key, if they have one.
      </p>
    </header>
  )
}

function RestackButton({
  stackId,
  onMain,
  confirmUnsigned,
  disabled,
  icon,
  label,
  solid = false
}: {
  stackId: string
  onMain: boolean
  confirmUnsigned?: string
  disabled: boolean
  icon: string
  label: string
  solid?: boolean
}) {
  const form = useForm(
    '/stacks/[id]/restack?restack',
    { onMain, confirmUnsigned },
    { params: { id: stackId }, throwOnError: false }
  )
  const className = solid ? 'btn-solid' : 'btn-outline'

  if (confirmUnsigned && !disabled) {
    return (
      <ConfirmButton
        form={form}
        callbackURL={`/stacks/${stackId}/restack`}
        openClassName={className}
        icon={icon}
        label={label}
        title={`${UNSIGNED_REBASE.label}?`}
        confirmLabel={UNSIGNED_REBASE.label}
        pendingLabel='Starting rebase'
      >
        The stack author has no signing key in forkstack. {UNSIGNED_REBASE.warning}
      </ConfirmButton>
    )
  }

  return (
    <Form
      form={form}
      className='form-alert flex flex-col gap-2'
      renderError={renderFormSignInError(`/stacks/${stackId}/restack`)}
    >
      <button type='submit' className={className} disabled={disabled || form.pending}>
        <PendingIcon pending={form.pending} icon={icon} />
        {label}
      </button>
    </Form>
  )
}

function useRestackStatus(stackId: string, saved: RestackStatus | null, expiredAt: string | null) {
  const router = useRouter()
  const [latest, setLatest] = useState<RestackStatus | null>(null)
  const [timedOut, setTimedOut] = useState(expiredAt)
  const status = latest && (!saved || latest.at >= saved.at) ? latest : saved

  const receive = useEffectEvent((data: RestackStatus) => {
    setLatest(previous => (previous && previous.at >= data.at ? previous : data))
    if (data.state !== 'running' && (!status || data.at > status.at)) {
      void router.refresh()
    }
  })

  useEffect(() => {
    const stream = connectLiveStream(
      new URL(`/stacks/${encodeURIComponent(stackId)}/live`, globalThis.location.origin)
    )
    let closed = false
    let retry: ReturnType<typeof setTimeout>
    async function subscribe() {
      try {
        await stream.subscribe<RestackStatus>({
          id: 'restack',
          topic: stackId,
          onEvent: ({ data }) => receive(data)
        })
      } catch {
        // Void reconnects established streams. Retry an initial connection that failed to open.
        if (!closed) {
          retry = setTimeout(() => void subscribe(), 3000)
        }
      }
    }
    void subscribe()
    return () => {
      closed = true
      clearTimeout(retry)
      stream.close()
    }
  }, [stackId])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    if (status?.state === 'running' && status.at !== expiredAt && status.at !== timedOut) {
      // Recheck the saved result once if the worker never reported back to this tab.
      const remaining = Date.parse(status.at) + RESTACK_TIMEOUT_MS - Date.now()
      timer = setTimeout(
        () => {
          setTimedOut(status.at)
          void router.refresh()
        },
        Math.max(remaining, 0)
      )
    }
    return () => clearTimeout(timer)
  }, [router, status?.state, status?.at, expiredAt, timedOut])

  return {
    status,
    running: status?.state === 'running' && status.at !== timedOut && status.at !== expiredAt
  }
}

// Every outcome says what happened on GitHub and what the user can do next.
function StatusNotice({
  stackId,
  status,
  running,
  prs,
  isAuthor
}: {
  stackId: string
  status: RestackStatus
  running: boolean
  /** Missing while GitHub loads, when only a running rebase shows. */
  prs?: PullRequest[]
  isAuthor: boolean
}) {
  const findPr = (prId: string) => prs?.find(pr => pr.id === prId)

  switch (status.state) {
    case 'running': {
      if (!running) {
        return (
          <Notice icon='i-lucide-clock'>No result received. You can try the rebase again.</Notice>
        )
      }
      return (
        <Notice
          icon='i-lucide-loader-circle motion-safe:animate-spin'
          title='Rebasing on the server'
        >
          You can close this tab and come back here for the result.
        </Notice>
      )
    }
    case 'done': {
      return (
        <Notice tone='success' icon='i-lucide-circle-check'>
          {status.updated === 0
            ? 'The last rebase did not need to push any branches.'
            : `Rebased and force-pushed ${status.updated} ${status.updated === 1 ? 'branch' : 'branches'}.`}
        </Notice>
      )
    }
    case 'conflict': {
      const pr = findPr(status.prId)
      return (
        <Notice tone='warning' icon='i-lucide-git-merge-conflict'>
          Commit <CommitLink pr={pr} oid={status.commit} /> in <PrLink pr={pr} /> conflicts with the
          commits below it. The pull requests below #{pr?.number} were rebased; it and the ones
          above were left as they were. Rebase it locally, push, then restack again.
        </Notice>
      )
    }
    case 'ambiguous': {
      const pr = findPr(status.prId)
      return (
        <Notice tone='warning' icon='i-lucide-circle-help'>
          forkstack can&apos;t tell which commits in <PrLink pr={pr} /> belong to the pull request
          below it, such as when its branch was built on commits never pushed to that pull request
          {status.merge ? (
            <>
              , or merged <CommitLink pr={pr} oid={status.merge} /> from something other than that
              pull request or the base branch
            </>
          ) : null}
          . Rebase it locally, push, then restack again.
        </Notice>
      )
    }
    case 'diverged': {
      const pr = findPr(status.prId)
      return (
        <Notice tone='warning' icon='i-lucide-git-merge'>
          Merge <CommitLink pr={pr} oid={status.merge} /> in <PrLink pr={pr} /> holds edits of its
          own, which flattening #{pr?.number} would drop. It and the pull requests above were left
          as they were. Rebase it locally, push, then restack again.
        </Notice>
      )
    }
    case 'unsupported': {
      return (
        <Notice tone='warning' icon='i-lucide-circle-alert'>
          This stack is broken, since a pull request was closed or merged out of order, or one has
          more than 250 commits. Rebase it locally, then create the stack again.
        </Notice>
      )
    }
    case 'too-large': {
      return (
        <Notice tone='warning' icon='i-lucide-circle-alert'>
          This stack has {status.commits} commits to replay, more than forkstack rebases at once.
          Rebase it locally instead.
        </Notice>
      )
    }
    case 'signed-out': {
      return (
        <Notice tone='warning' icon='i-lucide-plug'>
          forkstack pushes rebased branches as the author, and GitHub no longer accepts the
          author&apos;s sign-in, so no branch was changed.{' '}
          {isAuthor ? (
            <span className='mt-3 flex flex-col gap-3'>
              Sign in with GitHub again, then try again.
              <ReauthorizeButton callbackURL={`/stacks/${stackId}/restack`} />
            </span>
          ) : (
            'Ask the author to sign in to forkstack again.'
          )}
        </Notice>
      )
    }
    case 'no-access': {
      return (
        <Notice tone='warning' icon='i-lucide-lock'>
          The author can no longer push to{' '}
          <GitHubLink href={`https://github.com/${status.repo}`}>
            <span className='font-mono'>{status.repo}</span>
          </GitHubLink>
          , so forkstack left its branches as they were.
        </Notice>
      )
    }
    case 'needs-signature':
    case 'needs-confirmation': {
      return (
        <Notice tone='warning' icon='i-lucide-shield-alert'>
          The last rebase stopped to protect commit signatures. No branches changed. You can retry
          below.{' '}
          {isAuthor && (
            <Link href='/settings/signing' className='underline'>
              Review signing settings
            </Link>
          )}
        </Notice>
      )
    }
    case 'unverified': {
      return (
        <Notice tone='warning' icon='i-lucide-shield-alert'>
          GitHub didn&apos;t verify the signed commits (
          <code className='font-mono'>{status.reason}</code>), so no branch was changed.{' '}
          {isAuthor ? (
            <>
              Check that the public key from{' '}
              <Link href='/settings/signing' className='underline'>
                your signing key
              </Link>{' '}
              is added to your GitHub account, then try again.
            </>
          ) : (
            'Ask the author to check their signing key on GitHub.'
          )}
        </Notice>
      )
    }
    // `failed`, the only state left.
    default: {
      return (
        <Notice tone='danger' icon='i-lucide-circle-x'>
          The rebase stopped on an unexpected error. No branch was changed unless GitHub shows a new
          push. Try again in a moment.
        </Notice>
      )
    }
  }
}

// Only a PR's first mention in a notice is a link, so a sentence doesn't fill with underlines.
function PrLink({ pr }: { pr?: PullRequest }) {
  return <GitHubLink href={pr?.url}>#{pr?.number}</GitHubLink>
}

// The commits come from the PR's branch, which the rebase reads in the repository the branch lives in.
function CommitLink({ pr, oid }: { pr?: PullRequest; oid: string }) {
  const href = pr?.headRepo && oid ? `https://github.com/${pr.headRepo}/commit/${oid}` : undefined
  return (
    <GitHubLink href={href}>
      <code className='font-mono'>{oid.slice(0, 7)}</code>
    </GitHubLink>
  )
}

// Opens GitHub in a new tab like the PR rows, and stays plain text until there is somewhere to go.
function GitHubLink({ href, children }: { href?: string; children: ReactNode }) {
  if (!href) {
    return children
  }
  return (
    <a href={href} target='_blank' rel='noreferrer' className='underline'>
      {children}
    </a>
  )
}

// Color stays on the icon, like the check and PR icons in the list: green done, amber needs you, red broke.
const TONES = {
  neutral: 'bg-neutral-500/10',
  success: 'bg-green-500/10 text-green-600 dark:text-green-500',
  warning: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  danger: 'bg-red-500/10 text-red-600 dark:text-red-400'
}

// The icon tile is as tall as the first line of text plus its padding, so the two line up in notices of any length.
function Notice({
  icon,
  tone = 'neutral',
  title,
  children
}: {
  icon: string
  tone?: keyof typeof TONES
  /** A short headline above `children`, which then read as its details. */
  title?: string
  children: ReactNode
}) {
  return (
    <div className='flex items-start gap-3 rounded-xl border border-neutral-500/15 p-3 text-sm'>
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${TONES[tone]}`}
      >
        <span className={`${icon} size-4`} />
      </span>
      <div className='flex min-w-0 flex-col gap-0.5 py-1.5'>
        {title && <p className='font-medium'>{title}</p>}
        <p className={title ? 'text-neutral-500' : ''}>{children}</p>
      </div>
    </div>
  )
}
