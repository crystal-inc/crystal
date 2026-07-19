import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';

const IGNORED_DIRECTORIES = new Set(['node_modules', 'dist', 'target', 'generated', 'cache']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const GROUPING_DIRECTORIES = ['client', 'server', 'plugins', 'tooling'];
const DOCUMENTED_SUFFIXES = [
  '.react-native.android',
  '.react-native.ios',
  '.tauri.android',
  '.tauri.windows',
  '.tauri.macos',
  '.tauri.linux',
  '.tauri.ios',
  '.react-native',
  '.android',
  '.windows',
  '.macos',
  '.linux',
  '.tauri',
  '.native',
  '.web',
  '.ios',
];
const UNDOCUMENTED_PLATFORM_TOKENS = new Set([
  'desktop',
  'electron',
  'reactnative',
  'react_native',
  'expo',
  'capacitor',
  'cordova',
  'browser',
  'mobile',
]);
const PLATFORM_SUFFIX_STARTS = new Set([
  ...DOCUMENTED_SUFFIXES.map((suffix) => suffix.slice(1).split('.')[0]),
  ...UNDOCUMENTED_PLATFORM_TOKENS,
]);
const PLATFORM_DETECTORS = ['isTauri', '__TAURI__', '__TAURI_INTERNALS__'];

function toPosix(path) {
  return path.split(sep).join('/');
}

function lineNumber(content, offset) {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (content[index] === '\n') line += 1;
  }
  return line;
}

function walk(directory, root, files) {
  if (!existsSync(directory)) return;

  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    if (IGNORED_DIRECTORIES.has(entry.name) || entry.isSymbolicLink()) continue;

    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      walk(path, root, files);
    } else if (entry.isFile()) {
      files.push({ path, relativePath: toPosix(relative(root, path)) });
    }
  }
}

function isSourceFile(path) {
  return SOURCE_EXTENSIONS.has(extname(path));
}

function isTauriSpecifier(specifier) {
  return specifier === '@tauri-apps' || specifier.startsWith('@tauri-apps/');
}

function isNativePath(relativePath) {
  return relativePath === 'apps/native' || relativePath.startsWith('apps/native/');
}

function stripComments(content) {
  let result = '';
  let state = 'code';

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    const next = content[index + 1];

    if (state === 'line-comment') {
      if (character === '\n') {
        state = 'code';
        result += '\n';
      } else {
        result += ' ';
      }
      continue;
    }

    if (state === 'block-comment') {
      if (character === '*' && next === '/') {
        result += '  ';
        index += 1;
        state = 'code';
      } else {
        result += character === '\n' ? '\n' : ' ';
      }
      continue;
    }

    if (state === 'single-quote' || state === 'double-quote' || state === 'template') {
      result += character;
      if (character === '\\') {
        result += next ?? '';
        index += 1;
      } else if (
        (state === 'single-quote' && character === "'") ||
        (state === 'double-quote' && character === '"') ||
        (state === 'template' && character === '`')
      ) {
        state = 'code';
      }
      continue;
    }

    if (character === '/' && next === '/') {
      result += '  ';
      index += 1;
      state = 'line-comment';
    } else if (character === '/' && next === '*') {
      result += '  ';
      index += 1;
      state = 'block-comment';
    } else {
      result += character;
      if (character === "'") state = 'single-quote';
      if (character === '"') state = 'double-quote';
      if (character === '`') state = 'template';
    }
  }

  return result;
}

function importedSpecifiers(content) {
  const source = stripComments(content);
  const matches = [];
  const patterns = [
    /\b(?:import|export)\s+(?:[^'";\n]*?\s+from\s+)?(['"])([^'"\n]+)\1/g,
    /\b(?:import|require)\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
  ];

  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const quoteOffset = match[0].indexOf(match[1]);
      matches.push({ specifier: match[2], offset: match.index + quoteOffset });
    }
  }

  return matches.sort((left, right) => left.offset - right.offset);
}

function undocumentedSuffix(path) {
  const extension = extname(path);
  const stem = basename(path, extension);
  const segments = stem.split('.');
  const tokenIndex = segments.findIndex((segment) => PLATFORM_SUFFIX_STARTS.has(segment));
  if (tokenIndex === -1) return null;

  const suffix = `.${segments.slice(tokenIndex).join('.')}`;
  return DOCUMENTED_SUFFIXES.includes(suffix) ? null : suffix;
}

