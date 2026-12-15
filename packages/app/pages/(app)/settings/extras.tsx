import { action, Link, useNavigation } from '@void/react'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'

import { renderFormSignInError } from '../../../src/components/github-sign-in.tsx'
import { readExpanded, rememberExpanded } from '../../../src/extras-expansion.ts'
import type { Props } from './extras.server.ts'

import './extras.css'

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

// Use the server snapshot until hydration, then restore this browser's selection once.
const noSubscription = () => () => {}

export default function ExtrasSettingsPage({
  forks: initial,
  availableForks,
  expansionKey
}: Props) {
  const [forks, setForks] = useState(initial)
  const [inserted, setInserted] = useState('')
  const [expanded, setExpanded] = useState<string[] | null>(null)
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false
  )
  const saved = useMemo(
    () => (hydrated ? readExpanded(expansionKey) : null),
    [hydrated, expansionKey]
  )
  const visible = expanded ?? saved ?? initial.slice(0, 1).map(item => item.fork)

  useLayoutEffect(() => {
    if (hydrated) {
      document.querySelector('#extras-before-paint')?.remove()
    }
  }, [hydrated])

  function show(names: string[]) {
    setExpanded(names)
    rememberExpanded(expansionKey, names)
  }

  function toggle(name: string) {
    show(visible.includes(name) ? visible.filter(n => n !== name) : [...visible, name])
  }

  function add(item: Fork) {
    setInserted(item.fork)
    setForks(items => [item, ...items.filter(f => f.fork !== item.fork)])
    show([item.fork, ...visible.filter(name => name !== item.fork)])
  }

  function update(fork: string, key: Rule['key'], value: boolean) {
    setForks(items => items.map(item => (item.fork === fork ? { ...item, [key]: value } : item)))
  }

  return (
    <section className='card extras flex flex-col gap-4 p-5'>
      <header className='relative flex flex-col gap-1'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='font-medium'>After a PR merges</h2>
          <AddFork forks={forks} availableForks={availableForks} onAdd={add} />
        </div>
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
      <ul className='-mb-4'>
        {forks.length === 0 && (
          <li className='pb-4 text-sm text-neutral-500'>
            Add a fork to configure branch cleanup and sync.
          </li>
        )}
        {forks.map(item => (
          <ForkRow
            key={item.fork}
            item={item}
            inserted={item.fork === inserted}
            open={visible.includes(item.fork)}
            toggle={() => toggle(item.fork)}
            update={update}
          />
        ))}
      </ul>
    </section>
  )
}

function Repo({ name }: { name: string }) {
  return (
    <span className='min-w-0 truncate font-mono text-sm' title={name}>
      {name}
    </span>
  )
}

type Update = (name: string, key: Rule['key'], value: boolean) => void

function ForkRow({
  item,
  inserted,
  open,
  toggle,
  update
}: {
  item: Fork
  inserted: boolean
  open: boolean
  toggle: () => void
  update: Update
}) {
  const id = useId()
  const active = rules.filter(rule => item[rule.key])
  return (
    <li
      className='repo-row border-t border-neutral-500/15'
      data-fork={item.fork}
      data-new={inserted}
      data-open={open}
    >
      <div className='min-w-0 overflow-clip'>
        <button
          className='group flex w-full cursor-pointer items-center gap-2 py-3.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-neutral-500 focus-visible:-outline-offset-2'
          aria-controls={id}
          aria-expanded={open}
          onClick={toggle}
        >
          <span className='disclosure i-lucide-chevron-right shrink-0 text-neutral-500 group-hover:text-current motion-safe:transition-transform' />
          <Repo name={item.fork} />
          <span className='summary ml-auto shrink-0 text-xs text-neutral-500' aria-hidden={open}>
            {active.map(rule => rule.summary).join(' · ') || 'Off'}
          </span>
        </button>
        <div className='fold' inert={!open} id={id}>
          <div className='min-h-0 overflow-hidden'>
            <div className='flex flex-col gap-4 pb-5 pl-5.5'>
              {rules.map(rule => (
                <Setting key={rule.key} item={item} rule={rule} update={update} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </li>
  )
}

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
            <span className='i-lucide-loader-circle absolute right-full mr-1 text-neutral-500 motion-safe:animate-spin delayed-spinner' />
          )}
        </span>
      </button>
      {error && (
        <div role='alert'>{renderFormSignInError('/settings/extras')({ message: error })}</div>
      )}
    </div>
  )
}

function forkChoices(query: string, forks: Fork[], availableForks: string[]) {
  const name = query
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\/$/, '')
    .replace(/\.git$/i, '')
  const configured = new Set(forks.map(f => f.fork.toLowerCase()))
  const exists = (s: string) => configured.has(s.toLowerCase())
  const choices = availableForks.filter(
    f => !exists(f) && f.toLowerCase().includes(name.toLowerCase())
  )
  if (
    /^[\w.-]+\/[\w.-]+$/.test(name) &&
    !exists(name) &&
    !choices.some(f => f.toLowerCase() === name.toLowerCase())
  ) {
    choices.unshift(name)
  }
  return { choices, alreadyAdded: exists(name) }
}

