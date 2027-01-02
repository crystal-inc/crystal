import { expect, it } from 'vitest';
import {
  decisionIdentity,
  macosBuildVersion,
} from '../scripts/release/decisionIdentity';

const env = {
  CRYSTAL_RELEASE_BUILD_NUMBER: '104',
  CRYSTAL_RELEASE_NIGHTLY_NUMBER: '1',
  CRYSTAL_RELEASE_BUILD_ID: '53000814073',
  CRYSTAL_RELEASE_BUILD_DATE: '20270102',
  CRYSTAL_RELEASE_DECISION_PUBLIC_KEY: Buffer.alloc(32, 3).toString('base64'),
};

it('preserves local builds and requires a complete identity for channel builds', () => {
  expect(decisionIdentity({})).toBeUndefined();
  expect(decisionIdentity(env)).toEqual({
    buildId: '53000814073',
    buildNumber: 104,
    nightlyNumber: 1,
    buildDate: '20270102',
    decisionPublicKey: env.CRYSTAL_RELEASE_DECISION_PUBLIC_KEY,
  });
  for (const key of Object.keys(env))
    expect(() => decisionIdentity({ ...env, [key]: undefined })).toThrow();
  for (const number of ['01', '0', '-1', '1.2', '1000000'])
    expect(() =>
      decisionIdentity({ ...env, CRYSTAL_RELEASE_BUILD_NUMBER: number }),
    ).toThrow();
  expect(() =>
    decisionIdentity({ ...env, CRYSTAL_RELEASE_BUILD_DATE: '20270229' }),
  ).toThrow();
  expect(() =>
    decisionIdentity({ ...env, CRYSTAL_RELEASE_DECISION_PUBLIC_KEY: 'AAA=' }),
  ).toThrow();
});

it('increments CFBundleVersion across repeated public versions and decimal carries', () => {
  expect([1, 99, 100, 9999, 10000].map(macosBuildVersion)).toEqual([
    '2.0.1',
    '2.0.99',
    '2.1.0',
    '2.99.99',
    '3.0.0',
  ]);
});
