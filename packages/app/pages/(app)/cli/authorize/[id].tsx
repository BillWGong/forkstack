import { Form, useForm, useShared } from '@void/react'

import { ReauthorizeButton } from '../../../../src/components/reauthorize.tsx'
import { formatIdentity } from '../../../../src/identity.ts'
import type { Props } from './[id].server.ts'

export default function CliAuthorizePage({ id, code, hasGrant }: Props) {
  const { profile } = useShared()
  const form = useForm('/cli/authorize/[id]?approve', {}, { params: { id }, throwOnError: false })

  return (
    <section className='card mx-auto flex max-w-md flex-col gap-4 p-6'>
      <h1 className='text-lg font-semibold'>Sign in to the forkstack CLI</h1>
      {hasGrant ? (
        <>
          <p className='text-sm text-neutral-500'>
            Check that your terminal shows this code. Once you authorize it, the CLI manages your
            stacks as {profile && formatIdentity(profile.login, profile.name)}.
          </p>
          <p className='font-mono text-2xl tracking-widest'>{code}</p>
          <Form form={form} className='form-alert flex flex-col gap-2'>
            <button type='submit' className='btn-solid self-start' disabled={form.pending}>
              <span className='i-lucide-terminal' />
              Authorize CLI
            </button>
          </Form>
        </>
      ) : (
        <>
          <p className='text-sm text-neutral-500'>
            forkstack no longer has your GitHub sign-in, which the CLI needs to rebase and link
            stacks. Sign in with GitHub again, then authorize the CLI.
          </p>
          <ReauthorizeButton callbackURL={`/cli/authorize/${id}`} />
        </>
      )}
    </section>
  )
}
