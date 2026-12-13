import { Form, useForm } from '@void/react'

import { renderFormSignInError } from '../../../src/components/github-sign-in.tsx'
import type { Props } from './extras.server.ts'

export default function ExtrasSettingsPage({ forks, availableForks }: Props) {
  return (
    <div className='flex flex-col gap-6'>
      <Section
        title='After a PR merges'
        description='Tools for standalone and stacked pull requests. Each fork has its own settings, and both start off. forkstack checks merged PRs hourly.'
      >
        {forks.length === 0 ? (
          <p className='text-sm text-neutral-500'>
            Add a fork to turn on branch cleanup or default-branch sync. A linked stack is not
            required.
          </p>
        ) : (
          <ul className='flex flex-col gap-5'>
            {forks.map(fork => (
              <ForkSettings key={fork.fork} fork={fork} />
            ))}
          </ul>
        )}
        <AddFork availableForks={availableForks} />
      </Section>

      <p className='text-xs leading-5 text-neutral-500'>
        Newly enabled tools only process PRs merged after they are enabled. Closed but unmerged PRs
        are ignored. Branch cleanup keeps protected branches, branches used by another open PR,
        branches with new commits, and stacked branches whose dependent restack has not succeeded.
        Default-branch sync is fast-forward only and leaves diverged forks untouched.
      </p>
    </div>
  )
}

function ForkSettings({ fork }: { fork: Props['forks'][number] }) {
  return (
    <li className='flex flex-col gap-3 border-t border-neutral-500/15 pt-4 first:border-0 first:pt-0'>
      <span className='font-mono text-sm font-medium'>{fork.fork}</span>
      <div className='flex flex-col gap-3'>
        <FeatureToggle
          fork={fork.fork}
          feature='deleteMergedBranch'
          enabled={fork.deleteMergedBranch}
          label='Delete the merged PR’s branch'
          description='Remove the fork source branch when it is safe, after checking open PRs and any dependent restack.'
        />
        <FeatureToggle
          fork={fork.fork}
          feature='syncDefaultBranch'
          enabled={fork.syncDefaultBranch}
          label='Sync the default branch with upstream'
          description='Fast-forward the fork’s default branch after a PR into the upstream default branch merges.'
        />
      </div>
    </li>
  )
}

function FeatureToggle({
  fork,
  feature,
  enabled,
  label,
  description
}: {
  fork: string
  feature: 'deleteMergedBranch' | 'syncDefaultBranch'
  enabled: boolean
  label: string
  description: string
}) {
  const form = useForm(
    '/settings/extras?setFeature',
    { fork, feature, enabled },
    { throwOnError: false }
  )

  return (
    <Form
      form={form}
      className='form-alert flex items-start gap-3'
      renderError={renderFormSignInError('/settings/extras')}
    >
      <input
        type='checkbox'
        role='switch'
        aria-label={label}
        className='mt-1'
        checked={form.data.enabled}
        disabled={form.pending}
        onChange={event => {
          form.setData('enabled', event.target.checked)
          form.post(new FormData())
        }}
      />
      <span className='flex flex-col gap-1'>
        <span className='text-sm font-medium'>{label}</span>
        <span className='text-xs text-neutral-500'>{description}</span>
      </span>
      <span className='sr-only' aria-live='polite'>
        {form.pending ? 'Saving' : form.wasSuccessful ? 'Saved' : ''}
      </span>
    </Form>
  )
}

function AddFork({ availableForks }: { availableForks: string[] }) {
  const form = useForm(
    '/settings/extras?addFork',
    { fork: '' },
    { throwOnError: false, resetOnSuccess: true }
  )

  return (
    <Form
      form={form}
      className='form-alert flex flex-col gap-3 border-t border-neutral-500/15 pt-4'
      renderError={renderFormSignInError('/settings/extras')}
    >
      <label className='flex flex-col gap-1.5 text-sm'>
        <span className='font-medium'>Add a fork</span>
        <span className='text-neutral-500'>Use the full owner/repo name.</span>
        <span className='input'>
          <span className='i-lucide-git-fork shrink-0 text-neutral-500' />
          <input
            list='extras-fork-options'
            value={form.data.fork}
            onChange={event => form.setData('fork', event.target.value)}
            placeholder='owner/repo'
            className='min-w-0 flex-1 bg-transparent outline-none'
          />
        </span>
        <datalist id='extras-fork-options'>
          {availableForks.map(fork => (
            <option key={fork} value={fork} />
          ))}
        </datalist>
      </label>
      <button type='submit' className='btn-outline self-start' disabled={form.pending}>
        <span className='i-lucide-plus' />
        {form.pending ? 'Adding' : 'Add fork'}
      </button>
    </Form>
  )
}

function Section({
  title,
  description,
  children
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <section className='card flex flex-col gap-4 p-5'>
      <div className='flex flex-col gap-1'>
        <h2 className='font-medium'>{title}</h2>
        {description && <p className='text-sm text-neutral-500'>{description}</p>}
      </div>
      {children}
    </section>
  )
}
