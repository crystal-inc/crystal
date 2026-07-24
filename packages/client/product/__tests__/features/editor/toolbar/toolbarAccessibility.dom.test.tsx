import { cleanup, render, screen } from '@testing-library/react'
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

  it('names both controls in a split tool menu', () => {
    render(
      <Toolbar.Provider orientation="horizontal">
        <Toolbar.Menu label="Shapes">
          <Toolbar.Menu.Trigger>
            <span aria-hidden>Shape</span>
          </Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <Toolbar.Button label="Rectangle">
              <span aria-hidden>Rectangle</span>
            </Toolbar.Button>
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
      </Toolbar.Provider>,
    )

    expect(screen.getByRole('button', { name: 'Shapes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Shapes menu' })).toBeTruthy()
  })
})
