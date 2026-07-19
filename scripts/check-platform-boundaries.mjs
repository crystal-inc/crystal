import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const IGNORED_DIRECTORIES = new Set(['node_modules', 'dist', 'target', 'generated', 'cache', 'build']);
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
    if (IGNORED_DIRECTORIES.has(entry.name)) continue;

    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const relativePath = toPosix(relative(root, path));
      if (!isWorkspacePackageLink(relativePath)) {
        files.push({ path, relativePath, isSymbolicLink: true });
      }
    } else if (entry.isDirectory()) {
      walk(path, root, files);
    } else if (entry.isFile()) {
      files.push({ path, relativePath: toPosix(relative(root, path)), isSymbolicLink: false });
    }
  }
}

function isSourceFile(path) {
  return SOURCE_EXTENSIONS.has(extname(path));
}

function isWorkspacePackageLink(relativePath) {
  return /^packages\/[^/]+$/.test(relativePath);
}

function isTauriSpecifier(specifier) {
  return specifier === '@tauri-apps' || specifier.startsWith('@tauri-apps/');
}

function isNativePath(relativePath) {
  return relativePath === 'apps/native' || relativePath.startsWith('apps/native/');
}

function maskNonCode(content) {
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
      result += character === '\n' ? '\n' : ' ';
      if (character === '\\') {
        result += next === '\n' ? '\n' : ' ';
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

function skipWhitespaceAndComments(content, index) {
  let cursor = index;
  while (cursor < content.length) {
    if (/\s/.test(content[cursor])) {
      cursor += 1;
    } else if (content[cursor] === '/' && content[cursor + 1] === '/') {
      cursor = content.indexOf('\n', cursor + 2);
      if (cursor === -1) return content.length;
    } else if (content[cursor] === '/' && content[cursor + 1] === '*') {
      cursor = content.indexOf('*/', cursor + 2);
      if (cursor === -1) return content.length;
      cursor += 2;
    } else {
      break;
    }
  }
  return cursor;
}

function readStringLiteral(content, index) {
  const quote = content[index];
  if (!['\'', '"', '`'].includes(quote)) return null;

  let value = '';
  for (let cursor = index + 1; cursor < content.length; cursor += 1) {
    const character = content[cursor];
    if (character === '\\') {
      value += character + (content[cursor + 1] ?? '');
      cursor += 1;
    } else if (quote === '`' && character === '$' && content[cursor + 1] === '{') {
      return null;
    } else if (character === quote) {
      return { value, offset: index, next: cursor + 1 };
    } else {
      value += character;
    }
  }
  return null;
}

function readIdentifier(content, index) {
  const match = /^[A-Za-z_$][\w$]*/.exec(content.slice(index));
  return match ? { value: match[0], next: index + match[0].length } : null;
}

function findFromSpecifier(content, index) {
  let cursor = index;
  while (cursor < content.length) {
    cursor = skipWhitespaceAndComments(content, cursor);
    const character = content[cursor];
    if (!character || character === ';') return null;

    if (['\'', '"', '`'].includes(character)) {
      const literal = readStringLiteral(content, cursor);
      cursor = literal?.next ?? cursor + 1;
      continue;
    }

    const identifier = readIdentifier(content, cursor);
    if (identifier?.value === 'from') {
      const literal = readStringLiteral(content, skipWhitespaceAndComments(content, identifier.next));
      return literal;
    }
    cursor = identifier?.next ?? cursor + 1;
  }
  return null;
}

function importedSpecifiers(content) {
  const matches = [];
  for (let cursor = 0; cursor < content.length;) {
    if (content[cursor] === '/' && (content[cursor + 1] === '/' || content[cursor + 1] === '*')) {
      cursor = skipWhitespaceAndComments(content, cursor);
      continue;
    }
    if (['\'', '"', '`'].includes(content[cursor])) {
      const literal = readStringLiteral(content, cursor);
      cursor = literal?.next ?? cursor + 1;
      continue;
    }

    const identifier = readIdentifier(content, cursor);
    if (!identifier || content[cursor - 1] === '.') {
      cursor += 1;
      continue;
    }
    cursor = identifier.next;
    if (!['import', 'export', 'require'].includes(identifier.value)) continue;

    const next = skipWhitespaceAndComments(content, identifier.next);
    let literal = null;
    if (identifier.value === 'import' && content[next] !== '(') {
      literal = ['\'', '"', '`'].includes(content[next])
        ? readStringLiteral(content, next)
        : findFromSpecifier(content, next);
    } else if ((identifier.value === 'import' || identifier.value === 'require') && content[next] === '(') {
      literal = readStringLiteral(content, skipWhitespaceAndComments(content, next + 1));
    } else if (identifier.value === 'export') {
      literal = findFromSpecifier(content, next);
    }

    if (literal) {
      matches.push({ specifier: literal.value, offset: literal.offset });
      cursor = literal.next;
    }
  }

  return matches.sort((left, right) => left.offset - right.offset || left.specifier.localeCompare(right.specifier));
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

function appImport(specifier, sourcePath, root, appPackages, appDirectories) {
  for (const [packageName, appDirectory] of appPackages) {
    if (specifier === packageName || specifier.startsWith(`${packageName}/`)) return packageName;
  }

  if (specifier.startsWith('.') || specifier.startsWith('/')) {
    const resolvedSpecifier = resolve(dirname(sourcePath), specifier);
    for (const appDirectory of appDirectories) {
      const appRoot = resolve(root, appDirectory);
      if (resolvedSpecifier === appRoot || resolvedSpecifier.startsWith(`${appRoot}${sep}`)) return specifier;
    }
  }
  return null;
}

function readManifest(path) {
  try {
    return { manifest: JSON.parse(readFileSync(path, 'utf8')), malformed: false };
  } catch {
    return { manifest: null, malformed: true };
  }
}

export function checkPlatformBoundaries(root = process.cwd()) {
  const files = [];
  walk(resolve(root, 'apps'), root, files);
  walk(resolve(root, 'packages'), root, files);
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));

  const violations = [];
  const appPackages = new Map();
  const appDirectories = new Set();
  for (const file of files) {
    const appDirectoryMatch = /^apps\/([^/]+)\//.exec(file.relativePath);
    if (appDirectoryMatch) appDirectories.add(`apps/${appDirectoryMatch[1]}`);
    const match = /^apps\/([^/]+)\/package\.json$/.exec(file.relativePath);
    if (!match) continue;
    const { manifest } = readManifest(file.path);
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
    if (file.isSymbolicLink) {
      violations.push({ path: file.relativePath, line: 1, message: 'Symbolic links are not allowed in scanned roots' });
      continue;
    }

    if (file.relativePath.endsWith('/package.json') || file.relativePath === 'package.json') {
      const { manifest, malformed } = readManifest(file.path);
      if (malformed) {
        violations.push({ path: file.relativePath, line: 1, message: 'Malformed package.json' });
        continue;
      }
      if (isNativePath(file.relativePath)) continue;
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
      const match = new RegExp(`\\b${detector}\\b`).exec(maskNonCode(content));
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
        const deployableApp = appImport(specifier, file.path, root, appPackages, appDirectories);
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

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const violations = checkPlatformBoundaries();
  if (violations.length > 0) {
    process.stdout.write(`${violations.map((violation) => `${violation.path}:${violation.line} ${violation.message}`).join('\n')}\n`);
    process.exitCode = 1;
  }
}
