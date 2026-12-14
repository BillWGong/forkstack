import { expect, it } from 'vite-plus/test'

import { renderReviewButton } from '../src/button.ts'

it.each([
  { additions: 254, deletions: 38, partial: false, label: '+254 −38' },
  { additions: 1234, deletions: 0, partial: false, label: '+1,234' },
  { additions: 0, deletions: 62, partial: false, label: '−62' },
  { additions: 0, deletions: 0, partial: false, label: '' },
  { additions: 254, deletions: 38, partial: true, label: '300+ files' }
])('shows "$label" on the review button', ({ label, ...size }) => {
  const svg = renderReviewButton('dark', size)
  const text = svg
    .replaceAll(/<[^>]+>/g, '')
    .trim()
    .replaceAll(/\s+/g, ' ')

  expect(text).toBe(`Review diff ${label}`.trim())
})
