import { configure } from '@testing-library/dom';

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
