import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  FONT_CATEGORIES,
  FONT_LIST,
} from '@/features/editor/core/fonts/fontList';
import { FontPicker } from '@/features/editor/ui/properties/fonts/FontPicker';

const FIELD_HEIGHT = 24;
const LIST_HEIGHT = 288;

/** Real heights for the field and the list: jsdom lays nothing out. */
beforeEach(() => {
  const heightOf = (element: HTMLElement) =>
    element.tagName === 'BUTTON' ? FIELD_HEIGHT : LIST_HEIGHT;
  for (const height of ['clientHeight', 'offsetHeight'] as const)
    vi.spyOn(HTMLElement.prototype, height, 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return heightOf(this);
    });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const families = () =>
  screen.getAllByRole('option').map((option) => option.textContent);

const list = () =>
  screen.getAllByRole('option')[0]!.closest<HTMLElement>('.overflow-y-auto')!;

function scrollListTo(top: number) {
  vi.useFakeTimers();
  try {
    list().scrollTop = top;
    fireEvent.scroll(list());
    act(() => {
      vi.runOnlyPendingTimers();
    });
  } finally {
    vi.useRealTimers();
  }
}

async function openPicker(onChange = vi.fn()) {
  render(<FontPicker value='Inter' onChange={onChange} />);
  await act(async () => {
    fireEvent.click(screen.getByLabelText('Font family'));
  });
  return onChange;
}

it('mounts only the families in view, and the last ones once scrolled to', async () => {
  await openPicker();
  const sans = FONT_LIST.filter((font) => font.category === 'sans-serif');
  expect(families().length).toBeLessThan(40);
  expect(families().slice(0, 3)).toEqual(
    sans.slice(0, 3).map((font) => font.family),
  );
  const first = screen.getByRole('option', { name: 'Inter' });
  expect(first.getAttribute('aria-selected')).toBe('true');
  expect(first.getAttribute('aria-setsize')).toBe(String(FONT_LIST.length));

  scrollListTo(FONT_LIST.length * (FIELD_HEIGHT + 1));
  const lastCategory = FONT_CATEGORIES.at(-1)!;
  const last = FONT_LIST.filter(
    (font) => font.category === lastCategory.value,
  ).at(-1)!;
  const group = screen.getByRole('group', { name: lastCategory.label });
  expect(within(group).getByRole('option', { name: last.family })).toBeTruthy();
  expect(families().length).toBeLessThan(40);
});

it('keeps a focused family mounted while the list scrolls away from it', async () => {
  await openPicker();
  const focused = screen.getByRole('option', { name: 'Inter' });
  act(() => focused.focus());
  scrollListTo(10_000);
  expect(families()).not.toContain('Roboto');
  expect(document.activeElement).toBe(focused);
});

it('lists what the search matches under its category and picks the first on Enter', async () => {
  const onChange = await openPicker();
  const search = screen.getByLabelText('Search fonts');
  await act(async () => {
    fireEvent.change(search, { target: { value: 'jetbrains' } });
  });
  const mono = screen.getByRole('group', { name: 'Monospace' });
  expect(within(mono).getAllByRole('option')).toHaveLength(
    FONT_LIST.filter(
      (font) =>
        font.category === 'monospace' &&
        font.family.toLowerCase().includes('jetbrains'),
    ).length,
  );
  await act(async () => {
    fireEvent.keyDown(search, { key: 'Enter' });
  });
  expect(onChange).toHaveBeenCalledWith('JetBrains Mono');
  expect(screen.queryByLabelText('Search fonts')).toBeNull();
});

it('starts at the first match when a search or a category narrows a scrolled list', async () => {
  await openPicker();
  scrollListTo(10_000);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Search fonts'), {
      target: { value: 'a' },
    });
  });
  const first = FONT_LIST.find(
    ({ category, family }) =>
      category === FONT_CATEGORIES[0]!.value &&
      family.toLowerCase().includes('a'),
  )!;
  expect(list().scrollTop).toBe(0);
  expect(families()[0]).toBe(first.family);

  scrollListTo(1_000);
  const last = FONT_CATEGORIES.at(-1)!;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: last.label }));
  });
  expect(list().scrollTop).toBe(0);
});
