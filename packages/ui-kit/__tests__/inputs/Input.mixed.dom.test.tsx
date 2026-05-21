import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

describe('<Input mixed> popover integration', () => {
  it('mounts mixedDetails in a popover when input is mixed and focused', async () => {
    const user = userEvent.setup();
    render(
      <Input.Provider value={0} mixed mixedDetails={<div>per-node details here</div>} onChange={() => {}}>
        <Input.Root>
          <Input.Value aria-label="X" />
        </Input.Root>
      </Input.Provider>,
    );
    const input = screen.getByLabelText('X');
    await user.click(input);
    const details = await screen.findByText('per-node details here');
    expect(details).not.toBeNull();
  });

  it('does not mount popover when mixedDetails is null even if mixed', async () => {
    const user = userEvent.setup();
    render(
      <Input.Provider value={0} mixed onChange={() => {}}>
        <Input.Root>
          <Input.Value aria-label="X" />
        </Input.Root>
      </Input.Provider>,
    );
    await user.click(screen.getByLabelText('X'));
    // No popover content — the test just confirms nothing throws and no extra DOM appears.
    expect(screen.queryByText(/per-node/i)).toBeNull();
  });
});
