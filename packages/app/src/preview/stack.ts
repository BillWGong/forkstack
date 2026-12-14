import type { PullRequest } from '@forkstack/core/discovery'
import { icons } from '@iconify-json/octicon/icons.json'
import { html, raw } from 'void/html'

import logo from '../../public/favicon.svg?raw'

import styles from './stack.css?raw'

type PreviewPr = Pick<PullRequest, 'number' | 'title' | 'state' | 'isDraft'>

const states = {
  OPEN: { label: 'Open', icon: icons['git-pull-request-16'] },
  DRAFT: { label: 'Draft', icon: icons['git-pull-request-draft-16'] },
  MERGED: { label: 'Merged', icon: icons['git-merge-16'] },
  CLOSED: { label: 'Closed', icon: icons['git-pull-request-closed-16'] }
}

function row(pr: PreviewPr) {
  const state = states[pr.state === 'OPEN' && pr.isDraft ? 'DRAFT' : pr.state]
  return html`<li class="${state.label}">
    <svg viewBox="0 0 16 16">${raw(state.icon.body)}</svg>
    <code>#${pr.number}</code>
    <span dir="auto">${pr.title}</span>
    <b>${state.label}</b>
  </li>`
}

// GitHub data arrives bottom first. Keep both ends of long stacks in the same order as View stack.
function rows(prs: PreviewPr[]) {
  const stack = prs.toReversed()
  const hidden = stack.length - 4
  if (hidden <= 0) {
    return stack.map(row)
  }

  return html`${stack.slice(0, 2).map(row)}
    <li class="more">
      <svg viewBox="0 0 16 16">${raw(icons['kebab-horizontal-16'].body)}</svg>
      ${hidden} more pull request${hidden === 1 ? '' : 's'}
    </li>
    ${stack.slice(-2).map(row)}`
}

export function stackPreview(repo: string, prs: PreviewPr[]) {
  return html`<style>
      ${raw(styles)}
    </style>
    <article class="${prs.length <= 2 ? 'large' : ''}">
      <header>
        ${raw(logo)} forkstack
        <span>${prs.length} pull request${prs.length === 1 ? '' : 's'}</span>
      </header>
      <h1>${repo}</h1>
      <ol>
        ${rows(prs)}
      </ol>
    </article>`
}
