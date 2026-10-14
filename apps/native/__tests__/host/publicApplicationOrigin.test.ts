import { expect, it } from 'vitest';
import { publicApplicationOrigin } from '../../src/host/publicApplicationOrigin';
it.each([
  'https://app.example.test',
  'https://app.example.test:8443/',
  'http://localhost:5273',
  'http://127.0.0.1:5273',
  'http://[::1]:5273',
])('accepts only a portable configured web origin: %s', (value) => {
  expect(publicApplicationOrigin(value)).toBe(new URL(value).origin);
});
it.each([
  undefined,
  '',
  'tauri://localhost',
  'http://app.example.test',
  'https://user:secret@app.example.test',
  'https://app.example.test/path',
  'https://app.example.test?token=x',
  'https://app.example.test#token=x',
  '//app.example.test',
  'javascript:alert(1)',
  'http://localhost.attacker.test',
  'http://127.1:3000',
])('refuses unavailable or nonpublic product origin: %s', (value) => {
  expect(publicApplicationOrigin(value)).toBeNull();
});
