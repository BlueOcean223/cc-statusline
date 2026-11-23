// 把一行状态画成一张 SVG：图标、圆环、细条和文字都在里面，
// 颜色用 prefers-color-scheme 在浅色和深色两套之间切换（Cometix 配色）。

export type Tone =
  | 'model'
  | 'context'
  | 'cache'
  | 'timing'
  | 'tokens'
  | 'quota'
  | 'warn'
  | 'crit'
  | 'run'
  | 'muted'
  | 'cost'
  | 'git'

export type IconName = 'model' | 'git' | 'cache' | 'ttft' | 'speed' | 'cost' | 'timer'

export type Piece =
  | { t: 'icon'; name: IconName }
  | { t: 'ring'; frac: number }
  | { t: 'bar'; frac: number }
  | { t: 'tag'; s: string }
  | { t: 'text'; s: string; tone?: Tone; isDim?: boolean }

export type Seg = { tone: Tone; pieces: Piece[]; title: string }

const LIGHT: Record<Tone | 'sep' | 'off' | 'cut', string> = {
  model: '#c15f3c',
  context: '#8839ef',
  cache: '#1b8fbf',
  timing: '#c4566a',
  tokens: '#158a90',
  quota: '#e0620d',
  warn: '#c9800f',
  crit: '#d20f39',
  run: '#40a02b',
  muted: '#8c8fa1',
  cost: '#c03d8e',
  git: '#3f8f5a',
  sep: '#c9c6bc',
  off: '#e6e2d8',
  cut: '#fffefb',
}

const DARK: typeof LIGHT = {
  model: '#d97757',
  context: '#cba6f7',
  cache: '#89dceb',
  timing: '#f2cdcd',
  tokens: '#94e2d5',
  quota: '#fab387',
  warn: '#f9e2af',
  crit: '#f38ba8',
  run: '#a6e3a1',
  muted: '#7f849c',
  cost: '#f5c2e7',
  git: '#a6d189',
  sep: '#585b70',
  off: '#45475a',
  cut: '#1e1e2e',
}

// Claude 风格的放射星芒：12 道由粗到细的光芒，长短交错。
function burst() {
  const lengths = [10.5, 8.2, 9.6, 7.6, 10.2, 8.6, 10.5, 7.8, 9.4, 8.4, 10, 7.4]
  const r0 = 1.6
  const rays = lengths.map((len, i) => {
    const a = (i * Math.PI) / 6 - Math.PI / 2 + 0.12
    const n = a + Math.PI / 2
    const base = (w: number, r: number) => [
      `${(12 + r * Math.cos(a) + w * Math.cos(n)).toFixed(2)} ${(12 + r * Math.sin(a) + w * Math.sin(n)).toFixed(2)}`,
      `${(12 + r * Math.cos(a) - w * Math.cos(n)).toFixed(2)} ${(12 + r * Math.sin(a) - w * Math.sin(n)).toFixed(2)}`,
    ]
    const [b1, b2] = base(1.05, r0)
    const [t1, t2] = base(0.5, len)

    return `M${b1}L${t1}A0.5 0.5 0 0 0 ${t2}L${b2}Z`
  })

  return `<path d="${rays.join('')}"/><circle cx="12" cy="12" r="2"/>`
}

const ICONS: Record<IconName, string> = {
  model: burst(),
  git: '<path d="M6 3a3 3 0 011 5.83v6.34A3 3 0 115 15.17V8.83A3 3 0 016 3zm12 3a3 3 0 01-1.02 5.83A6 6 0 0111 17h-.17a3 3 0 110-2H11a4 4 0 004-3.83A3 3 0 0118 6z"/>',
  cache:
    '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 8.5c0 1.7 3.6 3 8 3s8-1.3 8-3V12c0 1.7-3.6 3-8 3s-8-1.3-8-3zm0 6c0 1.7 3.6 3 8 3s8-1.3 8-3V18c0 1.7-3.6 3-8 3s-8-1.3-8-3z"/>',
  ttft: '<path d="M6 2h12v5l-4 5 4 5v5H6v-5l4-5-4-5zm2 2v2.3l4 5 4-5V4z"/>',
  speed: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  cost: '<circle cx="12" cy="12" r="10"/><path class="c-cut" d="M12.9 5.5v1.3c1.6.2 2.8 1.1 3 2.6h-2c-.1-.6-.7-1-1.9-1-1.1 0-1.7.4-1.7 1 0 .6.5.9 2 1.2 2.5.5 3.9 1.2 3.9 3.1 0 1.5-1.2 2.6-3.3 2.8v1.3h-1.6v-1.3c-1.9-.2-3.2-1.2-3.3-2.9h2c.1.8.8 1.2 2.1 1.2 1.2 0 1.9-.4 1.9-1.1 0-.6-.5-.9-2.1-1.2-2.4-.5-3.8-1.2-3.8-3 0-1.4 1.1-2.4 2.8-2.7V5.5z"/>',
  timer:
    '<path d="M9 1h6v2H9z"/><path d="M19 7.4l1.4-1.4-1.4-1.4-1.5 1.5A9 9 0 1019 7.4zM12 21a7 7 0 110-14 7 7 0 010 14z"/><path d="M11 9h2v5h-2z"/>',
}

