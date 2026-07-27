import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Glass } from '../../src/containers/Glass';
import { Pill } from '../../src/containers/Pill';

afterEach(cleanup);

describe('native toolbar glass markers', () => {
  it('forwards a bar marker through Glass without adding a wrapper', () => {
    const { container } = render(
      <Glass nativeGlass="bar">
        <div data-testid="surface" />
      </Glass>,
    );

    expect(container.firstElementChild?.getAttribute('data-native-toolbar-glass')).toBe(
      'bar',
    );
  });

  it('forwards an auxiliary marker through Pill', () => {
    const { container } = render(<Pill nativeGlass="auxiliary">Tools</Pill>);

    expect(container.firstElementChild?.getAttribute('data-native-toolbar-glass')).toBe(
      'auxiliary',
    );
  });
});
