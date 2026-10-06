import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMacosArchitecture } from '../macos/executable.ts';
import { plistStringValue } from '../macos/plist.ts';

export interface ProviderCatalogDeps {
  readonly readFile?: (path: string) => string;
  readonly readExecutableHeader?: (path: string) => Uint8Array;
  readonly writeFile?: (path: string, content: string) => void;
}

interface ProviderCatalog {
  readonly schema: number;
  readonly artifacts: readonly { readonly architecture: string }[];
}

export function writeProviderCatalog(
  appBundlePath: string,
  expectedVersion: string | undefined,
  deps: Readonly<ProviderCatalogDeps> = {},
): void {
  const contents = join(appBundlePath, 'Contents');
  const readFile = deps.readFile ?? ((path) => readFileSync(path, 'utf8'));
  const appVersion = plistStringValue(
    readFile(join(contents, 'Info.plist')),
    'CFBundleShortVersionString',
  );
  if (
    appVersion === undefined ||
    (expectedVersion !== undefined && appVersion !== expectedVersion)
  ) {
    throw new Error(
      'Provider catalog requires the matching release bundle version',
    );
  }
  const architecture = readMacosArchitecture(
    join(contents, 'MacOS', 'Crystal'),
    deps.readExecutableHeader,
  );
  const catalog: ProviderCatalog = JSON.parse(
    readFileSync(
      new URL(
        '../../../src-tauri/src/local_ai/provider_tools/catalog.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const artifacts = catalog.artifacts.filter(
    (artifact) => artifact.architecture === architecture,
  );
  if (catalog.schema !== 1 || artifacts.length !== 2) {
    throw new Error(
      'Provider catalog requires two artifacts for the native architecture',
    );
  }
  (deps.writeFile ?? writeFileSync)(
    join(contents, 'Resources', 'provider-catalog.json'),
    JSON.stringify({
      schema: catalog.schema,
      appVersion,
      architecture,
      artifacts,
    }),
  );
}
