import { expect, it } from 'vitest';
import { onOwnPages } from '../src/nodeHost';

it.each([
  ['localhost', true],
  ['127.0.0.1', true],
  ['[::1]', true],
  ['shop.test', true],
  ['example.com', false],
  ['localhost.example.com', false],
  ['', false],
])(
  'runs the script for the project in a document on %s: %s',
  (hostname, runs) => {
    const page: { lit?: unknown } = {};
    new Function(
      'location',
      'page',
      onOwnPages('page.lit = {}; // a comment', 'http://shop.test:4100/'),
    )({ hostname }, page);
    expect('lit' in page).toBe(runs);
  },
);
