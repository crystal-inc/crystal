import { describe, it, expect } from 'vitest'
import { SHORTCUTS, SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { matchesShortcut, isApplePlatform } from '@/shared/utils/keyboard'

describe('SHORTCUTS', () => {
  it('every shortcut has a tool', () => {
    for (const s of SHORTCUTS) {
      expect(s.tool).toBeTruthy()
      expect(s.key).toBeTruthy()
    }
  })

  it('contains expected tools', () => {
    const toolIds = SHORTCUTS.map((s) => s.subTool ?? s.tool)
    expect(toolIds).toContain('move')
    expect(toolIds).toContain('hand')
    expect(toolIds).toContain('frame')
    expect(toolIds).toContain('rect')
    expect(toolIds).toContain('ellipse')
    expect(toolIds).toContain('line')
    expect(toolIds).toContain('text')
    expect(toolIds).toContain('pen')
    expect(toolIds).toContain('comment')
    expect(toolIds).toContain('slice')
  })
})

describe('SHORTCUT_KEYS', () => {
  it('maps tool IDs to display key arrays', () => {
    expect(SHORTCUT_KEYS['move']).toEqual(['V'])
    expect(SHORTCUT_KEYS['hand']).toEqual(['H'])
    expect(SHORTCUT_KEYS['rect']).toEqual(['R'])
    expect(SHORTCUT_KEYS['ellipse']).toEqual(['O'])
    expect(SHORTCUT_KEYS['line']).toEqual(['L'])
    expect(SHORTCUT_KEYS['frame']).toEqual(['F'])
    expect(SHORTCUT_KEYS['text']).toEqual(['T'])
    expect(SHORTCUT_KEYS['pen']).toEqual(['P'])
    expect(SHORTCUT_KEYS['comment']).toEqual(['C'])
    expect(SHORTCUT_KEYS['slice']).toEqual(['S'])
  })

  it('includes modifiers for image shortcut', () => {
    expect(SHORTCUT_KEYS['image']).toEqual(['ctrl', 'shift', 'K'])
  })

  it('publishes the detach shortcut the instance menu reads its hint from', () => {
    // The menu row and the keystroke have to come from one source, so this key
    // and these modifiers are a contract, not an implementation detail.
    expect(SHORTCUT_KEYS['detach-instance']).toEqual(['ctrl', 'alt', 'B'])
  })

  it('returns undefined for unknown tool', () => {
    expect(SHORTCUT_KEYS['nonexistent']).toBeUndefined()
  })

  it('wrap-in-frame does NOT steal the Frame tool’s own badge', () => {
    // `SHORTCUT_KEYS` is built with last-wins `Object.fromEntries`, so a
    // wrap-in-frame entry indexed under 'frame' would silently relabel the
    // toolbar's Frame tool from `F` to `⌘⌥G`. They are two different verbs and
    // must stay two different ids.
    expect(SHORTCUT_KEYS['frame']).toEqual(['F'])
    expect(SHORTCUT_KEYS['wrap-in-frame']).toEqual(['ctrl', 'alt', 'G'])
  })
})

describe('matchesShortcut', () => {
  function fakeKeyEvent(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
    return {
      key: '',
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...overrides,
    } as KeyboardEvent
  }

  it('matches simple key shortcut', () => {
    const shortcut = SHORTCUTS.find((s) => s.key === 'v')!
    expect(matchesShortcut(fakeKeyEvent({ key: 'v' }), shortcut)).toBe(true)
  })

  it('rejects wrong key', () => {
    const shortcut = SHORTCUTS.find((s) => s.key === 'v')!
    expect(matchesShortcut(fakeKeyEvent({ key: 'r' }), shortcut)).toBe(false)
  })

  it('rejects when modifier pressed but not required', () => {
    const shortcut = SHORTCUTS.find((s) => s.key === 'v')!
    expect(matchesShortcut(fakeKeyEvent({ key: 'v', shiftKey: true }), shortcut)).toBe(false)
  })

  it('matches shortcut with modifiers', () => {
    const shortcut = SHORTCUTS.find((s) => s.key === 'k')!
    // `ctrl` in a shortcut definition means Cmd on Apple, Ctrl elsewhere —
    // read from the same helper the matcher uses, so the two can't disagree.
    const modifiers = isApplePlatform
      ? { metaKey: true, shiftKey: true }
      : { ctrlKey: true, shiftKey: true }
    expect(matchesShortcut(fakeKeyEvent({ key: 'k', ...modifiers }), shortcut)).toBe(true)
  })

  it('rejects modifier shortcut without modifiers pressed', () => {
    const shortcut = SHORTCUTS.find((s) => s.key === 'k')!
    expect(matchesShortcut(fakeKeyEvent({ key: 'k' }), shortcut)).toBe(false)
  })

  describe('the G family — one key, four distinct verbs', () => {
    // Resolution is what `useToolShortcuts` actually does: the FIRST entry the
    // event matches wins. Asserting through `.find` rather than against a
    // hand-picked entry is what makes these tests able to catch a collision.
    const resolve = (e: KeyboardEvent) => SHORTCUTS.find((s) => matchesShortcut(e, s))

    /** `ctrl` in a shortcut definition means Cmd on Apple, Ctrl elsewhere. */
    const mod = (extra: Partial<KeyboardEvent> = {}) => ({
      ...(isApplePlatform ? { metaKey: true } : { ctrlKey: true }),
      ...extra,
    })

    it('Cmd/Ctrl+Alt+G resolves to wrap-in-frame', () => {
      const match = resolve(fakeKeyEvent({ key: 'g', ...mod({ altKey: true }) }))
      expect(match?.subTool).toBe('wrap-in-frame')
    })

    it('macOS ⌥G types “©” — the physical key still resolves to wrap-in-frame', () => {
      // With Alt held, macOS rewrites `e.key`; `matchesShortcut` falls back to
      // `e.code` for any non-plain-alphanumeric key. Without that fallback this
      // shortcut would be unreachable on a Mac, which is its primary platform.
      const match = resolve(
        fakeKeyEvent({ key: '©', code: 'KeyG', ...mod({ altKey: true }) }),
      )
      expect(match?.subTool).toBe('wrap-in-frame')
    })

    it('the other three G bindings are unmoved by it', () => {
      expect(resolve(fakeKeyEvent({ key: 'g' }))?.subTool).toBe('polygon')
      expect(resolve(fakeKeyEvent({ key: 'g', ...mod() }))?.subTool).toBe('group')
      expect(
        resolve(fakeKeyEvent({ key: 'g', ...mod({ shiftKey: true }) }))?.subTool,
      ).toBe('ungroup')
    })

    it('no two shortcuts claim the same key + modifier set', () => {
      const signatures = SHORTCUTS.map(
        (s) => `${s.key}+${[...(s.modifiers ?? [])].sort().join(',')}`,
      )
      expect(signatures).toEqual([...new Set(signatures)])
    })
  })
})
