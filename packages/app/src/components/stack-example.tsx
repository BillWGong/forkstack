import './stack-diagram.css'
import { useState } from 'react'

import { GitHubIcon } from '../icons/github.tsx'
import { PrList } from './stack.tsx'

// In display order, with the first branch to merge at the bottom.
const STACK = [
  {
    number: 186,
    branch: 'plugin-docs',
    title: 'Document plugins',
    file: 'docs/plugins.md',
    additions: 3,
    deletions: 0,
    color: 'text-violet-500 dark:text-violet-400'
  },
  {
    number: 185,
    branch: 'parser-plugins',
    title: 'Load parser plugins',
    file: 'src/parser/plugins.ts',
    additions: 24,
    deletions: 0,
    color: 'text-blue-500 dark:text-blue-400'
  },
  {
    number: 184,
    branch: 'refactor-parser',
    title: 'Split the parser',
    file: 'src/parser/stages.ts',
    additions: 36,
    deletions: 18,
    color: 'text-teal-600 dark:text-teal-400'
  }
] as const

const TOP = STACK[0]
const OPEN_ICON = 'i-octicon-git-pull-request-16 shrink-0 text-green-700 dark:text-green-400'

export function StackDiagram() {
  return (
    <figure className='stack-diagram mt-12 sm:mt-[clamp(2.5rem,6.5vh,4.5rem)]'>
      <figcaption className='sr-only'>
        forkstack turns each branch in your fork into a linked pull request upstream.
      </figcaption>
      <div className='stack-diagram-row mb-2 text-[0.8125rem] font-medium text-neutral-600 sm:text-sm dark:text-neutral-400'>
        <span className='flex items-center gap-2'>
          <span className='i-octicon-repo-forked-16 text-base' />
          Your fork
        </span>
        <span className='col-start-3 flex items-center gap-2'>
          <GitHubIcon />
          Upstream
        </span>
      </div>
      {STACK.map((pr, index) => (
        <div key={pr.number} className={`stack-diagram-row ${pr.color}`}>
          <div className='stack-endpoint'>
            <span className='i-lucide-git-branch shrink-0 text-base max-[23rem]:hidden md:text-lg' />
            <code className='font-mono text-neutral-900 dark:text-neutral-100'>{pr.branch}</code>
          </div>
          <Connector middle={index === 1} />
          <div className='stack-endpoint stack-upstream'>
            <span className={OPEN_ICON} />
            <span className='hidden font-medium text-neutral-900 md:inline dark:text-neutral-100'>
              {pr.title}
            </span>
            <span className='font-mono text-neutral-600 md:ml-auto md:text-[0.8125rem] dark:text-neutral-400'>
              <span className='max-[23rem]:hidden md:hidden'>PR </span>#{pr.number}
            </span>
          </div>
        </div>
      ))}
    </figure>
  )
}

function Connector({ middle }: { middle: boolean }) {
  const path = middle ? 'M0 0H440' : 'M0 0H52C130 0 110 54 190 54H250C330 54 310 0 388 0H440'
  return (
    <div className='stack-connector' aria-hidden='true'>
      <svg viewBox='0 0 440 72' preserveAspectRatio='none' fill='none' stroke='currentColor'>
        <path d={path} vectorEffect='non-scaling-stroke' strokeWidth='1.5' />
        <path
          d={path}
          vectorEffect='non-scaling-stroke'
          strokeWidth='3'
          pathLength='1'
          className='stack-trace'
        />
      </svg>
      {middle && (
        <span className='stack-hub'>
          <span className='i-lucide-layers' />
        </span>
      )}
    </div>
  )
}

