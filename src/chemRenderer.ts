/**
 * Zero-dependency dark-mode SVG renderer for `chem` JSON code blocks (Gemini Chem Renderer contract).
 * Replaces the entire outer Gemini <code-block> wrapper with a clean textbook-style molecular card.
 */

export interface ChemAtom {
  id: string
  element: string
  label?: string
  x: number
  y: number
  charge?: number
}

export interface ChemBond {
  from: string
  to: string
  order?: 1 | 2 | 3 | 1.5
  style?: 'solid' | 'dash' | 'wedge' | 'hashed'
}

export interface ChemStructure {
  title?: string
  formula?: string
  caption?: string
  hideCarbon?: boolean
  atoms: ChemAtom[]
  bonds?: ChemBond[]
  notes?: string[]
}

const CHEM_STYLE_ID = 'lh-chem-card-style'
const SVG_NS = 'http://www.w3.org/2000/svg'

const CHEM_CSS = `
.lh-chem-card {
  margin: 10px 0; padding: 14px 16px 12px; border-radius: 14px;
  background: #17191d; border: 1px solid rgba(255,255,255,0.10);
  box-shadow: 0 2px 10px rgba(0,0,0,0.22);
  color: #e3e3e3;
  font: 13px/1.45 "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  box-sizing: border-box;
}
.lh-chem-head {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  margin-bottom: 8px;
}
.lh-chem-title { font-size: 14px; font-weight: 500; color: #f1f3f4; }
.lh-chem-formula {
  padding: 2px 8px; border-radius: 999px;
  background: rgba(138,180,248,0.12); border: 1px solid rgba(138,180,248,0.28);
  color: #93c5fd; font-size: 12px; font-weight: 500; white-space: nowrap;
}
.lh-chem-stage {
  display: flex; justify-content: center; align-items: center;
  padding: 6px 0; overflow-x: auto;
}
.lh-chem-stage svg { display: block; max-width: 100%; height: auto; }
.lh-chem-caption {
  margin-top: 6px; font-size: 12px; color: #9aa0a6; line-height: 1.45;
}
.lh-chem-notes {
  margin: 6px 0 0; padding-left: 16px; font-size: 11.5px; color: #94a3b8; line-height: 1.45;
}
`

const ELEMENT_COLORS: Record<string, string> = {
  C: '#d1d5db',
  H: '#e5e7eb',
  O: '#f87171',
  N: '#60a5fa',
  S: '#facc15',
  P: '#fb923c',
  F: '#4ade80',
  Cl: '#4ade80',
  Br: '#c084fc',
  I: '#a78bfa',
  Na: '#93c5fd',
  K: '#a5b4fc',
  Mg: '#86efac',
  Ca: '#86efac',
  Fe: '#fca5a5',
  Cu: '#fdba74',
}

function ensureChemStyle(): void {
  if (document.getElementById(CHEM_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = CHEM_STYLE_ID
  style.textContent = CHEM_CSS
  document.documentElement.appendChild(style)
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v))
  }
  return el
}

function formatCharge(charge: number): string {
  if (!Number.isInteger(charge) || charge === 0) return ''
  const abs = Math.abs(charge)
  const sign = charge > 0 ? '+' : '−'
  return abs === 1 ? sign : `${abs}${sign}`
}

function parseChemStructure(raw: string, hasChemLang: boolean): ChemStructure | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{')) return null
  if (!hasChemLang && (!trimmed.includes('"atoms"') || !trimmed.includes('"element"'))) return null
  try {
    const obj = JSON.parse(trimmed) as Partial<ChemStructure>
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.atoms) || obj.atoms.length === 0) return null
    if (obj.atoms.length > 200) return null
    const atomIds = new Set<string>()
    for (const a of obj.atoms) {
      if (!a || typeof a.id !== 'string' || !a.id || typeof a.element !== 'string' || !a.element) return null
      if (typeof a.x !== 'number' || !Number.isFinite(a.x) || typeof a.y !== 'number' || !Number.isFinite(a.y)) return null
      if (atomIds.has(a.id)) return null
      atomIds.add(a.id)
    }
    if (obj.bonds !== undefined) {
      if (!Array.isArray(obj.bonds) || obj.bonds.length > 400) return null
      for (const b of obj.bonds) {
        if (!b || typeof b.from !== 'string' || typeof b.to !== 'string') return null
        if (!atomIds.has(b.from) || !atomIds.has(b.to) || b.from === b.to) return null
      }
    }
    return obj as ChemStructure
  } catch {
    return null
  }
}

