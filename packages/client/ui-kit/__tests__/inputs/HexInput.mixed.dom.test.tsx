import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { HexInput } from '../../src/inputs/HexInput';

afterEach(cleanup);

describe('<HexInput mixed>', () => {
  it('shows a blank mixed field until a single value is available', () => {
    const onChange = () => {};
    const { rerender } = render(
      <HexInput value='#ff0000' mixed aria-label='hex' onChange={onChange} />,
    );
    expect(screen.getByLabelText<HTMLInputElement>('hex').value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('hex').placeholder).toBe(
      'Mixed',
    );

    rerender(<HexInput value='#ff0000' aria-label='hex' onChange={onChange} />);
    expect(screen.getByLabelText<HTMLInputElement>('hex').value).toBe(
      '#ff0000',
    );
  });
});
