import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'

import ExtrasSettingsPage from '../pages/(app)/settings/extras.tsx'

const FORKS = [
  {
    fork: 'BillWGong/forkstack',
    deleteMergedBranch: true,
    syncDefaultBranch: false
  }
]
const AVAILABLE_FORKS = ['BillWGong/forkstack']
const NO_FORKS: typeof FORKS = []
const NO_AVAILABLE_FORKS: string[] = []

vi.mock('../src/components/github-sign-in.tsx', () => ({
  renderFormSignInError: () => (error: Error) => error.message
}))

vi.mock('@void/react', () => ({
  Form: ({ children }: { children: ReactNode }) => <form>{children}</form>,
  useForm: (_url: string, defaults: Record<string, unknown>) => ({
    data: defaults,
    setData: () => {},
    post: () => {},
    pending: false,
    wasSuccessful: false
  })
}))

describe('Extras settings page', () => {
  it('shows the full fork name and both independent switches', () => {
    const html = renderToStaticMarkup(
      <ExtrasSettingsPage forks={FORKS} availableForks={AVAILABLE_FORKS} />
    )

    expect(html).toContain('BillWGong/forkstack')
    expect(html).toContain('Delete the merged PR’s branch')
    expect(html).toContain('Sync the default branch with upstream')
    expect(html).toContain('checked=""')
    expect(html.match(/role="switch"/g)).toHaveLength(2)
    expect(html).toContain('owner/repo')
  })

  it('explains how to add a fork when none is configured', () => {
    const html = renderToStaticMarkup(
      <ExtrasSettingsPage forks={NO_FORKS} availableForks={NO_AVAILABLE_FORKS} />
    )
    expect(html).toContain('A linked stack is not required')
    expect(html).toContain('Add a fork')
  })
})
