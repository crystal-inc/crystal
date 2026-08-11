import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { PropertyGrid, PropertyStack } from '../../src/layout/PropertyGrid';

afterEach(() => cleanup());

describe('property layouts', () => {
  it('uses a 6px default gap for related property rows', () => {
    const { container } = render(
      <PropertyStack>
        <div>First</div>
        <div>Second</div>
      </PropertyStack>,
    );

    const stack = container.firstElementChild;
    expect(stack).not.toBeNull();
    expect(stack!.classList.contains('gap-1.5')).toBe(true);
    expect(stack!.classList.contains('gap-0.5')).toBe(false);
  });

  it('keeps the 2px grid gap', () => {
    const { container } = render(
      <PropertyGrid>
        <div>X</div>
        <div>Y</div>
      </PropertyGrid>,
    );

    expect(container.firstElementChild!.classList.contains('gap-0.5')).toBe(
      true,
    );
  });
});
