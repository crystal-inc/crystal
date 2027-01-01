import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'target',
  'generated',
  'cache',
  'build',
]);
const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
]);
const GROUPING_DIRECTORIES = ['client', 'server', 'plugins', 'tooling'];
const PLATFORM_DETECTORS = ['isTauri', '__TAURI__', '__TAURI_INTERNALS__'];
/** The one module through which the native app calls its shell's commands. */
const NATIVE_INVOKE_MODULE = 'apps/native/src/host/invokeCommand.ts';
const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);
const CONTROL_FLOW_CONDITION_KEYWORDS = new Set([
  'if',
  'while',
  'for',
  'with',
  'switch',
  'catch',
]);

interface ScannedFile {
  path: string;
  relativePath: string;
  isSymbolicLink: boolean;
}

interface StringLiteral {
  value: string;
  offset: number;
  next: number;
}

interface Identifier {
  value: string;
  next: number;
}

interface ImportedSpecifier {
  specifier: string;
  offset: number;
}

interface PackageManifest {
  name?: unknown;
  [section: string]: unknown;
}

interface Violation {
  path: string;
  line: number;
  message: string;
}

function toPosix(path: string): string {
  return path.split(sep).join('/');
}

function lineNumber(content: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (content[index] === '\n') line += 1;
  }
  return line;
}

function walk(
  directory: string,
  root: string,
  approvedWorkspaceLinks: ReadonlyMap<string, string>,
  files: ScannedFile[],
): void {
  if (!existsSync(directory)) return;

  for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name),
  )) {
    if (IGNORED_DIRECTORIES.has(entry.name)) continue;

    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const relativePath = toPosix(relative(root, path));
      if (
        !isApprovedWorkspaceLink(relativePath, path, approvedWorkspaceLinks)
      ) {
        files.push({ path, relativePath, isSymbolicLink: true });
      }
    } else if (entry.isDirectory()) {
      walk(path, root, approvedWorkspaceLinks, files);
    } else if (entry.isFile()) {
      files.push({
        path,
        relativePath: toPosix(relative(root, path)),
        isSymbolicLink: false,
      });
    }
  }
}

function isSourceFile(path: string): boolean {
  return SOURCE_EXTENSIONS.has(extname(path));
}

function isApprovedWorkspaceLink(
  relativePath: string,
  path: string,
  approvedWorkspaceLinks: ReadonlyMap<string, string>,
): boolean {
  const expectedTarget = approvedWorkspaceLinks.get(relativePath);
  if (expectedTarget === undefined) return false;
  try {
    return realpathSync(path) === realpathSync(expectedTarget);
  } catch {
    return false;
  }
}

function readApprovedWorkspaceLinks(root: string): ReadonlyMap<string, string> {
  const manifestPath = resolve(root, 'scripts', 'links.manifest.sh');
  if (!existsSync(manifestPath)) return new Map();

  const manifest = readFileSync(manifestPath, 'utf8');
  const links = new Map<string, string>();
  for (const match of manifest.matchAll(
    /^[ \t]*"([^"|]+)\|([^"]+)"[ \t]*$/gm,
  )) {
    const relativePath = toPosix(match[1]);
    const linkPath = resolve(root, relativePath);
    links.set(relativePath, resolve(dirname(linkPath), match[2]));
  }
  return links;
}

function isTauriSpecifier(specifier: string): boolean {
  return specifier === '@tauri-apps' || specifier.startsWith('@tauri-apps/');
}

function isNativePath(relativePath: string): boolean {
  return (
    relativePath === 'apps/native' || relativePath.startsWith('apps/native/')
  );
}

