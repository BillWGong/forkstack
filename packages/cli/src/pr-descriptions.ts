import { readFile } from 'node:fs/promises'
import { text } from 'node:stream/consumers'

interface Description {
  title: string
  body: string
}

// Match by branch so reordering sections never sends a description to the wrong PR.
export async function readDescriptions(file: string, branches: string[]) {
  const markdown = file === '-' ? await text(process.stdin) : await readFile(file, 'utf8')
  const sections = markdown
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .split(/^(?=<!--[ \t]*forkstack:)/m)
  const descriptions = new Map<string, Description>()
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
