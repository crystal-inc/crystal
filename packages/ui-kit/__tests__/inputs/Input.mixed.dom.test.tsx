import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { Input } from '../../src/inputs/Input';

afterEach(cleanup);

describe('<Input mixed>', () => {
  it('renders empty value with "Mixed" placeholder when mixed=true', () => {
    render(
      <Input.Provider value={0} mixed onChange={() => {}}>
        <Input.Root>
          <Input.Value aria-label="X" />
        </Input.Root>
      </Input.Provider>,
    );
    const el = screen.getByLabelText('X') as HTMLInputElement;
    expect(el.value).toBe('');
    expect(el.placeholder).toBe('Mixed');
  });

  it('treats mixed=false as a no-op (regular value display)', () => {
    render(
      <Input.Provider value={42} mixed={false} onChange={() => {}}>
        <Input.Root>
          <Input.Value aria-label="X" />
        </Input.Root>
      </Input.Provider>,
    );
    const el = screen.getByLabelText('X') as HTMLInputElement;
    expect(el.value).toBe('42');
    expect(el.placeholder).toBe('');
  });
});
