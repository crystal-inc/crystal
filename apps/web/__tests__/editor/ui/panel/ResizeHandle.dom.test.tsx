/**
 * Panel resize — drag handle behaviour, clamping, and localStorage persistence.
 *
 * Pointer drags use `fireEvent` (not userEvent) because we need precise
 * `clientX` control across a down → move → up sequence — the one case the
 * testing conventions reserve fireEvent for.
 */
import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { Panel } from '@/features/editor/ui/panel'
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage'

// The production key the left panel persists under (registry-derived, never a
// stale literal) and its `editor:`-namespaced localStorage form.
const LEFT_WIDTH_KEY = EDITOR_STORAGE_KEYS.panelWidth('left')
const NS_LEFT_WIDTH_KEY = `editor:${LEFT_WIDTH_KEY}`

/**
 * jsdom (as configured here) exposes only a bare `{}` for `window.localStorage`,
 * so we install a small in-memory Storage for the persistence assertions.
 */
function installLocalStorage() {
  const map = new Map<string, string>()
  const storage = {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => void map.clear(),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size
    },
  }
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
}

function renderPanel(props: Partial<React.ComponentProps<typeof Panel.Provider>> = {}) {
  return render(
    <Panel.Provider side="left" defaultWidth={240} minWidth={200} maxWidth={600} {...props}>
      <Panel.Root>
        <div>content</div>
        <Panel.ResizeHandle />
      </Panel.Root>
    </Panel.Provider>,
  )
}

function aside() {
  return screen.getByRole('complementary')
}

function drag(fromX: number, toX: number) {
  const handle = screen.getByRole('separator')
  fireEvent.pointerDown(handle, { clientX: fromX, pointerId: 1 })
  fireEvent.pointerMove(handle, { clientX: toX, pointerId: 1 })
  fireEvent.pointerUp(handle, { clientX: toX, pointerId: 1 })
}

describe('Panel.ResizeHandle', () => {
  beforeEach(() => {
    installLocalStorage()
  })
  afterEach(() => {
    cleanup()
  })

  it('renders a vertical separator handle', () => {
    renderPanel()
    const handle = screen.getByRole('separator')
    expect(handle.getAttribute('aria-orientation')).toBe('vertical')
  })

  it('grows a left panel when dragged right', () => {
    renderPanel({ side: 'left', defaultWidth: 240 })
    drag(240, 300) // +60
    expect(aside().style.width).toBe('300px')
  })

  it('grows a right panel when dragged left', () => {
    renderPanel({ side: 'right', defaultWidth: 300 })
    drag(300, 240) // -60 clientX → right panel grows by 60
    expect(aside().style.width).toBe('360px')
  })

  it('clamps to maxWidth', () => {
    renderPanel({ side: 'left', defaultWidth: 240, maxWidth: 600 })
    drag(240, 5000)
    expect(aside().style.width).toBe('600px')
  })

  it('clamps to minWidth', () => {
    renderPanel({ side: 'left', defaultWidth: 240, minWidth: 200 })
    drag(240, 0) // would be -240 → 0, clamped to 200
    expect(aside().style.width).toBe('200px')
  })

  it('reads the initial width from localStorage', () => {
    // The panel reads through the editorStorage seam, which namespaces keys
    // under `editor:` and JSON-encodes the value (a plain number is valid JSON).
    window.localStorage.setItem(NS_LEFT_WIDTH_KEY, '420')
    renderPanel({ storageKey: LEFT_WIDTH_KEY, defaultWidth: 240 })
    expect(aside().style.width).toBe('420px')
  })

  it('clamps a persisted width that is out of range', () => {
    window.localStorage.setItem(NS_LEFT_WIDTH_KEY, '9999')
    renderPanel({ storageKey: LEFT_WIDTH_KEY, defaultWidth: 240, maxWidth: 600 })
    expect(aside().style.width).toBe('600px')
  })

  it('persists width to localStorage after a drag (debounced)', () => {
    vi.useFakeTimers()
    try {
      renderPanel({ side: 'left', defaultWidth: 240, storageKey: LEFT_WIDTH_KEY })
      drag(240, 320) // → 320
      vi.runAllTimers()
      expect(window.localStorage.getItem(NS_LEFT_WIDTH_KEY)).toBe('320')
    } finally {
      vi.useRealTimers()
    }
  })
})