function drawBond(group: SVGGElement, a1: ChemAtom, a2: ChemAtom, bond: ChemBond): void {
  const dx = a2.x - a1.x
  const dy = a2.y - a1.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-3) return
  const nx = -dy / len
  const ny = dx / len
  const order = bond.order ?? 1
  const style = bond.style ?? 'solid'
  const stroke = '#cbd5e1'

  const line = (ox = 0, oy = 0, dashed = false): SVGLineElement =>
    svgEl('line', {
      x1: (a1.x + ox).toFixed(2),
      y1: (a1.y + oy).toFixed(2),
      x2: (a2.x + ox).toFixed(2),
      y2: (a2.y + oy).toFixed(2),
      stroke,
      'stroke-width': 2.2,
      'stroke-linecap': 'round',
      ...(dashed ? { 'stroke-dasharray': '5 4' } : {}),
    })

  if (style === 'wedge' && order === 1) {
    const half = 5.2
    const pts = [
      `${a1.x.toFixed(2)},${a1.y.toFixed(2)}`,
      `${(a2.x + nx * half).toFixed(2)},${(a2.y + ny * half).toFixed(2)}`,
      `${(a2.x - nx * half).toFixed(2)},${(a2.y - ny * half).toFixed(2)}`,
    ].join(' ')
    group.appendChild(svgEl('polygon', { points: pts, fill: stroke }))
    return
  }

  if (style === 'hashed' && order === 1) {
    const steps = Math.max(5, Math.round(len / 9))
    for (let i = 1; i <= steps; i++) {
      const t = i / (steps + 1)
      const cx = a1.x + dx * t
      const cy = a1.y + dy * t
      const half = 1.2 + t * 4.4
      group.appendChild(svgEl('line', {
        x1: (cx + nx * half).toFixed(2),
        y1: (cy + ny * half).toFixed(2),
        x2: (cx - nx * half).toFixed(2),
        y2: (cy - ny * half).toFixed(2),
        stroke,
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
      }))
    }
    return
  }

  if (order === 2) {
    const off = 3.5
    group.appendChild(line(nx * off, ny * off, style === 'dash'))
    group.appendChild(line(-nx * off, -ny * off, style === 'dash'))
    return
  }
  if (order === 3) {
    const off = 5.0
    group.appendChild(line(0, 0, style === 'dash'))
    group.appendChild(line(nx * off, ny * off, style === 'dash'))
    group.appendChild(line(-nx * off, -ny * off, style === 'dash'))
    return
  }
  if (order === 1.5) {
    const off = 4.2
    group.appendChild(line(0, 0, false))
    group.appendChild(line(nx * off, ny * off, true))
    return
  }
  group.appendChild(line(0, 0, style === 'dash'))
}

