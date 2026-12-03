import type { LayerChange } from '@forkstack/core/members'

import { PrList, PrStateIcon } from './stack.tsx'

// Green and red read like a diff, and the icon and label tell the changes apart without color.
const CHANGES = {
  added: {
    icon: 'i-lucide-plus',
    label: 'Added',
    row: 'bg-green-500/10 text-green-800 dark:text-green-300',
    title: ''
  },
  removed: {
    icon: 'i-lucide-minus',
    label: 'Removed',
    row: 'bg-red-500/10 text-red-800 dark:text-red-300',
    title: 'line-through'
  },
  kept: { icon: '', label: '', row: '', title: '' }
}

/** The stack as it will be after an update, with the PRs that join in green and the ones that leave in red. */
export function StackChanges({ layers }: { layers: LayerChange[] }) {
  return (
    <div className='max-h-80 overflow-y-auto rounded-lg border border-neutral-500/20 p-2'>
      <PrList baseRef={layers[0].pr.baseRef}>
        {layers.toReversed().map(layer => (
          <ChangeRow key={layer.pr.id} layer={layer} />
        ))}
      </PrList>
    </div>
  )
}

function ChangeRow({ layer: { pr, change } }: { layer: LayerChange }) {
  const { icon, label, row, title } = CHANGES[change]

  return (
    <li className='flex items-stretch gap-1'>
      {/* The line under the icon joins this PR to the one below it. */}
      <span className='flex w-6 shrink-0 flex-col items-center gap-1 pt-2.5 pb-1'>
        <PrStateIcon pr={pr} />
        <span className='w-px flex-1 bg-neutral-500/30' />
      </span>
      <span className={`mb-1 flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 ${row}`}>
        <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
          <span className={`truncate text-sm font-medium ${title}`}>{pr.title}</span>
          <span className='flex min-w-0 items-center gap-x-1.5 font-mono text-xs opacity-70'>
            <span>#{pr.number}</span>
            <span aria-hidden='true'>·</span>
            <span className='min-w-0 truncate'>{pr.headRef}</span>
          </span>
        </span>
        {label && (
          <span className='flex shrink-0 items-center gap-1 text-xs font-medium'>
            <span className={icon} />
            {label}
          </span>
        )}
      </span>
    </li>
  )
}

// A stack that only needs a rebase keeps every PR.
export function hasChanges(layers: LayerChange[]): boolean {
  return layers.some(layer => layer.change !== 'kept')
}

// Such as "Adds #14 · Removes #12". A stack whose PRs only moved has nothing to add or remove.
export function describeChanges(layers: LayerChange[]): string {
  const added = refs(layers, 'added')
  const removed = refs(layers, 'removed')
  const changes = [added && `Adds ${added}`, removed && `Removes ${removed}`].filter(Boolean)
  return changes.join(' · ') || 'Reorders the stack'
}

function refs(layers: LayerChange[], change: LayerChange['change']) {
  return layers
    .filter(layer => layer.change === change)
    .map(layer => `#${layer.pr.number}`)
    .join(' ')
}
