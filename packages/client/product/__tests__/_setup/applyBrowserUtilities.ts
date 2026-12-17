import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';

import { afterEach } from 'vitest';

let styles: HTMLStyleElement | undefined;

export async function applyUtilities() {
  const imports: Record<string, string> = {
    tailwindcss: tailwindCss,
    './theme.css': themeCss,
    './preflight.css': preflightCss,
    './utilities.css': utilitiesCss,
  };
  const compiler = await compile(appCss, {
    loadStylesheet: async (id) => {
      const content = imports[id];
      if (!content) throw new Error(`Unexpected stylesheet ${id}`);
      return { path: id, base: '', content };
    },
  });
  styles ??= document.head.appendChild(document.createElement('style'));
  styles.textContent = compiler.build(
    [...document.body.querySelectorAll('[class]')].flatMap((element) => [
      ...element.classList,
    ]),
  );
}

afterEach(() => {
  styles?.remove();
  styles = undefined;
});