function AddFork({
  forks,
  availableForks,
  onAdd
}: Pick<Props, 'forks' | 'availableForks'> & { onAdd: (item: Fork) => void }) {
  const id = useId()
  const { state } = useNavigation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(0)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    function dismiss(e: Event) {
      if (!box.current?.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    if (open) {
      input.current?.focus({ preventScroll: true })
      document.addEventListener('pointerdown', dismiss)
      document.addEventListener('focusin', dismiss)
    }
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])
  const { choices, alreadyAdded } = forkChoices(query, forks, availableForks)

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  async function add(fork: string) {
    if (!fork || pending || state !== 'idle') {
      return
    }
    setPending(fork)
    setError('')
    try {
      const reply = await action('/settings/extras?addFork', { data: { fork } })
      if (!reply.ok) {
        throw new Error(reply.error.message)
      }
      if (!reply.result) {
        throw new Error('Could not add this fork.')
      }
      close()
      onAdd(reply.result)
    } catch (error_) {
      setError(error_ instanceof Error ? error_.message : 'Could not add this fork.')
    } finally {
      setPending('')
    }
  }

  return (
    <div
      ref={box}
      className='shrink-0'
      onKeyDown={e => {
        if (e.key === 'Escape') {
          close()
        }
      }}
    >
      <button
        className='btn-outline cursor-pointer'
        aria-expanded={open}
        aria-haspopup='dialog'
        ref={trigger}
        onClick={() => {
          setQuery('')
          setError('')
          setCurrent(0)
          setOpen(!open)
        }}
      >
        <span className='i-lucide-plus' />
        Add fork
      </button>
      {open && (
        <div
          className='picker card form-alert absolute right-0 top-full z-10 mt-2 flex flex-col gap-2 bg-white p-2 dark:bg-neutral-900'
          role='dialog'
          aria-label='Add fork'
        >
          <div className='input'>
            <span className='i-lucide-search shrink-0 text-neutral-500' />
            <input
              ref={input}
              className='min-w-0 flex-1 bg-transparent outline-none'
              role='combobox'
              aria-expanded='true'
              aria-controls={id}
              aria-autocomplete='list'
              aria-activedescendant={choices.length > 0 ? id + current : undefined}
              placeholder='Search or paste owner/repo'
              aria-label='Search forks'
              value={query}
              autoComplete='off'
              spellCheck={false}
              onChange={e => {
                setQuery(e.target.value)
                setCurrent(0)
                setError('')
              }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) {
                  return
                }
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void add(choices[current])
                }
                if (['ArrowDown', 'ArrowUp'].includes(e.key) && choices.length > 0) {
                  e.preventDefault()
                  const next =
                    (current + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
                  setCurrent(next)
                  const options = box.current?.querySelectorAll('[role=option]')
                  options?.[next]?.scrollIntoView({ block: 'nearest' })
                }
              }}
            />
            <button
              className='flex cursor-pointer text-neutral-500 hover:text-current'
              aria-label='Close'
              onClick={close}
            >
              <span className='i-lucide-x' />
            </button>
          </div>
          <ForkOptions
            id={id}
            choices={choices}
            alreadyAdded={alreadyAdded}
            current={current}
            setCurrent={setCurrent}
            pending={pending}
            add={add}
          />
          {error && (
            <div role='alert'>{renderFormSignInError('/settings/extras')({ message: error })}</div>
          )}
        </div>
      )}
    </div>
  )
}

function ForkOptions({
  id,
  choices,
  alreadyAdded,
  current,
  setCurrent,
  pending,
  add
}: {
  id: string
  choices: string[]
  alreadyAdded: boolean
  current: number
  setCurrent: (index: number) => void
  pending: string
  add: (name: string) => Promise<void>
}) {
  return (
    <>
      <ul className='max-h-56 overflow-auto' id={id} role='listbox' aria-label='Available forks'>
        {choices.map((choice, i) => (
          <li
            key={choice}
            id={id + i}
            role='option'
            className='flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm aria-selected:bg-neutral-500/10'
            aria-selected={current === i}
            onMouseMove={() => setCurrent(i)}
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              void add(choice)
            }}
          >
            <span className='i-lucide-git-fork shrink-0 text-neutral-500' />
            <Repo name={choice} />
            <span
              className={`ml-auto shrink-0 text-neutral-500 ${
                pending === choice
                  ? 'i-lucide-loader-circle animate-spin'
                  : current === i
                    ? 'i-lucide-corner-down-left'
                    : 'i-lucide-plus'
              }`}
            />
          </li>
        ))}
      </ul>
      {choices.length === 0 && (
        <p className='px-2 pb-2 text-sm text-neutral-500'>
          {alreadyAdded ? 'This fork is already listed.' : 'Enter owner/repo to add a fork.'}
        </p>
      )}
    </>
  )
}
