import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { PropertyGrid, PropertyStack } from '../../src/layout/PropertyGrid';

afterEach(() => cleanup());

describe('property layouts', () => {
  it('separates related rows more than cells within a row', () => {
    const { container } = render(
      <PropertyStack>
        <PropertyGrid>
          <div>X</div>
          <div>Y</div>
        </PropertyGrid>
        <div>Second row</div>
      </PropertyStack>,
    );

    const stack = container.firstElementChild!;
    const grid = stack.firstElementChild!;
    expect(stack.classList.contains('gap-1.5')).toBe(true);
    expect(stack.classList.contains('gap-0.5')).toBe(false);
    expect(grid.classList.contains('gap-0.5')).toBe(true);
  });
});
