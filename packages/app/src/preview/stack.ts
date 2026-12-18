import type { PullRequest } from '@forkstack/core/discovery'
import { icons } from '@iconify-json/octicon/icons.json'
import { html, raw } from 'void/html'

import logo from '../../public/favicon.svg?raw'
import { previewState } from './revision.ts'

import styles from './stack.css?raw'

type PreviewPr = Pick<PullRequest, 'number' | 'title' | 'state' | 'isDraft'>

const states = {
  OPEN: { label: 'Open', icon: icons['git-pull-request-16'] },
  DRAFT: { label: 'Draft', icon: icons['git-pull-request-draft-16'] },
  MERGED: { label: 'Merged', icon: icons['git-merge-16'] },
  CLOSED: { label: 'Closed', icon: icons['git-pull-request-closed-16'] }
}

function row(pr: PreviewPr) {
  const state = states[previewState(pr)]
  return html`<li class="${state.label}">
    <svg viewBox="0 0 16 16">${raw(state.icon.body)}</svg>
    <code>#${pr.number}</code>
    <span dir="auto">${pr.title}</span>
    <b>${state.label}</b>
  </li>`
}

function foldedRow(hidden: PreviewPr[]) {
  const counts = new Map<string, number>()
  for (const pr of hidden) {
    const { label } = states[previewState(pr)]
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const summary = Array.from(
    counts,
    ([label, count]) =>
      html`<b class="${label}">${counts.size === 1 ? label : `${count} ${label}`}</b>`
  )
  return html`<li class="more">
    <svg viewBox="0 0 16 16">${raw(icons['kebab-horizontal-16'].body)}</svg>
    <span>${hidden.length} more pull requests</span>
    <div>${summary}</div>
  </li>`
}

// GitHub data arrives bottom first. Keep both ends of long stacks in the same order as View stack.
function rows(prs: PreviewPr[]) {
  const stack = prs.toReversed()
  if (stack.length <= 5) {
    return stack.map(row)
  }

  return [...stack.slice(0, 2).map(row), foldedRow(stack.slice(2, -2)), ...stack.slice(-2).map(row)]
}

export function stackPreview(repo: string, prs: PreviewPr[], layout: 'og' | 'twitter' = 'og') {
  // X places its own title over the lower left, so move the count up on that card.
  const count = html`<span>${prs.length} pull request${prs.length === 1 ? '' : 's'}</span>`
  return html`<style>
      ${raw(styles)}
    </style>
    <article class="${layout}${prs.length <= 3 ? ' short' : ''}">
      <header>
        <h1>${repo}</h1>
        ${layout === 'twitter' ? count : ''}
      </header>
      <ol>
        ${rows(prs)}
      </ol>
      <footer>${layout === 'og' ? count : ''} ${raw(logo)} forkstack</footer>
    </article>`
}
