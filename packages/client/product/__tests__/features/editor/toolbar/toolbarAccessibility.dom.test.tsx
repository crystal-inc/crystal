import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { Toolbar } from '@/features/editor/ui/toolbar'

afterEach(() => cleanup())

describe('toolbar accessible names', () => {
  it('names a standalone tool from its user-facing label', () => {
    render(
      <Toolbar.Provider orientation="horizontal">
        <Toolbar.Button label="Text" title="Text (T)">
          <span aria-hidden>T</span>
        </Toolbar.Button>
      </Toolbar.Provider>,
    )

    expect(screen.getByRole('button', { name: 'Text' })).toBeTruthy()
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

    await user.click(menuButton)
    expect(menuButton.getAttribute('aria-expanded')).toBe('true')
    const menu = screen.getByRole('menu', { name: 'Shapes options' })
    expect(menu.classList.contains('z-50')).toBe(true)
    expect(within(menu).getByRole('button', { name: 'Rectangle' })).toBeTruthy()
  })
})
