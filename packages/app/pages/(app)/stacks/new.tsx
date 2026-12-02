import type { PullRequest } from '@forkstack/core/discovery'
import { Form, Link, useForm } from '@void/react'
import { Suspense, use, useState } from 'react'

import {
  GithubSignInBoundary,
  renderFormSignInError
} from '../../../src/components/github-sign-in.tsx'
import {
  PendingIcon,
  PrStateIcon,
  Skeleton,
  StackRepo,
  SyncStatus
} from '../../../src/components/stack.tsx'
import { GitHubIcon } from '../../../src/icons/github.tsx'
import type { LinkCandidate, StackUpdate } from '../../../src/stack-link.ts'
import type { Props } from './new.server.ts'

// A stack keeps its index in the loader's list, since `managed` is aligned with that list.
type Candidate = LinkCandidate & { index: number }

// Linking a stack that is saved already updates it, keeping its link and comments.
const ACTIONS = {
  link: { icon: 'i-lucide-link', label: 'Link', pendingLabel: 'Linking' },
  update: { icon: 'i-lucide-refresh-cw', label: 'Update', pendingLabel: 'Updating' }
}

export default function NewStackPage({ cachedStacks, stacks, managed }: Props) {
  const [query, setQuery] = useState('')

  return (
    <div className='flex flex-col gap-6'>
      <header className='flex flex-col gap-3'>
        <Link href='/dashboard' className='nav-link -ml-2.5 self-start'>
          <span className='i-lucide-arrow-left' />
          Dashboard
        </Link>
        <h1 className='text-2xl font-semibold'>Link a stack</h1>
        <p className='max-w-2xl text-sm text-neutral-500'>
          Linking adds a comment to each pull request, and a push webhook to the fork so forkstack
          sees new commits. A linked stack shows up here again when its pull requests change.
        </p>
      </header>

      <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
        <label className='input flex-1'>
          <span className='i-lucide-search shrink-0 text-neutral-500' />
          <input
            type='search'
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder='Search by repository, branch, title, or PR number'
            aria-label='Search stacks'
            className='min-w-0 flex-1 bg-transparent outline-none placeholder:text-neutral-500 [&::-webkit-search-cancel-button]:hidden'
          />
        </label>
        <SyncStatus data={stacks} />
      </div>

      <GithubSignInBoundary data={stacks} callbackURL='/stacks/new'>
        {/* oxlint-disable-next-line react-perf/jsx-no-jsx-as-prop -- Suspense takes its fallback as a prop, and the React Compiler memoizes it. */}
        <Suspense fallback={<CachedCandidateList stacks={cachedStacks} query={query} />}>
          <FreshCandidateList stacks={stacks} managed={managed} query={query} />
        </Suspense>
      </GithubSignInBoundary>
    </div>
  )
}

function CachedCandidateList({ stacks, query }: { stacks: LinkCandidate[] | null; query: string }) {
  return stacks ? <CandidateList stacks={stacks} query={query} /> : <CandidateListSkeleton />
}

function FreshCandidateList({
  stacks,
  managed,
  query
}: Pick<Props, 'stacks' | 'managed'> & { query: string }) {
  return <CandidateList stacks={use(stacks)} managed={managed} query={query} />
}

// Without `managed`, the list comes from the cache and its order may not match `managed`, so linking waits for fresh stacks.
function CandidateList({
  stacks,
  managed,
  query
}: {
  stacks: LinkCandidate[]
  managed?: Props['managed']
  query: string
}) {
  if (stacks.length === 0) {
    return <EmptyState />
  }

  const candidates = stacks
    .map((stack, index) => ({ ...stack, index }))
    .filter(candidate => matches(candidate.prs, query))

  return (
    <div className='flex flex-col gap-2'>
      <p className='text-xs text-neutral-500'>
        {candidates.length} of {stacks.length} {stacks.length === 1 ? 'stack' : 'stacks'}
      </p>
      {candidates.length === 0 ? (
        <p className='card px-4 py-10 text-center text-sm text-neutral-500'>
          No stacks match &quot;{query}&quot;.
        </p>
      ) : (
        <ul className='card divide-y divide-neutral-500/15'>
          {candidates.map(candidate => (
            <CandidateRow key={candidate.prs[0].id} candidate={candidate} managed={managed} />
          ))}
        </ul>
      )}
    </div>
  )
}

// Every word must appear somewhere in the stack, so "guearth vite" narrows to one stack.
function matches(prs: PullRequest[], query: string) {
  const text = [
    prs[0].baseRepo,
    prs[0].baseRef,
    prs[0].headRepo,
    ...prs.flatMap(pr => [`#${pr.number}`, pr.title, pr.headRef])
  ]
    .join(' ')
    .toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .every(word => text.includes(word))
}

