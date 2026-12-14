import { icons } from '@iconify-json/octicon/icons.json'

import type { DiffSize } from './github.ts'

export type Theme = 'light' | 'dark'

interface Palette {
  text: string
  border: string
  added: string
  deleted: string
}

// The same Tailwind shades the dashboard uses, so the button reads like its `btn-outline`.
const PALETTES: Record<Theme, Palette> = {
  light: { text: '#171717', border: '#d4d4d4', added: '#15803d', deleted: '#b91c1c' },
  dark: { text: '#f5f5f5', border: '#404040', added: '#4ade80', deleted: '#f87171' }
}

const HEIGHT = 32
const PADDING = 12
const ICON_SIZE = 16
const GAP = 8
const FONT_SIZE = 14
const DIVIDER_GAP = 10

// An image can't load web fonts, so the label uses the system font stack GitHub uses for its own buttons.
const SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"

// An image can't measure text either, so the width comes from Helvetica's character widths (per 1000 units of font size).
const NARROW_CHARS = new Set(['i', 'j', 'l', 'f', 't', 'r', ' ', "'"])
const NARROW_WIDTH = 280
const WIDE_WIDTH = 720
const DEFAULT_WIDTH = 560

export function renderReviewButton(theme: Theme, size?: DiffSize): string {
  return renderButton('Review diff', 'file-diff-16', PALETTES[theme], size)
}

export function renderStackButton(theme: Theme): string {
  return renderButton('View stack', 'stack-16', PALETTES[theme])
}

export function renderRebaseButton(theme: Theme): string {
  return renderButton('Rebase stack', 'sync-16', PALETTES[theme])
}

// Draws an outline button, like the dashboard's `btn-outline`.
function renderButton(label: string, icon: string, palette: Palette, size?: DiffSize) {
  const textX = PADDING + ICON_SIZE + GAP
  const labelEnd = Math.ceil(textX + measureText(label))
  const stats = size && renderDiffSize(size, palette, labelEnd + DIVIDER_GAP)
  const width = labelEnd + (stats?.width ?? 0) + PADDING

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}">`,
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${HEIGHT - 1}" rx="6" fill="none" stroke="${palette.border}"/>`,
    renderIcon(icon, PADDING, (HEIGHT - ICON_SIZE) / 2, palette.text),
    `<text x="${textX}" y="${HEIGHT / 2 + 5}" font-family="${SANS}" font-size="${FONT_SIZE}" font-weight="500" fill="${palette.text}">${escapeXml(label)}</text>`,
    ...(stats ? [stats.svg] : []),
    '</svg>'
  ].join('\n')
}

function renderDiffSize(size: DiffSize, palette: Palette, dividerX: number) {
  const parts = []
  if (size.partial) {
    parts.push({ text: '300+ files', color: palette.text })
  } else {
    if (size.additions) {
      parts.push({ text: `+${size.additions.toLocaleString('en-US')}`, color: palette.added })
    }
    if (size.deletions) {
      parts.push({ text: `−${size.deletions.toLocaleString('en-US')}`, color: palette.deleted })
    }
  }
  if (parts.length === 0) {
    return null
  }

  const text = parts.map(part => part.text).join(' ')
  const spans = parts.map(part => `<tspan fill="${part.color}">${part.text}</tspan>`)
  const width = Math.ceil(measureText(text))
  return {
    width: DIVIDER_GAP * 2 + width,
    svg: [
      `<path d="M${dividerX + 0.5} 10v12" stroke="${palette.border}"/>`,
      `<text x="${dividerX + DIVIDER_GAP}" y="${HEIGHT / 2 + 4.5}" textLength="${width}" lengthAdjust="spacingAndGlyphs" font-family="${SANS}" font-size="13" font-weight="500">${spans.join(' ')}</text>`
    ].join('\n')
  }
}

function measureText(text: string) {
  let units = 0
  for (const char of text) {
    units += charWidth(char)
  }
  return (units / 1000) * FONT_SIZE
}

// Uppercase letters and `w`/`m` are wide, while letters like `i` and `f` take half the usual space.
function charWidth(char: string) {
  if (NARROW_CHARS.has(char)) {
    return NARROW_WIDTH
  }
  if (char === 'w' || char === 'm' || char !== char.toLowerCase()) {
    return WIDE_WIDTH
  }
  return DEFAULT_WIDTH
}

// Octicon bodies paint with `currentColor`, so the nested SVG's `color` sets the icon's color.
function renderIcon(name: string, x: number, y: number, color: string) {
  const body = icons[name as keyof typeof icons].body
  return `<svg x="${x}" y="${y}" width="${ICON_SIZE}" height="${ICON_SIZE}" viewBox="0 0 16 16" color="${color}">${body}</svg>`
}

function escapeXml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
