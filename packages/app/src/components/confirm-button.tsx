import { Form } from '@void/react'
import { useId, useRef } from 'react'
import type { ComponentProps, ReactNode } from 'react'

import { renderFormSignInError } from './github-sign-in.tsx'
import { PendingIcon } from './stack.tsx'

// Unlinking and removing are quiet until confirmed, and updating is what a changed stack needs next.
const CONFIRM_KINDS = {
  danger: { open: 'btn-ghost', confirm: 'btn-danger' },
  update: { open: 'btn-soft', confirm: 'btn-solid' }
}

// Each action changes what forkstack manages, so it asks first in a dialog that says what changes and what stays.
export function ConfirmButton({
  form,
  callbackURL,
  kind = 'danger',
  openClassName,
  icon,
  label,
  iconOnly = false,
  title,
  confirmLabel,
  pendingLabel,
  preview,
  children
}: {
  form: ComponentProps<typeof Form>['form']
  /** The page to come back to after signing in again. */
  callbackURL: string
  kind?: keyof typeof CONFIRM_KINDS
  openClassName?: string
  icon: string
  label: string
  iconOnly?: boolean
  title: string
  confirmLabel: string
  pendingLabel: string
  /** Shows the result of the action, under the text. */
  preview?: ReactNode
  /** What the action changes, shown under the title. */
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  return (
    <>
      <button
        type='button'
        className={openClassName ?? CONFIRM_KINDS[kind].open}
        disabled={form.pending}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        onClick={() => dialog.current?.showModal()}
      >
        <PendingIcon pending={form.pending} icon={icon} />
        {!iconOnly && label}
      </button>
      {/* The padding sits on the form, so a click that lands on the dialog itself is on the backdrop. */}
      <dialog
        ref={dialog}
        className='dialog'
        aria-labelledby={titleId}
        onClick={event => {
          if (event.target === event.currentTarget && !form.pending) {
            dialog.current?.close()
          }
        }}
      >
        <Form
          form={form}
          className='flex flex-col gap-4 p-5'
          renderError={renderFormSignInError(callbackURL)}
        >
          <div className='flex flex-col gap-2'>
            <h2 id={titleId} className='font-semibold'>
              {title}
            </h2>
            <p className='text-sm text-neutral-500'>{children}</p>
          </div>
          {preview}
          <div className='flex flex-wrap justify-end gap-2'>
            <button
              type='button'
              className='btn-soft'
              disabled={form.pending}
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <button type='submit' className={CONFIRM_KINDS[kind].confirm} disabled={form.pending}>
              <PendingIcon pending={form.pending} icon={icon} />
              {form.pending ? pendingLabel : confirmLabel}
            </button>
          </div>
        </Form>
      </dialog>
    </>
  )
}