function maskNonCode(content: string): string {
  const masked = content.split('');
  const blank = (index: number): void => {
    if (index < content.length && content[index] !== '\n') masked[index] = ' ';
  };

  function maskQuoted(index: number, quote: string): number {
    blank(index);
    for (let cursor = index + 1; cursor < content.length; cursor += 1) {
      blank(cursor);
      if (content[cursor] === '\\') {
        blank(cursor + 1);
        cursor += 1;
      } else if (content[cursor] === quote) {
        return cursor + 1;
      }
    }
    return content.length;
  }

  function maskComment(index: number): number {
    const isLineComment = content[index + 1] === '/';
    blank(index);
    blank(index + 1);
    let cursor = index + 2;
    while (cursor < content.length) {
      if (isLineComment && content[cursor] === '\n') return cursor + 1;
      blank(cursor);
      if (
        !isLineComment &&
        content[cursor] === '*' &&
        content[cursor + 1] === '/'
      ) {
        blank(cursor + 1);
        return cursor + 2;
      }
      cursor += 1;
    }
    return content.length;
  }

  function maskTemplate(index: number): number {
    blank(index);
    for (let cursor = index + 1; cursor < content.length; cursor += 1) {
      if (content[cursor] === '\\') {
        blank(cursor);
        blank(cursor + 1);
        cursor += 1;
      } else if (content[cursor] === '`') {
        blank(cursor);
        return cursor + 1;
      } else if (content[cursor] === '$' && content[cursor + 1] === '{') {
        blank(cursor);
        blank(cursor + 1);
        cursor = maskCode(cursor + 2, true) - 1;
      } else {
        blank(cursor);
      }
    }
    return content.length;
  }

  function isRegexStart(index: number): boolean {
    let cursor = index - 1;
    while (cursor >= 0 && /\s/.test(content[cursor])) cursor -= 1;
    if (cursor < 0 || /[([{:;,=!?&|+\-*%^~<>]/.test(content[cursor]))
      return true;
    if (content[cursor] === ')' && isControlFlowConditionClose(cursor))
      return true;

    const end = cursor + 1;
    while (cursor >= 0 && /[A-Za-z_$0-9]/.test(content[cursor])) cursor -= 1;
    return REGEX_PREFIX_KEYWORDS.has(content.slice(cursor + 1, end));
  }

  function isControlFlowConditionClose(index: number): boolean {
    let depth = 1;
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      if (content[cursor] === ')') {
        depth += 1;
      } else if (content[cursor] === '(') {
        depth -= 1;
        if (depth === 0) {
          let keywordEnd = cursor;
          while (keywordEnd > 0 && /\s/.test(content[keywordEnd - 1]))
            keywordEnd -= 1;
          let keywordStart = keywordEnd;
          while (
            keywordStart > 0 &&
            /[A-Za-z_$]/.test(content[keywordStart - 1])
          )
            keywordStart -= 1;
          return CONTROL_FLOW_CONDITION_KEYWORDS.has(
            content.slice(keywordStart, keywordEnd),
          );
        }
      }
    }
    return false;
  }

  function maskRegex(index: number): number {
    blank(index);
    let inCharacterClass = false;
    for (let cursor = index + 1; cursor < content.length; cursor += 1) {
      blank(cursor);
      if (content[cursor] === '\\') {
        blank(cursor + 1);
        cursor += 1;
      } else if (content[cursor] === '[') {
        inCharacterClass = true;
      } else if (content[cursor] === ']') {
        inCharacterClass = false;
      } else if (content[cursor] === '/' && !inCharacterClass) {
        let flags = cursor + 1;
        while (flags < content.length && /[A-Za-z]/.test(content[flags])) {
          blank(flags);
          flags += 1;
        }
        return flags;
      }
    }
    return content.length;
  }

  function maskCode(index: number, stopsAtClosingBrace: boolean): number {
    let cursor = index;
    let braceDepth = stopsAtClosingBrace ? 1 : 0;
    while (cursor < content.length) {
      if (
        content[cursor] === '/' &&
        (content[cursor + 1] === '/' || content[cursor + 1] === '*')
      ) {
        cursor = maskComment(cursor);
      } else if (content[cursor] === "'" || content[cursor] === '"') {
        cursor = maskQuoted(cursor, content[cursor]);
      } else if (content[cursor] === '`') {
        cursor = maskTemplate(cursor);
      } else if (content[cursor] === '/' && isRegexStart(cursor)) {
        cursor = maskRegex(cursor);
      } else if (stopsAtClosingBrace && content[cursor] === '{') {
        braceDepth += 1;
        cursor += 1;
      } else if (stopsAtClosingBrace && content[cursor] === '}') {
        braceDepth -= 1;
        cursor += 1;
        if (braceDepth === 0) return cursor;
      } else {
        cursor += 1;
      }
    }
    return cursor;
  }

  maskCode(0, false);
  return masked.join('');
}

function skipWhitespaceAndComments(content: string, index: number): number {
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

function readStringLiteral(
  content: string,
  index: number,
): StringLiteral | null {
  const quote = content[index];
  if (!["'", '"', '`'].includes(quote)) return null;

  let value = '';
  for (let cursor = index + 1; cursor < content.length; cursor += 1) {
    const character = content[cursor];
    if (character === '\\') {
      const decoded = decodeEscape(content, cursor + 1);
      if (!decoded) return null;
      value += decoded.value;
      cursor = decoded.next - 1;
    } else if (
      quote === '`' &&
      character === '$' &&
      content[cursor + 1] === '{'
    ) {
      return null;
    } else if (character === quote) {
      return { value, offset: index, next: cursor + 1 };
    } else {
      value += character;
    }
  }
  return null;
}

function decodeEscape(
  content: string,
  index: number,
): { value: string; next: number } | null {
  const character = content[index];
  if (character === undefined) return null;
  if (character === '\n') return { value: '', next: index + 1 };
  if (character === '\r')
    return {
      value: '',
      next: content[index + 1] === '\n' ? index + 2 : index + 1,
    };

  if (character === 'x') {
    const digits = content.slice(index + 1, index + 3);
    if (!/^[0-9a-fA-F]{2}$/.test(digits)) return null;
    return {
      value: String.fromCharCode(Number.parseInt(digits, 16)),
      next: index + 3,
    };
  }

  if (character === 'u') {
    if (content[index + 1] === '{') {
      const closingBrace = content.indexOf('}', index + 2);
      const digits = content.slice(index + 2, closingBrace);
      if (closingBrace === -1 || !/^[0-9a-fA-F]{1,6}$/.test(digits))
        return null;
      const codePoint = Number.parseInt(digits, 16);
      if (codePoint > 0x10ffff) return null;
      return { value: String.fromCodePoint(codePoint), next: closingBrace + 1 };
    }
    const digits = content.slice(index + 1, index + 5);
    if (!/^[0-9a-fA-F]{4}$/.test(digits)) return null;
    return {
      value: String.fromCharCode(Number.parseInt(digits, 16)),
      next: index + 5,
    };
  }

  const simpleEscapes: Readonly<Record<string, string>> = {
    b: '\b',
    f: '\f',
    n: '\n',
    r: '\r',
    t: '\t',
    v: '\v',
    0: '\0',
  };
  return { value: simpleEscapes[character] ?? character, next: index + 1 };
}

function readIdentifier(content: string, index: number): Identifier | null {
  const match = /^[A-Za-z_$][\w$]*/.exec(content.slice(index));
  return match ? { value: match[0], next: index + match[0].length } : null;
}

function findFromSpecifier(
  content: string,
  index: number,
): StringLiteral | null {
  let cursor = index;
  while (cursor < content.length) {
    cursor = skipWhitespaceAndComments(content, cursor);
    const character = content[cursor];
    if (!character || character === ';') return null;

    if (["'", '"', '`'].includes(character)) {
      const literal = readStringLiteral(content, cursor);
      cursor = literal?.next ?? cursor + 1;
      continue;
    }

    const identifier = readIdentifier(content, cursor);
    if (identifier?.value === 'from') {
      const literal = readStringLiteral(
        content,
        skipWhitespaceAndComments(content, identifier.next),
      );
      return literal;
    }
    cursor = identifier?.next ?? cursor + 1;
  }
  return null;
}

function importedSpecifiers(content: string): ImportedSpecifier[] {
  const matches: ImportedSpecifier[] = [];
  for (let cursor = 0; cursor < content.length;) {
    if (
      content[cursor] === '/' &&
      (content[cursor + 1] === '/' || content[cursor + 1] === '*')
    ) {
      cursor = skipWhitespaceAndComments(content, cursor);
      continue;
    }
    if (["'", '"', '`'].includes(content[cursor])) {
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
      literal = ["'", '"', '`'].includes(content[next])
        ? readStringLiteral(content, next)
        : findFromSpecifier(content, next);
    } else if (
      (identifier.value === 'import' || identifier.value === 'require') &&
      content[next] === '('
    ) {
      literal = readStringLiteral(
        content,
        skipWhitespaceAndComments(content, next + 1),
      );
    } else if (identifier.value === 'export') {
      literal = findFromSpecifier(content, next);
    }

    if (literal) {
      matches.push({ specifier: literal.value, offset: literal.offset });
      cursor = literal.next;
    }
  }

  return matches.sort(
    (left, right) =>
      left.offset - right.offset ||
      left.specifier.localeCompare(right.specifier),
  );
}

function appImport(
  specifier: string,
  sourcePath: string,
  root: string,
  appPackages: ReadonlyMap<string, string>,
  appDirectories: ReadonlySet<string>,
): string | null {
  for (const packageName of appPackages.keys()) {
    if (specifier === packageName || specifier.startsWith(`${packageName}/`))
      return packageName;
  }

  if (specifier.startsWith('.') || specifier.startsWith('/')) {
    const resolvedSpecifier = resolve(dirname(sourcePath), specifier);
    for (const appDirectory of appDirectories) {
      const appRoot = resolve(root, appDirectory);
      if (
        resolvedSpecifier === appRoot ||
        resolvedSpecifier.startsWith(`${appRoot}${sep}`)
      )
        return specifier;
    }
  }
  return null;
}

function readManifest(
  path: string,
):
  | { manifest: PackageManifest; malformed: false }
  | { manifest: null; malformed: true } {
  try {
    return {
      manifest: JSON.parse(readFileSync(path, 'utf8')) as PackageManifest,
      malformed: false,
    };
  } catch {
    return { manifest: null, malformed: true };
  }
}

/** A Rust composition root registers the script as an invocation bootstrap.
 * This is structural ownership, not a filename exemption or runtime detection.
 */
function nativeInvocationBootstraps(
  files: readonly ScannedFile[],
): ReadonlySet<string> {
  const scripts = new Set<string>();
  for (const file of files) {
    if (
      !isNativePath(file.relativePath) ||
      !file.relativePath.startsWith('apps/native/src-tauri/') ||
      extname(file.path) !== '.rs' ||
      file.isSymbolicLink
    )
      continue;
    const source = readFileSync(file.path, 'utf8');
    const code = maskNonCode(source);
    for (const match of source.matchAll(
      /\bappend_invoke_initialization_script\s*\(\s*include_str!\s*\(\s*"([^"\n]+)"\s*\)\s*\)/g,
    )) {
      // Ignore commented-out registration just as source detector scanning does.
      if (
        !code
          .slice(
            match.index,
            match.index + 'append_invoke_initialization_script'.length,
          )
          .trim()
      )
        continue;
      scripts.add(resolve(dirname(file.path), match[1]));
    }
  }
  return scripts;
}

function isDirectBootstrapInvocation(code: string, offset: number): boolean {
  // Only a direct, nonoptional invocation statement is a bridge use. Reading
  // the bridge, aliasing invoke, conditions and optional fallbacks stay probes.
  const prefix = code.slice(0, offset);
  const suffix = code.slice(offset + '__TAURI_INTERNALS__'.length);
  if (
    !/(?:^|[;{}])\s*(?:(?:void|await|return)\s+)?window\s*\.\s*$/.test(prefix)
  )
    return false;
  const invoke = /^\s*\.\s*invoke\s*\(/.exec(suffix);
  if (!invoke) return false;
  let cursor = invoke[0].length - 1;
  const finishCall = () => {
    let depth = 0;
    for (; cursor < suffix.length; cursor += 1) {
      if (suffix[cursor] === '(') depth += 1;
      if (suffix[cursor] === ')' && --depth === 0) {
        cursor += 1;
        return true;
      }
    }
    return false;
  };
  if (!finishCall()) return false;
  while (true) {
    const continuation = /^\s*\.\s*(?:catch|then|finally)\s*\(/.exec(
      suffix.slice(cursor),
    );
    if (!continuation) break;
    cursor += continuation[0].length - 1;
    if (!finishCall()) return false;
  }
  // A call's result used as a condition is still a detector, even though the
  // member expression itself is direct. Only complete invocation statements pass.
  return /^\s*(?:;|}|$)/.test(suffix.slice(cursor));
}

/**
 * The native invoke module names the bridge in a type cast and calls it at once.
 * Neither can ask whether the bridge is there: without it the call throws.
 */
function isInvokeModuleBridgeUse(code: string, offset: number): boolean {
  const prefix = code.slice(0, offset);
  const suffix = code.slice(offset + '__TAURI_INTERNALS__'.length);
  return (
    (/\bas\s*\{\s*$/.test(prefix) && /^\s*:/.test(suffix)) ||
    (/[^?]\.\s*$/.test(prefix) && /^\s*\.\s*invoke\s*[<(]/.test(suffix))
  );
}

/** The uses of Tauri's bridge that are not a platform probe. */
function isBridgeUse(
  file: ScannedFile,
  code: string,
  offset: number,
  bootstraps: ReadonlySet<string>,
): boolean {
  // The native app's tests stand in for the shell, and never ship.
  if (file.relativePath.startsWith('apps/native/__tests__/')) return true;
  if (file.relativePath === NATIVE_INVOKE_MODULE)
    return isInvokeModuleBridgeUse(code, offset);
  return (
    bootstraps.has(file.path) &&
    isNativePath(file.relativePath) &&
    extname(file.path) === '.js' &&
    isDirectBootstrapInvocation(code, offset)
  );
}

export function checkPlatformBoundaries(root = process.cwd()): Violation[] {
  const files: ScannedFile[] = [];
  const approvedWorkspaceLinks = readApprovedWorkspaceLinks(root);
  walk(resolve(root, 'apps'), root, approvedWorkspaceLinks, files);
  walk(resolve(root, 'packages'), root, approvedWorkspaceLinks, files);
  files.sort((left, right) =>
    left.relativePath.localeCompare(right.relativePath),
  );

  const bootstraps = nativeInvocationBootstraps(files);
  const violations: Violation[] = [];
  const appPackages = new Map<string, string>();
  const appDirectories = new Set<string>();
  for (const file of files) {
    const appDirectoryMatch = /^apps\/([^/]+)\//.exec(file.relativePath);
    if (appDirectoryMatch) appDirectories.add(`apps/${appDirectoryMatch[1]}`);
    const match = /^apps\/([^/]+)\/package\.json$/.exec(file.relativePath);
    if (!match) continue;
    const { manifest } = readManifest(file.path);
    if (typeof manifest?.name === 'string')
      appPackages.set(manifest.name, `apps/${match[1]}`);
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
      violations.push({
        path: file.relativePath,
        line: 1,
        message: 'Symbolic links are not allowed in scanned roots',
      });
      continue;
    }

    if (
      file.relativePath.endsWith('/package.json') ||
      file.relativePath === 'package.json'
    ) {
      const { manifest, malformed } = readManifest(file.path);
      if (malformed) {
        violations.push({
          path: file.relativePath,
          line: 1,
          message: 'Malformed package.json',
        });
        continue;
      }
      if (isNativePath(file.relativePath)) continue;
      for (const section of [
        'dependencies',
        'devDependencies',
        'optionalDependencies',
        'peerDependencies',
      ]) {
        const dependencies = manifest[section];
        if (!dependencies || typeof dependencies !== 'object') continue;
        for (const dependency of Object.keys(dependencies)
          .filter(isTauriSpecifier)
          .sort()) {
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

    const code = maskNonCode(content);
    for (const detector of PLATFORM_DETECTORS) {
      const match = [
        ...code.matchAll(new RegExp(`\\b${detector}\\b`, 'g')),
      ].find(
        (candidate) =>
          !(
            detector === '__TAURI_INTERNALS__' &&
            isBridgeUse(file, code, candidate.index, bootstraps)
          ),
      );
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
        const deployableApp = appImport(
          specifier,
          file.path,
          root,
          appPackages,
          appDirectories,
        );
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

  return violations.sort(
    (left, right) =>
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.message.localeCompare(right.message),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const violations = checkPlatformBoundaries();
  if (violations.length > 0) {
    process.stdout.write(
      `${violations.map((violation) => `${violation.path}:${violation.line} ${violation.message}`).join('\n')}\n`,
    );
    process.exitCode = 1;
  }
}
