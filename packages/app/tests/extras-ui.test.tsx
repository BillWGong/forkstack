import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'

import ExtrasSettingsPage from '../pages/(app)/settings/extras.tsx'
import { readExpanded, rememberExpanded } from '../src/extras-expansion.ts'

const FORKS = [
  { fork: 'BillWGong/forkstack', deleteMergedBranch: true, syncDefaultBranch: false },
  { fork: 'BillWGong/example', deleteMergedBranch: false, syncDefaultBranch: true }
]
const NO_FORKS: typeof FORKS = []
const AVAILABLE_FORKS: string[] = []

vi.mock('../src/components/github-sign-in.tsx', () => ({
  renderFormSignInError: () => (error: Error) => error.message
}))

vi.mock('@void/react', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useNavigation: () => ({ state: 'idle' })
}))

describe('Extras settings page', () => {
  it('opens the first fork with independent switches and summarizes the collapsed fork', () => {
    const html = renderToStaticMarkup(
      <ExtrasSettingsPage expansionKey='viewer' forks={FORKS} availableForks={AVAILABLE_FORKS} />
    )
    expect(html).toContain('BillWGong/forkstack')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-label="Delete merged branches"')
    expect(html).toContain('aria-label="Sync with upstream"')
    expect(html.match(/aria-checked="(true|false)"/g)?.slice(0, 2)).toEqual([
      'aria-checked="true"',
      'aria-checked="false"'
    ])
    expect(html).toContain('BillWGong/example')
    expect(html).toContain('>Sync</span>')
    expect(html).toContain('href="/docs/extras"')
  })

  it('shows how to add the first fork', () => {
    const html = renderToStaticMarkup(
      <ExtrasSettingsPage expansionKey='viewer' forks={NO_FORKS} availableForks={AVAILABLE_FORKS} />
    )
    expect(html).toContain('Add a fork')
    expect(html).toContain('Add fork')
  })

  it('remembers expanded forks per viewer, including when all forks are collapsed', () => {
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value)
    })
    try {
      const names = FORKS.map(item => item.fork)
      rememberExpanded('one', names)
      expect(readExpanded('two')).toBeNull()
      rememberExpanded('two', [])
      expect(readExpanded('one')).toEqual(names)
      expect(readExpanded('two')).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
