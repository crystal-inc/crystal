import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The exports feature is legit UNMOUNTED forward-scaffolding, but its doc-comments
 * must NOT propose the forbidden export approach (a headless browser: Playwright
 * `page.pdf()` / `page.screenshot()`, chained PNG→PDF, or serializing the live SVG).
 * The canonical direction is render-core's `export_node` / `export_node_pdf` channel
 * — the SAME emitter the app uses. This doc-test pins that the scaffold points at the
 * canonical channel and carries none of the rival-renderer wording (Task 5.6b).
 */
const EXPORTS_DIR = fileURLToPath(new URL('../../../src/features/exports', import.meta.url))

function collectSources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectSources(full))
    else if (entry.name.endsWith('.ts')) out.push(readFileSync(full, 'utf8'))
  }
  return out
}

describe('exports feature — canonical render-core export channel', () => {
  const corpus = collectSources(EXPORTS_DIR).join('\n')

  it('references NONE of the forbidden headless-browser export approach', () => {
    const forbidden: readonly [string, RegExp][] = [
      ['Playwright', /playwright/i],
      ['page.pdf', /page\.pdf/i],
      ['page.screenshot', /page\.screenshot/i],
      ['PNG→PDF', /png\s*(?:→|->)\s*pdf/i],
      ['managed browser', /managed browser/i],
      ['headless browser', /headless browser/i],
      ['serialize the live SVG', /serialize the live svg/i],
    ]
    for (const [label, pattern] of forbidden) {
      expect(corpus, `must not reference "${label}"`).not.toMatch(pattern)
    }
  })

  it('states the canonical render-core direction (export_node / export_node_pdf)', () => {
    expect(corpus).toMatch(/export_node_pdf/)
    expect(corpus).toMatch(/render-core/i)
  })
})