export function ReviewExample() {
  const [isolated, setIsolated] = useState(true)
  const files = isolated ? [TOP] : STACK.toReversed()

  return (
    <figure className='card overflow-hidden text-sm'>
      <figcaption className='card-header bg-neutral-500/5'>
        <span className='flex items-center gap-2 font-semibold'>
          <span className={OPEN_ICON} />
          {TOP.title}
          <span className='font-mono font-normal text-neutral-600 dark:text-neutral-400'>
            #{TOP.number}
          </span>
        </span>
        <div
          className='flex rounded-lg bg-neutral-500/10 p-1'
          role='group'
          aria-label='Compare diffs'
        >
          <button
            type='button'
            className={DIFF_OPTION}
            aria-pressed={!isolated}
            onClick={() => setIsolated(false)}
          >
            <GitHubIcon />
            GitHub
          </button>
          <button
            type='button'
            className={DIFF_OPTION}
            aria-pressed={isolated}
            onClick={() => setIsolated(true)}
          >
            <span className='i-lucide-layers' />
            forkstack
          </button>
        </div>
      </figcaption>
      <div
        className='flex items-center gap-2 px-4 py-3 text-neutral-600 dark:text-neutral-400'
        role='status'
      >
        <span className='i-octicon-file-diff-16' />
        {isolated ? `1 file changed in #${TOP.number}` : `${files.length} files changed since main`}
      </div>
      {files.map(pr => (
        <div
          key={pr.number}
          className='flex items-center gap-2 border-t border-neutral-500/15 px-4 py-2.5 font-mono text-xs leading-5 sm:text-[0.8125rem]'
        >
          <span className={`i-lucide-file-code-2 shrink-0 ${pr.color}`} />
          {pr.file}
          <span className='ml-auto text-green-700 dark:text-green-400'>+{pr.additions}</span>
          {pr.deletions > 0 && (
            <span className='text-red-700 dark:text-red-400'>−{pr.deletions}</span>
          )}
        </div>
      ))}
      {isolated && (
        <pre className='bg-green-500/10 px-4 py-2 font-mono text-xs leading-[1.375rem] whitespace-pre-wrap text-green-900 sm:text-[0.8125rem] dark:text-green-200'>
          <code>{'+ # Parser plugins\n+\n+ Add plugins in `config.ts`.'}</code>
        </pre>
      )}
    </figure>
  )
}

const DIFF_OPTION =
  'btn cursor-pointer gap-1.5 px-2 py-1 text-[0.8125rem] aria-pressed:bg-white aria-pressed:shadow-sm dark:aria-pressed:bg-neutral-700'

export function MergeExample() {
  const [merged, setMerged] = useState(0)
  const remaining = STACK.length - merged
  const next = remaining > 0 ? STACK[remaining - 1] : null

  return (
    <figure className='card overflow-hidden text-sm'>
      <figcaption className='card-header bg-neutral-500/5 font-medium'>
        <span className='flex items-center gap-2'>
          <span className='i-lucide-layers' />
          Example stack
        </span>
        <span className='font-mono text-xs text-neutral-600 dark:text-neutral-400'>
          upstream/parser
        </span>
      </figcaption>
      <div className='p-3'>
        <PrList baseRef='main'>
          {STACK.map((pr, index) => (
            <ExampleRow key={pr.number} pr={pr} merged={index >= remaining} next={pr === next} />
          ))}
        </PrList>
      </div>
      <div className='flex items-center justify-between gap-3 border-t border-neutral-500/15 px-4 py-3'>
        <p role='status' className='text-neutral-600 dark:text-neutral-400'>
          {MERGE_STEPS[merged]}
        </p>
        <button
          type='button'
          className='btn-outline shrink-0 cursor-pointer'
          onClick={() => setMerged(next ? merged + 1 : 0)}
        >
          <span className={next ? 'i-octicon-git-merge-16' : 'i-lucide-rotate-ccw'} />
          {next ? `Merge #${next.number}` : 'Reset'}
        </button>
      </div>
    </figure>
  )
}

const MERGE_STEPS = ['Try a merge.', '2 PRs rebased.', '1 PR rebased.', 'Stack merged.']

function ExampleRow({
  pr,
  merged,
  next
}: {
  pr: (typeof STACK)[number]
  merged: boolean
  next: boolean
}) {
  return (
    <li className='flex gap-1'>
      <span className='flex w-6 shrink-0 flex-col items-center gap-1 pt-2.5 pb-0.5'>
        <span
          className={
            merged ? 'i-octicon-git-merge-16 text-purple-600 dark:text-purple-400' : OPEN_ICON
          }
        />
        <span className='w-px flex-1 bg-neutral-500/30' />
      </span>
      <span
        className='flex flex-1 items-center gap-2 rounded-lg p-2 aria-[current=step]:bg-neutral-500/10'
        aria-current={next ? 'step' : undefined}
      >
        <span className='font-medium'>{pr.title}</span>
        <span className='font-mono text-xs text-neutral-600 dark:text-neutral-400'>
          #{pr.number}
        </span>
        <span className='ml-auto text-xs text-neutral-600 dark:text-neutral-400'>
          {merged ? 'Merged' : next ? 'Ready' : 'Open'}
        </span>
      </span>
    </li>
  )
}