const FONT = 12
const CHAR = 7.225 // Menlo 12px 的字宽
const TAG_CHAR = 6.4 // 10.5px 加粗的近似字宽
const ICON = 13
const ICON_GAP = 5
const DOT_W = 15
const SEG_GAP = 22
const BAR_W = 32
const H = 20
const BASE = 14

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const textW = (s: string) => [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? FONT : CHAR), 0)

const fmt = (n: number) => (Math.round(n * 100) / 100).toString()

const css = () => {
  // 填充色用 c-*，描边色用 s-*（圆环）；文字只用填充。
  const rules = (p: typeof LIGHT) =>
    (Object.keys(p) as (keyof typeof LIGHT)[])
      .map(k => `.c-${k}{fill:${p[k]}}.s-${k}{stroke:${p[k]}}`)
      .join('')

  return (
    `text{font-family:Menlo,"SF Mono",monospace;font-size:${FONT}px;font-weight:500}` +
    `.tag{font-size:10.5px;font-weight:700;opacity:.9}.dim{opacity:.6}` +
    rules(LIGHT) +
    `@media (prefers-color-scheme: dark){${rules(DARK)}}`
  )
}

const piece = (p: Piece, x: number, tone: Tone): { svg: string; w: number } => {
  switch (p.t) {
    case 'icon':
      return {
        svg: `<g class="c-${tone}" stroke="none" transform="translate(${x} ${(H - ICON) / 2}) scale(${ICON / 24})">${ICONS[p.name]}</g>`,
        w: ICON + ICON_GAP,
      }
    case 'ring': {
      const r = 8.2
      const c = 2 * Math.PI * r
      const f = Math.min(1, Math.max(0, p.frac))

      return {
        svg:
          `<g transform="translate(${x} ${(H - ICON) / 2}) scale(${ICON / 24}) rotate(-90 12 12)" fill="none" stroke-width="3.6">` +
          `<circle class="s-off" cx="12" cy="12" r="${r}" fill="none"/>` +
          (f > 0
            ? `<circle class="s-${tone}" cx="12" cy="12" r="${r}" fill="none" stroke-linecap="round" stroke-dasharray="${fmt(c * f)} ${fmt(c)}"/>`
            : '') +
          `</g>`,
        w: ICON + ICON_GAP,
      }
    }
    case 'bar': {
      const f = Math.min(1, Math.max(0, p.frac))
      const fill = f > 0 ? Math.max(5, BAR_W * f) : 0

      return {
        svg:
          `<rect class="c-off" stroke="none" x="${x}" y="${(H - 5) / 2}" width="${BAR_W}" height="5" rx="2.5"/>` +
          (fill > 0
            ? `<rect class="c-${tone}" stroke="none" x="${x}" y="${(H - 5) / 2}" width="${fmt(fill)}" height="5" rx="2.5"/>`
            : ''),
        w: BAR_W + 5,
      }
    }
    case 'tag': {
      const w = p.s.length * TAG_CHAR

      return {
        svg: `<text class="c-${tone} tag" x="${x}" y="${BASE}" textLength="${fmt(w)}" lengthAdjust="spacingAndGlyphs">${esc(p.s)}</text>`,
        w: w + 5,
      }
    }
    case 'text': {
      const w = textW(p.s)

      return {
        svg: `<text class="c-${p.tone ?? tone}${p.isDim === true ? ' dim' : ''}" x="${fmt(x)}" y="${BASE}" textLength="${fmt(w)}" lengthAdjust="spacingAndGlyphs">${esc(p.s)}</text>`,
        w,
      }
    }
  }
}

/** 一行的 SVG 源码和它的宽高（CSS 像素）。 */
export const rowSvg = (segs: Seg[]) => {
  let x = 1
  const out: string[] = []

  segs.forEach((seg, i) => {
    if (i > 0) {
      out.push(
        `<text class="c-sep" x="${fmt(x + SEG_GAP / 2 - CHAR / 2)}" y="${BASE}" style="font-weight:400">|</text>`,
      )
      x += SEG_GAP
    }

    const parts: string[] = []
    let textCount = 0

    for (const p of seg.pieces) {
      if (p.t === 'text' && textCount > 0) {
        parts.push(`<text class="c-${seg.tone} dim" x="${fmt(x + (DOT_W - CHAR) / 2)}" y="${BASE}">·</text>`)
        x += DOT_W
      }

      const r = piece(p, x, seg.tone)
      parts.push(r.svg)
      x += r.w

      if (p.t === 'text') {
        textCount += 1
      }
    }

    out.push(`<g><title>${esc(seg.title)}</title>${parts.join('')}</g>`)
  })

  const width = Math.ceil(x + 1)

  return {
    width,
    height: H,
    source:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}">` +
      `<style>${css()}</style>${out.join('')}</svg>`,
  }
}
