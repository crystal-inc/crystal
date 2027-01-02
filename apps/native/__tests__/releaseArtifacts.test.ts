import { expect, it } from 'vitest';
import {
  previewInstallerFileName,
  releaseFileNames,
  requireReleaseVersion,
} from '../scripts/release/releaseArtifacts';

it.each(['v1.2.3', '1.2', '01.2.3', '1.2.3-beta.1', '1.2.3/path', '1.2.3\n'])(
  'rejects invalid or unsupported release versions: %s',
  (version) => {
    expect(() => requireReleaseVersion(version)).toThrow('stable SemVer');
  },
);

it.each([
  { architecture: 'aarch64', stem: 'Crystal_1.2.3_darwin-aarch64' },
  { architecture: 'x86_64', stem: 'Crystal_1.2.3_darwin-x86_64' },
] as const)('names packages for $architecture', ({ architecture, stem }) => {
  expect(previewInstallerFileName('1.2.3', architecture)).toBe(
    `Crystal_Preview_1.2.3_darwin-${architecture}.dmg`,
  );
  expect(releaseFileNames('1.2.3', architecture)).toEqual({
    installer: `${stem}.dmg`,
    updater: `${stem}.app.tar.gz`,
  });
});