function buildChemSvg(data: ChemStructure): SVGSVGElement {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const a of data.atoms) {
    if (a.x < minX) minX = a.x
    if (a.x > maxX) maxX = a.x
    if (a.y < minY) minY = a.y
    if (a.y > maxY) maxY = a.y
  }
  const pad = 42
  const vw = Math.max(120, maxX - minX + pad * 2)
  const vh = Math.max(88, maxY - minY + pad * 2)
  const svg = svgEl('svg', {
    viewBox: `${(minX - pad).toFixed(1)} ${(minY - pad).toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`,
    width: Math.min(480, Math.round(vw * 1.15)),
    height: Math.min(340, Math.round(vh * 1.15)),
    role: 'img',
    'aria-label': data.title ?? data.formula ?? '化学结构式',
  })

  const atomMap = new Map<string, ChemAtom>()
  for (const a of data.atoms) atomMap.set(a.id, a)

  const bondGroup = svgEl('g', {})
  for (const bond of data.bonds ?? []) {
    const a1 = atomMap.get(bond.from)
    const a2 = atomMap.get(bond.to)
    if (a1 && a2) drawBond(bondGroup, a1, a2, bond)
  }
  svg.appendChild(bondGroup)

  const atomGroup = svgEl('g', {})
  for (const a of data.atoms) {
    const isHiddenCarbon = data.hideCarbon === true
      && a.element === 'C'
      && !a.label
      && (!a.charge || a.charge === 0)
    if (isHiddenCarbon) continue

    const label = a.label ?? a.element
    const color = ELEMENT_COLORS[a.element] ?? '#e2e8f0'
    const radius = Math.max(11, Math.min(20, 7 + label.length * 4))
    atomGroup.appendChild(svgEl('circle', {
      cx: a.x.toFixed(2),
      cy: a.y.toFixed(2),
      r: radius,
      fill: '#17191d',
    }))
    const text = svgEl('text', {
      x: a.x.toFixed(2),
      y: a.y.toFixed(2),
      fill: color,
      'font-size': 15,
      'font-weight': 600,
      'font-family': '"Google Sans", "Inter", system-ui, sans-serif',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    })
    text.textContent = label
    atomGroup.appendChild(text)

    if (typeof a.charge === 'number' && a.charge !== 0) {
      const ch = svgEl('text', {
        x: (a.x + radius * 0.72).toFixed(2),
        y: (a.y - 8).toFixed(2),
        fill: a.charge > 0 ? '#93c5fd' : '#fca5a5',
        'font-size': 10.5,
        'font-weight': 600,
        'font-family': '"Google Sans", "Inter", system-ui, sans-serif',
        'text-anchor': 'start',
        'dominant-baseline': 'central',
      })
      ch.textContent = formatCharge(a.charge)
      atomGroup.appendChild(ch)
    }
  }
  svg.appendChild(atomGroup)
  return svg
}

/** Scan Gemini code blocks and replace valid `chem` JSON structures with dark SVG molecular cards. */
export function upgradeChemCards(): void {
  const candidates = document.querySelectorAll<HTMLElement>('pre code, code.language-chem, pre')
  for (const el of candidates) {
    const host = (el.closest('code-block, .code-block') as HTMLElement | null)
      ?? el.closest('pre')
      ?? el
    if (host.dataset.lhChem === '1' || host.dataset.lhAsk === '1' || host.closest('#lh-folders-root')) continue
    const hasChemLang = el.classList.contains('language-chem')
    const data = parseChemStructure(el.textContent ?? '', hasChemLang)
    if (!data) continue

    ensureChemStyle()
    host.dataset.lhChem = '1'

    const card = document.createElement('div')
    card.className = 'lh-chem-card'
    card.dataset.lhChem = '1'

    if (data.title || data.formula) {
      const head = document.createElement('div')
      head.className = 'lh-chem-head'
      const title = document.createElement('span')
      title.className = 'lh-chem-title'
      title.textContent = data.title ?? '分子结构'
      head.appendChild(title)
      if (data.formula) {
        const formula = document.createElement('span')
        formula.className = 'lh-chem-formula'
        formula.textContent = data.formula
        head.appendChild(formula)
      }
      card.appendChild(head)
    }

    const stage = document.createElement('div')
    stage.className = 'lh-chem-stage'
    stage.appendChild(buildChemSvg(data))
    card.appendChild(stage)

    if (data.caption) {
      const cap = document.createElement('div')
      cap.className = 'lh-chem-caption'
      cap.textContent = data.caption
      card.appendChild(cap)
    }
    if (Array.isArray(data.notes) && data.notes.length > 0) {
      const ul = document.createElement('ul')
      ul.className = 'lh-chem-notes'
      for (const n of data.notes) {
        if (typeof n !== 'string' || !n.trim()) continue
        const li = document.createElement('li')
        li.textContent = n.trim()
        ul.appendChild(li)
      }
      if (ul.childElementCount > 0) card.appendChild(ul)
    }
    host.replaceWith(card)
  }
}
