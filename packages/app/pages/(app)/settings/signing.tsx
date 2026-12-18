import { Form, useForm } from '@void/react'
import { useState } from 'react'
import type { ReactNode } from 'react'

import { renderFormSignInError } from '../../../src/components/github-sign-in.tsx'
import type { PublicSigningKey } from '../../../src/signing-key.ts'
import type { Props } from './signing.server.ts'

export default function SigningSettingsPage({
  signingKey,
  configured,
  emails,
  allowUnsignedRebases
}: Props) {
  return (
    <div className='flex flex-col gap-6'>
      <Section
        title='Signing key'
        description='Web rebases drop signatures. A key here signs the new commits as you. forkstack rebase uses your own git setup.'
      >
        {!configured && (
          <p className='text-sm text-neutral-500'>
            This forkstack server has no SIGNING_KEY_SECRET, so it can&apos;t store signing keys.
          </p>
        )}
        {configured &&
          (signingKey ? <KeyDetails signingKey={signingKey} /> : <CreateKey emails={emails} />)}
      </Section>
      <Section title='Signature protection'>
        <UnsignedRebases key={String(allowUnsignedRebases)} enabled={allowUnsignedRebases} />
      </Section>
    </div>
  )
}

function UnsignedRebases({ enabled }: { enabled: boolean }) {
  const form = useForm(
    '/settings/signing?unsigned',
    { allowUnsignedRebases: enabled },
    { throwOnError: false }
  )

  return (
    <Form
      form={form}
      className='form-alert flex flex-col items-start gap-4'
      renderError={renderFormSignInError('/settings/signing')}
    >
      <label className='flex cursor-pointer items-start gap-2 text-sm'>
        <input
          type='checkbox'
          className='mt-1 accent-neutral-900 dark:accent-white'
          checked={form.data.allowUnsignedRebases}
          disabled={form.pending}
          onChange={event => form.setData('allowUnsignedRebases', event.target.checked)}
        />
        <span className='flex flex-col gap-1'>
          <span className='font-medium'>Allow unsigned rebases</span>
          <span className='text-neutral-500'>
            If you have no signing key, let forkstack remove signatures from rewritten commits
            without asking. Applies to manual and automatic rebases across all your stacks. Branches
            that require signatures stay protected.
          </span>
        </span>
      </label>
      <button
        type='submit'
        className='btn-outline'
        disabled={form.pending || form.data.allowUnsignedRebases === enabled}
      >
        {form.pending ? 'Saving…' : 'Save changes'}
      </button>
    </Form>
  )
}

function CreateKey({ emails }: { emails: string[] }) {
  const form = useForm(
    '/settings/signing?create',
    { email: emails[0] ?? '' },
    { throwOnError: false }
  )

  return (
    <Form
      form={form}
      className='form-alert flex flex-col items-start gap-3'
      renderError={renderFormSignInError('/settings/signing')}
    >
      <label className='flex w-full flex-col gap-1.5 text-sm'>
        <span className='font-medium'>Committer email</span>
        <span className='text-neutral-500'>The noreply address keeps your email private.</span>
        <span className='input'>
          <span className='i-lucide-mail shrink-0 text-neutral-500' />
          <select
            value={form.data.email}
            onChange={event => form.setData('email', event.target.value)}
            className='min-w-0 flex-1 bg-transparent outline-none'
          >
            {emails.map(email => (
              <option key={email} value={email}>
                {email}
              </option>
            ))}
          </select>
        </span>
      </label>
      <button type='submit' className='btn-solid' disabled={form.pending}>
        <span className='i-lucide-key-round' />
        Generate key
      </button>
    </Form>
  )
}

function KeyDetails({ signingKey }: { signingKey: PublicSigningKey }) {
  const form = useForm('/settings/signing?remove', {}, { throwOnError: false })
  const [copied, setCopied] = useState(false)

  async function copy() {
    await navigator.clipboard.writeText(signingKey.publicKey)
    setCopied(true)
  }

  return (
    <div className='flex flex-col gap-4'>
      <p className='text-sm'>
        Signs as {signingKey.name} <span className='font-mono'>&lt;{signingKey.email}&gt;</span>.
        Until this public key is on your GitHub account as a GPG key, forkstack stops a rebase
        before it moves any branch.
      </p>
      <textarea
        readOnly
        value={signingKey.publicKey}
        rows={10}
        aria-label='Public key'
        className='w-full resize-none rounded-lg border border-neutral-500/25 bg-transparent p-3 font-mono text-xs'
      />
      <div className='flex flex-wrap gap-3'>
        <button type='button' className='btn-outline' onClick={() => void copy()}>
          <span className={copied ? 'i-lucide-check' : 'i-lucide-copy'} />
          {copied ? 'Copied' : 'Copy public key'}
        </button>
        <a
          href='https://github.com/settings/gpg/new'
          target='_blank'
          rel='noreferrer'
          className='btn-outline'
        >
          <span className='i-lucide-external-link' />
          Add to GitHub
        </a>
      </div>
      <Form form={form} className='form-alert flex flex-col items-start gap-2 pt-2'>
        <p className='text-sm text-neutral-500'>
          Deleting the key stops forkstack from signing. Remove it on GitHub too, so it is no longer
          trusted for new commits.
        </p>
        <button type='submit' className='btn-danger' disabled={form.pending}>
          <span className='i-lucide-trash-2' />
          Delete key
        </button>
      </Form>
    </div>
  )
}

function Section({
  title,
  description,
  children
}: {
  title: string
  description?: string
  children: ReactNode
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
