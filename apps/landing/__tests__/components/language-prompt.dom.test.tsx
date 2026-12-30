import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguagePrompt } from '../../src/components/language-prompt';
import { landingCopy } from '../../src/content/landing-copy';
import { LocaleProvider } from '../../src/i18n/locale-context';
import type { Locale } from '../../src/i18n/locales';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push }),
}));

/** The browser's cookies: jsdom's page is not https, so it drops `secure`. */
let jar: Map<string, string>;

beforeEach(() => {
  jar = new Map();
  vi.spyOn(document, 'cookie', 'get').mockImplementation(() =>
    [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
  );
  vi.spyOn(document, 'cookie', 'set').mockImplementation((cookie) => {
    const [name = '', value = ''] = (cookie.split(';')[0] ?? '').split('=');
    jar.set(name, value);
  });
});

afterEach(() => {
  cleanup();
  push.mockClear();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function visit(locale: Locale, path: string) {
  window.history.replaceState(null, '', path);
  const page = (
    <LocaleProvider copy={landingCopy} locale={locale}>
      <LanguagePrompt />
    </LocaleProvider>
  );
  return render(page);
}

const prompt = () => screen.queryByRole('complementary');
const isOpen = () => prompt()?.hasAttribute('data-open') ?? false;

it('offers English on a page the browser’s language chose, in the same view', async () => {
  jar.set('crystal-auto-locale', 'es');
  visit('es', '/es/download?for=waitlist#receipt');
  expect(prompt()?.textContent).toContain('Spanish');

  await userEvent.click(
    screen.getByRole('button', { name: 'Switch to English' }),
  );
  expect(push).toHaveBeenCalledWith('/download?for=waitlist#receipt');
  expect(jar.get('crystal-locale')).toBe('en');
  expect(isOpen()).toBe(false);
});

it('stays closed for that language once closed, without choosing one', async () => {
  jar.set('crystal-auto-locale', 'es');
  visit('es', '/es');
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(isOpen()).toBe(false);
  expect(push).not.toHaveBeenCalled();
  // Set to another language, the browser decides again.
  expect(jar.has('crystal-locale')).toBe(false);

  cleanup();
  visit('es', '/es/pricing');
  expect(prompt()).toBeNull();

  cleanup();
  jar.set('crystal-auto-locale', 'ja');
  visit('ja', '/ja');
  expect(isOpen()).toBe(true);
});

it('shows nothing where the browser did not choose the page’s language', () => {
  // The address named the language: a link, a search result.
  visit('es', '/es');
  expect(prompt()).toBeNull();

  cleanup();
  jar.set('crystal-auto-locale', 'es');
  visit('ja', '/ja');
  expect(prompt()).toBeNull();

  cleanup();
  visit('en', '/terms');
  expect(prompt()).toBeNull();

  // An invitation, which another language would load anew and lose.
  cleanup();
  visit('es', '/es/invite#token');
  expect(prompt()).toBeNull();

  cleanup();
  jar.set('crystal-locale', 'es');
  visit('es', '/es');
  expect(prompt()).toBeNull();
});
