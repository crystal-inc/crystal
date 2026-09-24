import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

// AbortSignal.any, used by the shipped editor bundle, first exists in iOS 17.4.
const IOS_MINIMUM = '17.4';
const tauri = resolve(__dirname, '../../src-tauri');
const read = (path: string) => readFileSync(resolve(tauri, path), 'utf8');

it('requires the same iOS version everywhere the deployment target is declared', () => {
  const config = JSON.parse(read('tauri.conf.json')) as {
    bundle?: { iOS?: { minimumSystemVersion?: string } };
  };
  expect(config.bundle?.iOS?.minimumSystemVersion).toBe(IOS_MINIMUM);

  const projectYml = read('gen/apple/project.yml');
  expect(/deploymentTarget:\s*\n\s+iOS:\s*(\S+)/.exec(projectYml)?.[1]).toBe(
    IOS_MINIMUM,
  );

  const targets = [
    ...read('gen/apple/crystal-native.xcodeproj/project.pbxproj').matchAll(
      /IPHONEOS_DEPLOYMENT_TARGET = ([^;]+);/g,
    ),
  ].map((match) => match[1]);
  expect(targets.length).toBeGreaterThan(0);
  expect(new Set(targets)).toEqual(new Set([IOS_MINIMUM]));

  const podfile = read('gen/apple/Podfile');
  expect(/platform :ios, '([^']+)'/.exec(podfile)?.[1]).toBe(IOS_MINIMUM);
});
