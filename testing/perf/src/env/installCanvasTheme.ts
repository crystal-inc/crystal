import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/**
 * jsdom never loads the product stylesheet, and `getTheme()` throws without `--selection` —
 * the accent that rides the chrome wire. Read it from the product's published `styles.css`
 * so this host cannot drift from the running app, as the product's own DOM-test setup does.
 */
const stylesheetPath = createRequire(import.meta.url).resolve(
  '@repo/product/styles.css',
);
const selectionToken = readFileSync(stylesheetPath, 'utf8').match(
  /--selection:\s*([^;]+);/,
)?.[1];
if (!selectionToken) {
  throw new Error(
    `Product stylesheet is missing --selection: ${stylesheetPath}`,
  );
}

if (typeof document !== 'undefined') {
  const canvasTheme = document.createElement('style');
  canvasTheme.textContent = `:root { --selection: ${selectionToken}; }`;
  document.head.append(canvasTheme);
}