function CandidateRow({
  candidate,
  managed
}: {
  candidate: Candidate
  managed?: Props['managed']
}) {
  const form = useForm(
    '/stacks/new?createStack',
    { prIds: candidate.prs.map(pr => pr.id) },
    { throwOnError: false }
  )
  const action = candidate.update ? ACTIONS.update : ACTIONS.link

  return (
    <li
      className={`flex flex-col gap-3 p-4 transition-opacity sm:flex-row sm:items-center ${form.pending ? 'opacity-50' : ''}`}
      aria-busy={form.pending}
    >
      <div className='flex min-w-0 flex-1 flex-col gap-2'>
        <StackRepo repo={candidate.prs[0]} />
        {/* Top PR first, like GitHub's stack view. */}
        <ol className='flex flex-col gap-1 text-sm'>
          {candidate.prs.toReversed().map(pr => (
            <li key={pr.id} className='flex min-w-0 items-center gap-2'>
              <PrStateIcon pr={pr} />
              <a
                href={pr.url}
                target='_blank'
                rel='noreferrer'
                className='flex min-w-0 items-baseline gap-2 hover:underline'
              >
                <span className='truncate font-medium'>{pr.title}</span>
                <span className='shrink-0 text-xs text-neutral-500'>#{pr.number}</span>
              </a>
            </li>
          ))}
          <li className='flex items-center gap-2 text-xs text-neutral-500'>
            <span className='flex w-4 justify-center'>
              <span className='size-2 rounded-full border-2 border-neutral-500/60' />
            </span>
            <span className='font-mono'>{candidate.prs[0].baseRef}</span>
          </li>
        </ol>
      </div>

      <Form
        form={form}
        className='form-alert flex shrink-0 flex-col items-start gap-2 sm:items-end'
        renderError={renderFormSignInError('/stacks/new')}
      >
        {managed ? (
          <>
            <button type='submit' className='btn-outline' disabled={form.pending}>
              <PendingIcon pending={form.pending} icon={action.icon} />
              {form.pending ? action.pendingLabel : action.label}
            </button>
            {candidate.update ? (
              <UpdateNote update={candidate.update} />
            ) : (
              <Suspense fallback={null}>
                <ManagedNote managed={managed} index={candidate.index} />
              </Suspense>
            )}
          </>
        ) : (
          <Skeleton className='h-8 w-20' />
        )}
      </Form>
    </li>
  )
}

function ManagedNote({ managed, index }: { managed: Props['managed']; index: number }) {
  if (!use(managed)[index]) {
    return null
  }
  return <p className='text-xs text-neutral-500'>Already has forkstack comments</p>
}

// Such as "Adds #14 · Removes #12". A stack whose PRs only moved has nothing to add or remove.
function UpdateNote({ update }: { update: StackUpdate }) {
  const changes: string[] = []
  if (update.added.length > 0) {
    changes.push(`Adds ${refs(update.added)}`)
  }
  if (update.removed.length > 0) {
    changes.push(`Removes ${refs(update.removed)}`)
  }
  if (changes.length === 0) {
    changes.push('Reorders the stack')
  }

  return <p className='text-xs text-neutral-500'>{changes.join(' · ')}</p>
}

function refs(numbers: number[]) {
  return numbers.map(number => `#${number}`).join(' ')
}

function EmptyState() {
  return (
    <section className='card flex flex-col items-center gap-3 px-6 py-16 text-center'>
      <span className='i-lucide-layers text-3xl text-neutral-500' />
      <h2 className='font-medium'>No stacks to link</h2>
      <p className='max-w-sm text-sm text-neutral-500'>
        Open stacked pull requests from a fork you administer into the same branch show up here.
      </p>
      <a href='https://github.com/pulls' target='_blank' rel='noreferrer' className='btn-soft mt-2'>
        <GitHubIcon />
        Your pull requests on GitHub
      </a>
    </section>
  )
}

// Mirrors the layout of the list, so the page does not jump when stacks arrive.
function CandidateListSkeleton() {
  return (
    <ul
      className='card divide-y divide-neutral-500/15'
      aria-busy='true'
      aria-label='Loading stacks'
    >
      {[3, 2].map(size => (
        <li key={size} className='flex items-center gap-3 p-4'>
          <div className='flex flex-1 flex-col gap-2'>
            <Skeleton className='h-5 w-72 max-w-full' />
            {Array.from({ length: size }, (_, index) => (
              <Skeleton key={index} className='h-4 w-80 max-w-full' />
            ))}
          </div>
          <Skeleton className='h-8 w-20' />
        </li>
      ))}
    </ul>
  )
}
