import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { HexInput } from '../../src/inputs/HexInput';

afterEach(cleanup);

describe('<HexInput mixed>', () => {
  it('renders empty value with "Mixed" placeholder when mixed', () => {
    render(<HexInput value="#ff0000" mixed aria-label="hex" onChange={() => {}} />);
    const el = screen.getByLabelText('hex') as HTMLInputElement;
    expect(el.value).toBe('');
    expect(el.placeholder).toBe('Mixed');
  });

  it('renders normal value when not mixed', () => {
    render(<HexInput value="#ff0000" aria-label="hex" onChange={() => {}} />);
    const el = screen.getByLabelText('hex') as HTMLInputElement;
    expect(el.value).toBe('#ff0000');
  });
});
