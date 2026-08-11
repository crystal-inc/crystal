import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Properties } from '@/features/editor/ui/properties';

afterEach(cleanup);

describe('Properties.Field', () => {
  it('lets a plain control span the full row when no gutter action exists', () => {
    render(
      <Properties.Field>
        <div>Control</div>
      </Properties.Field>,
    );

    const row = screen.getByText('Control').parentElement;

    expect(row?.style.marginRight).toBe('');
  });
});
