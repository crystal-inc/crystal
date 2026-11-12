import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { Toolbar } from '@/features/editor/ui/toolbar'

afterEach(() => cleanup())

describe('toolbar accessible names', () => {
  it('names a standalone tool and shows its shortcut on keyboard focus', async () => {
    const user = userEvent.setup()
    render(
      <Toolbar.Provider orientation="horizontal">
        <Toolbar.Button label="Text" shortcut={['T']}>
          <span aria-hidden>T</span>
        </Toolbar.Button>
      </Toolbar.Provider>,
    )

    const button = screen.getByRole('button', { name: 'Text', description: 'T' })
    expect(button.getAttribute('title')).toBeNull()
    await user.tab()
    expect(document.activeElement).toBe(button)
    const tooltip = await screen.findByRole('tooltip', { hidden: true })
    expect(tooltip.textContent).toBe('Text T')
    expect(tooltip.querySelector('kbd')?.textContent).toBe('T')
  })

  it('names both controls and the shortcut-bearing item in a split tool menu', async () => {
    const user = userEvent.setup()
    render(
      <Toolbar.Provider orientation="horizontal">
        <Toolbar.Menu label="Shapes">
          <Toolbar.Menu.Trigger>
            <span aria-hidden>Shape</span>
          </Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <Toolbar.Button label="Rectangle" shortcut={['R']}>
              <span aria-hidden>Rectangle</span>
            </Toolbar.Button>
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
      </Toolbar.Provider>,
    )

    expect(screen.getByRole('button', { name: 'Shapes' })).toBeTruthy()
    const menuButton = screen.getByRole('button', { name: 'Shapes menu' })
    expect(menuButton.getAttribute('aria-haspopup')).toBe('menu')
    expect(menuButton.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu', { name: 'Shapes options' })).toBeNull()

    await user.tab()
    await user.tab()
    expect(document.activeElement).toBe(menuButton)
    expect(await screen.findByRole('tooltip', { hidden: true })).toBeTruthy()
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull()
    expect(menuButton.getAttribute('aria-expanded')).toBe('true')
    const menu = screen.getByRole('menu', { name: 'Shapes options' })
    expect(menu.classList.contains('z-50')).toBe(true)
    // A row inside a menu is a menu item, not a bare button — `menu` may only
    // own menu items, and this one is a choice among sub-tools.
    expect(
      within(menu).getByRole('menuitemradio', { name: 'Rectangle' }),
    ).toBeTruthy()
  })
})

describe('toolbar tool state', () => {
  it('says which tool is in effect, on the bar and inside a menu', async () => {
    // A tool stays on until another takes over, so it is a toggle. Without the
    // state, assistive technology hears that a button was pressed and never
    // which one is running — the sighted user sees it in the highlight.
    const user = userEvent.setup()
    render(
      <Toolbar.Provider orientation="horizontal">
        <Toolbar.Button label="Text" shortcut={['T']} active>
          <span aria-hidden>T</span>
        </Toolbar.Button>
        <Toolbar.Button label="Comment" shortcut={['C']}>
          <span aria-hidden>C</span>
        </Toolbar.Button>
        <Toolbar.Menu label="Shapes">
          <Toolbar.Menu.Trigger>
            <span aria-hidden>Shape</span>
          </Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <Toolbar.Button label="Rectangle" active>
              <span aria-hidden>R</span>
            </Toolbar.Button>
            <Toolbar.Button label="Ellipse">
              <span aria-hidden>E</span>
            </Toolbar.Button>
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
      </Toolbar.Provider>,
    )

    expect(screen.getByRole('button', { name: 'Text', pressed: true })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Comment', pressed: false })).toBeTruthy()

    // A sub-tool menu is a choice among alternatives, so its rows are radio
    // items: exactly one is checked, and the others say so too.
    await user.click(screen.getByRole('button', { name: 'Shapes menu' }))
    expect(
      screen.getByRole('menuitemradio', { name: 'Rectangle', checked: true }),
    ).toBeTruthy()
    expect(
      screen.getByRole('menuitemradio', { name: 'Ellipse', checked: false }),
    ).toBeTruthy()
  })

  it('keeps the moving selection surface out of the accessibility tree', () => {
    // It is decoration that slides between tools; announcing it would put a
    // moving object inside a control that has not moved.
    const { container } = render(
      <Toolbar.Provider orientation="horizontal">
        <Toolbar.Button label="Text" shortcut={['T']} active>
          <span aria-hidden>T</span>
        </Toolbar.Button>
      </Toolbar.Provider>,
    )

    const bubble = container.querySelector('[data-toolbar-selection-bubble]')
    expect(bubble === null || bubble.getAttribute('aria-hidden') === 'true').toBe(true)
  })
})
