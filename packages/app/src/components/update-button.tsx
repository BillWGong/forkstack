import { useForm } from '@void/react'

import type { ConfirmableUpdate } from '../stack-update.ts'
import { ConfirmButton } from './confirm-button.tsx'
import { describeChanges, hasChanges, StackChanges } from './stack-changes.tsx'
import { UNSIGNED_REBASE } from './stack.tsx'

const UPDATE_KINDS = {
  update: {
    action: '/dashboard?updateStack',
    icon: 'i-lucide-refresh-cw',
    title: 'Update this stack?',
    confirmLabel: 'Update stack',
    pendingLabel: 'Updating'
  },
  rebase: {
    action: '/dashboard?rebaseAndUpdateStack',
    icon: 'i-lucide-git-pull-request-arrow',
    title: 'Rebase and update this stack?',
    confirmLabel: 'Rebase & Update',
    pendingLabel: 'Starting rebase'
  }
} as const

/** The dashboard's actions update the stack, so every page that shows this button does it the same way. */
export function UpdateButton({
  update,
  callbackURL
}: {
  update: ConfirmableUpdate
  callbackURL: string
}) {
  const { action, icon, title, confirmLabel, pendingLabel } = UPDATE_KINDS[update.kind]
  const form = useForm(
    action,
    { stackId: update.stackId, prIds: update.prIds, confirmUnsigned: update.confirmUnsigned },
    { throwOnError: false }
  )

  return (
    <ConfirmButton
      form={form}
      callbackURL={callbackURL}
      kind='update'
      icon={icon}
      label='Update'
      title={title}
      confirmLabel={update.confirmUnsigned ? UNSIGNED_REBASE.label : confirmLabel}
      pendingLabel={pendingLabel}
      // oxlint-disable-next-line react-perf/jsx-no-jsx-as-prop -- the preview goes below the text, and the React Compiler memoizes it.
      preview={<StackChanges layers={update.layers} />}
    >
      <UpdateText update={update} />
    </ConfirmButton>
  )
}

function UpdateText({ update }: { update: ConfirmableUpdate }) {
  return (
    <>
      {update.kind === 'rebase' &&
        'A pull request lower in this stack has new commits. forkstack rebases the ones above onto them and force-pushes their branches. '}
      {(update.kind === 'update' || hasChanges(update.layers)) &&
        `${describeChanges(update.layers)}. A pull request that leaves the stack loses its forkstack comment, but stays on GitHub. `}
      The stack keeps its link and comments.
      {update.confirmUnsigned && (
        <strong className='mt-2 block font-medium text-amber-700 dark:text-amber-400'>
          {UNSIGNED_REBASE.warning}
        </strong>
      )}
    </>
  )
}
