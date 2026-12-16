import { action, Link, useNavigation } from '@void/react'
import { useId, useState } from 'react'

import { renderFormSignInError } from '../../../src/components/github-sign-in.tsx'
import type { Props } from './extras.server.ts'

const rules = [
  {
    key: 'deleteMergedBranch',
    title: 'Delete merged branches',
    summary: 'Cleanup',
    note: 'Keeps branches with new commits.'
  },
  {
    key: 'syncDefaultBranch',
    title: 'Sync with upstream',
    summary: 'Sync',
    note: 'Fast-forwards your default branch.'
  }
] as const
type Fork = Props['forks'][number]
type Rule = (typeof rules)[number]

const renderError = renderFormSignInError('/settings/extras')

export default function ExtrasSettingsPage({ forks: initial, availableForks }: Props) {
  const [forks, setForks] = useState(initial)

  function add(item: Fork) {
    setForks(items => [item, ...items.filter(f => f.fork !== item.fork)])
  }

  function update(fork: string, key: Rule['key'], value: boolean) {
    setForks(items => items.map(item => (item.fork === fork ? { ...item, [key]: value } : item)))
  }

  return (
    <section className='card flex flex-col gap-4 p-5'>
      <header className='flex flex-col gap-1'>
        <h2 className='font-medium'>After a PR merges</h2>
        <p className='text-sm text-neutral-500'>
          Clean up merged branches and keep your fork in sync with upstream.{' '}
          <Link
            href='/docs/extras'
            className='whitespace-nowrap text-current underline underline-offset-4'
          >
            How it works
          </Link>
        </p>
      </header>
      <AddFork forks={forks} availableForks={availableForks} onAdd={add} />
      {forks.length === 0 && (
        <p className='text-sm text-neutral-500'>Add a fork to configure branch cleanup and sync.</p>
      )}
      <div className='-mb-4'>
        {forks.map((item, index) => (
          <details
            key={item.fork}
            open={index === 0}
            className='group border-t border-neutral-500/15'
          >
            <summary className='flex cursor-pointer list-none items-center gap-2 py-3.5 text-sm [&::-webkit-details-marker]:hidden'>
              <span className='i-lucide-chevron-right shrink-0 text-neutral-500 motion-safe:transition-transform group-open:rotate-90' />
              <span
                className='min-w-0 truncate font-mono group-open:whitespace-normal group-open:break-all'
                title={item.fork}
              >
                {item.fork}
              </span>
              <span className='ml-auto shrink-0 text-xs text-neutral-500 group-open:hidden'>
                {rules
                  .filter(rule => item[rule.key])
                  .map(rule => rule.summary)
                  .join(' · ') || 'Off'}
              </span>
            </summary>
            <div className='flex flex-col gap-4 pb-5 pl-5.5'>
              {rules.map(rule => (
                <Setting key={rule.key} item={item} rule={rule} update={update} />
              ))}
            </div>
          </details>
        ))}
      </div>
    </section>
  )
}

function AddFork({ forks, availableForks, onAdd }: Props & { onAdd: (item: Fork) => void }) {
  const configured = new Set(forks.map(item => item.fork.toLowerCase()))
  const choices = availableForks.filter(name => !configured.has(name.toLowerCase()))
  const id = useId()
  const { state } = useNavigation()
  const [fork, setFork] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function add() {
    if (!fork.trim() || pending || state !== 'idle') {
      return
    }
    setPending(true)
    setError('')
    try {
      const reply = await action('/settings/extras?addFork', { data: { fork } })
      if (!reply.ok) {
        throw new Error(reply.error.message)
      }
      if (!reply.result) {
        throw new Error('Could not add this fork.')
      }
      onAdd(reply.result)
      setFork('')
    } catch (error_) {
      setError(error_ instanceof Error ? error_.message : 'Could not add this fork.')
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      className='form-alert flex flex-col gap-2'
      onSubmit={event => {
        event.preventDefault()
        void add()
      }}
    >
      <div className='flex flex-wrap items-center gap-2'>
        <label className='input min-w-0 flex-1 basis-44'>
          <span className='i-lucide-git-fork shrink-0 text-neutral-500' />
          <input
            className='min-w-0 flex-1 bg-transparent outline-none max-sm:text-base'
            aria-label='Search forks'
            placeholder='Search or paste owner/repo'
            autoComplete='off'
            spellCheck={false}
            list={id}
            value={fork}
            disabled={pending}
            onChange={event => {
              setFork(event.target.value)
              setError('')
            }}
          />
        </label>
        <datalist id={id}>
          {choices.map(name => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <button
          type='submit'
          className='btn-outline'
          disabled={!fork.trim() || pending || state !== 'idle'}
        >
          <span
            className={
              pending ? 'i-lucide-loader-circle motion-safe:animate-spin' : 'i-lucide-plus'
            }
          />
          Add fork
        </button>
      </div>
      {error && <div role='alert'>{renderError({ message: error })}</div>}
    </form>
  )
}

type Update = (name: string, key: Rule['key'], value: boolean) => void

function Setting({ item, rule, update }: { item: Fork; rule: Rule; update: Update }) {
  const { state } = useNavigation()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const id = useId()
  const enabled = item[rule.key]

  async function change() {
    if (pending || state !== 'idle') {
      return
    }
    setPending(true)
    setError('')
    update(item.fork, rule.key, !enabled)
    try {
      const reply = await action('/settings/extras?setFeature', {
        data: { fork: item.fork, feature: rule.key, enabled: !enabled }
      })
      if (!reply.ok) {
        throw new Error(reply.error.message)
      }
    } catch (error_) {
      update(item.fork, rule.key, enabled)
      setError(error_ instanceof Error ? error_.message : 'Could not save this setting.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className='form-alert'>
      <button
        className='flex w-full cursor-pointer items-center justify-between gap-4 rounded-md text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-neutral-500'
        role='switch'
        aria-label={rule.title}
        aria-describedby={id}
        aria-checked={enabled}
        aria-disabled={pending || state !== 'idle'}
        onClick={() => {
          void change()
        }}
      >
        <span className='flex min-w-0 flex-col gap-1'>
          <span className='font-medium'>{rule.title}</span>
          <span className='text-sm text-neutral-500' id={id}>
            {rule.note}
          </span>
        </span>
        <span
          className={`relative flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 motion-safe:transition-colors ${
            enabled ? 'bg-neutral-900 dark:bg-white' : 'bg-neutral-500/75'
          }`}
          aria-hidden='true'
        >
          <span
            className={`size-4 rounded-full bg-white dark:bg-neutral-950 motion-safe:transition-transform ${
              enabled ? 'translate-x-4' : ''
            }`}
          />
          {pending && (
            <span className='i-lucide-loader-circle absolute right-full mr-1 text-neutral-500 motion-safe:animate-spin' />
          )}
        </span>
      </button>
      {error && <div role='alert'>{renderError({ message: error })}</div>}
    </div>
  )
}