function appImport(specifier, sourcePath, root, appPackages) {
  for (const [packageName, appDirectory] of appPackages) {
    if (specifier === packageName || specifier.startsWith(`${packageName}/`)) return packageName;
    if (specifier.startsWith('.') || specifier.startsWith('/')) {
      const resolvedSpecifier = resolve(dirname(sourcePath), specifier);
      const appRoot = resolve(root, appDirectory);
      if (resolvedSpecifier === appRoot || resolvedSpecifier.startsWith(`${appRoot}${sep}`)) {
        return specifier;
      }
    }
  }
  return null;
}

function readManifest(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

export function checkPlatformBoundaries(root = process.cwd()) {
  const files = [];
  walk(resolve(root, 'apps'), root, files);
  walk(resolve(root, 'packages'), root, files);
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));

  const violations = [];
  const appPackages = new Map();
  for (const file of files) {
    const match = /^apps\/([^/]+)\/package\.json$/.exec(file.relativePath);
    if (!match) continue;
    const manifest = readManifest(file.path);
    if (typeof manifest?.name === 'string') appPackages.set(manifest.name, `apps/${match[1]}`);
  }

  for (const groupingDirectory of GROUPING_DIRECTORIES) {
    const path = resolve(root, 'packages', groupingDirectory, 'package.json');
    if (existsSync(path) && lstatSync(path).isFile()) {
      violations.push({
        path: `packages/${groupingDirectory}/package.json`,
        line: 1,
        message: `Organizational grouping directory packages/${groupingDirectory} must not contain package.json`,
      });
    }
  }

  for (const file of files) {
    if (file.relativePath.endsWith('/package.json') || file.relativePath === 'package.json') {
      const manifest = readManifest(file.path);
      if (!manifest || isNativePath(file.relativePath)) continue;
      for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        const dependencies = manifest[section];
        if (!dependencies || typeof dependencies !== 'object') continue;
        for (const dependency of Object.keys(dependencies).filter(isTauriSpecifier).sort()) {
          const content = readFileSync(file.path, 'utf8');
          violations.push({
            path: file.relativePath,
            line: lineNumber(content, content.indexOf(`"${dependency}"`)),
            message: `Tauri dependency "${dependency}" is only allowed in apps/native`,
          });
        }
      }
    }

    if (!isSourceFile(file.path)) continue;
    const content = readFileSync(file.path, 'utf8');
    const suffix = undocumentedSuffix(file.path);
    if (suffix) {
      violations.push({ path: file.relativePath, line: 1, message: `Undocumented platform suffix "${suffix}"` });
    }

    for (const detector of PLATFORM_DETECTORS) {
      const match = new RegExp(`\\b${detector}\\b`).exec(stripComments(content));
      if (match) {
        violations.push({
          path: file.relativePath,
          line: lineNumber(content, match.index),
          message: `Runtime platform detector "${detector}" is not allowed`,
        });
      }
    }

    for (const { specifier, offset } of importedSpecifiers(content)) {
      if (isTauriSpecifier(specifier) && !isNativePath(file.relativePath)) {
        violations.push({
          path: file.relativePath,
          line: lineNumber(content, offset),
          message: `Tauri import "${specifier}" is only allowed in apps/native`,
        });
      }

      if (file.relativePath.startsWith('packages/')) {
        const deployableApp = appImport(specifier, file.path, root, appPackages);
        if (deployableApp) {
          violations.push({
            path: file.relativePath,
            line: lineNumber(content, offset),
            message: `Package source must not import deployable app "${deployableApp}"`,
          });
        }
      }
    }
  }

  return violations.sort((left, right) =>
    left.path.localeCompare(right.path) || left.line - right.line || left.message.localeCompare(right.message),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const violations = checkPlatformBoundaries();
  if (violations.length > 0) {
    process.stdout.write(`${violations.map((violation) => `${violation.path}:${violation.line} ${violation.message}`).join('\n')}\n`);
    process.exitCode = 1;
  }
}
