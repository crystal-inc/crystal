import { configure } from '@testing-library/dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// DOM tests do not load the app's stylesheet automatically. Give canvas code
// the same selection token as the running product without duplicating its
// value here; individual theme tests can still override it with a later style.
const productStyles = readFileSync(
  resolve(import.meta.dirname, '../../src/styles/index.css'),
  'utf8',
);
const selectionToken = productStyles.match(/--selection:\s*([^;]+);/)?.[1];
if (!selectionToken) {
  throw new Error('Product stylesheet is missing --selection');
}
const canvasTheme = document.createElement('style');
canvasTheme.textContent = `:root { --selection: ${selectionToken}; }`;
document.head.append(canvasTheme);

/**
 * How long a `findBy*` waits for something to appear.
 *
 * Testing Library's own default is a second, which is a separate budget from
 * the test timeout and is what actually runs out first here: a suite that
 * renders the whole product and waits on a query can cross it when the machine
 * is running every other suite at the same time, and then reports the element
 * as missing rather than as slow — which reads like a broken component.
 *
 * Five seconds is still short enough that something genuinely never rendering
 * fails quickly, rather than hanging until the test timeout.
 */
configure({ asyncUtilTimeout: 5_000 });
