import type { CSSProperties } from 'react'

import githubIcon from './github.svg'

const mask = `url(${JSON.stringify(githubIcon)}) no-repeat center / contain`
const style = { mask, WebkitMask: mask } satisfies CSSProperties

// A plain <img> cannot inherit currentColor, so the file is used as a mask and painted with the surrounding text color.
export function GitHubIcon() {
  return (
    <span
      aria-hidden='true'
      className='inline-block size-[1em] shrink-0 bg-current'
      style={style}
    />
  )
}
