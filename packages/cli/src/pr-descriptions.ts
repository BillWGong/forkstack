import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'

import { execInteractive } from './exec.ts'
import { git } from './git.ts'
import { getPrTemplate } from './github.ts'

export interface PrDescription {
  title: string
  body: string
}

export async function readDescriptions(file: string, branches: string[]) {
  const markdown = file === '-' ? await text(process.stdin) : await readFile(file, 'utf8')
  return parseDescriptions(markdown, branches)
}

export async function withEditedDescriptions(
  upstream: string,
  prs: { name: string; title: string }[],
  submit: (descriptions: Map<string, PrDescription>) => Promise<void>
) {
  const editor = await git('var', 'GIT_EDITOR').catch(() => '')
  if (!editor) {
    throw new Error('Set GIT_EDITOR or use `--body-file` to write PR descriptions.')
  }
  const template = await getPrTemplate(upstream)
  const markdown = prs
    .map(pr => `<!-- forkstack: ${pr.name} -->\n${pr.title}\n\n${template}`)
    .join('\n\n')

  const dir = await mkdtemp(join(tmpdir(), 'forkstack-'))
  const file = join(dir, 'prs.md')
  let keepDraft = false
  try {
    await writeFile(file, markdown)
    // A one-off Git alias runs the editor in Git's shell (also on Windows) and returns its exit status.
    const args = ['-c', `alias.forkstack-edit=!${editor}`, 'forkstack-edit', file]
    const edited = await execInteractive('git', args)
    // Once the editor returns, even a read or validation error must leave the user's work intact.
    keepDraft = true
    const draft = await readFile(file, 'utf8')
    keepDraft = Boolean(draft.trim()) && (edited || draft !== markdown)
    if (!edited) {
      throw new Error('The editor exited with an error. Nothing was pushed.')
    }
    if (!keepDraft) {
      throw new Error('Submission cancelled. Nothing was pushed.')
    }

    const descriptions = parseDescriptions(
      draft,
      prs.map(pr => pr.name)
    )
    await submit(descriptions)
    keepDraft = false
  } catch (error) {
    if (!keepDraft) {
      throw error
    }
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      `${message}\nDraft saved. To retry, replace --edit with --body-file "${file}" and keep your other options.`,
      { cause: error }
    )
  } finally {
    if (!keepDraft) {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

// Match by branch so reordering sections never sends a description to the wrong PR.
function parseDescriptions(markdown: string, branches: string[]) {
  const sections = markdown
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .split(/^(?=<!--[ \t]*forkstack:)/m)
  const descriptions = new Map<string, PrDescription>()
  for (const section of sections) {
    if (!section.trim()) {
      continue
    }
    const [header, title = '', ...body] = section.split('\n')
    const branch = /^<!--\s*forkstack:\s*(\S+?)\s*-->$/.exec(header.trim())?.[1]
    if (!branch) {
      throw new Error('Start each PR with `<!-- forkstack: branch-name -->` on its own line.')
    }
    if (!branches.includes(branch)) {
      throw new Error(`Branch \`${branch}\` is not in this stack.`)
    }
    if (descriptions.has(branch)) {
      throw new Error(`Found more than one description for \`${branch}\`.`)
    }
    if (!title.trim()) {
      throw new Error(`Give \`${branch}\` a PR title on the line after its branch name.`)
    }
    descriptions.set(branch, {
      title: title.trim(),
      body: body.join('\n').replace(/^\n+/, '').trimEnd()
    })
  }
  return descriptions
}
