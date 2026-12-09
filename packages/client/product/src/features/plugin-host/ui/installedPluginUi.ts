import { parse, serialize, type DefaultTreeAdapterMap } from 'parse5';
import {
  generate,
  parse as parseCss,
  walk,
  type CssNode,
  type Url,
} from 'css-tree';
import {
  parsePluginPackage,
  type InstalledPluginArtifact,
} from '@crystal/plugin-runtime';

type HtmlNode = DefaultTreeAdapterMap['node'];
type HtmlElement = DefaultTreeAdapterMap['element'];
type HtmlText = DefaultTreeAdapterMap['textNode'];

export type PluginUiPreparationErrorKind =
  | 'PluginUiMissing'
  | 'PluginUiInvalidEncoding'
  | 'PluginUiAssetMissing'
  | 'UnsafePluginUi';

export class PluginUiPreparationError extends Error {
  readonly kind: PluginUiPreparationErrorKind;

  constructor(kind: PluginUiPreparationErrorKind, message: string) {
    super(message);
    this.name = 'PluginUiPreparationError';
    this.kind = kind;
  }
}

export interface PluginUiObjectUrls {
  readonly createObjectUrl: (blob: Blob) => string;
  readonly revokeObjectUrl: (url: string) => void;
}

export interface PreparedPluginUi {
  readonly html: string;
  revoke(): void;
}

const defaultObjectUrls: PluginUiObjectUrls = {
  createObjectUrl: (blob) => URL.createObjectURL(blob),
  revokeObjectUrl: (url) => URL.revokeObjectURL(url),
};

const RESOURCE_ATTRIBUTES = new Map<string, readonly string[]>([
  ['audio', ['src']],
  ['image', ['href', 'xlink:href']],
  ['img', ['src']],
  ['input', ['src']],
  ['script', ['src']],
  ['source', ['src']],
  ['track', ['src']],
  ['use', ['href', 'xlink:href']],
  ['video', ['poster', 'src']],
]);

const FORBIDDEN_ELEMENTS = new Set(['embed', 'frame', 'iframe', 'object']);

const MIME_TYPES: Readonly<Record<string, string>> = Object.freeze({
  css: 'text/css',
  gif: 'image/gif',
  html: 'text/html',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'text/javascript',
  json: 'application/json',
  mjs: 'text/javascript',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  ogg: 'audio/ogg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webm: 'video/webm',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
});

function isElement(node: HtmlNode): node is HtmlElement {
  return 'tagName' in node && typeof node.tagName === 'string';
}

function childNodes(node: HtmlNode): HtmlNode[] {
  return 'childNodes' in node ? (node.childNodes as HtmlNode[]) : [];
}

function attribute(element: HtmlElement, name: string): string | undefined {
  return element.attrs.find((item) => item.name === name)?.value;
}

function setAttribute(element: HtmlElement, name: string, value: string): void {
  const current = element.attrs.find((item) => item.name === name);
  if (current) current.value = value;
  else element.attrs.push({ name, value });
}

function mimeType(path: string): string {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return MIME_TYPES[extension] ?? 'application/octet-stream';
}

function directory(path: string): string {
  const separator = path.lastIndexOf('/');
  return separator < 0 ? '' : path.slice(0, separator + 1);
}

function resolveArtifactPath(
  basePath: string,
  reference: string,
): string | 'inline' {
  const trimmed = reference.trim();
  if (trimmed.startsWith('#') || trimmed.startsWith('data:')) return 'inline';
  if (
    trimmed.length === 0 ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    trimmed.includes('%') ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed)
  ) {
    throw new PluginUiPreparationError(
      'UnsafePluginUi',
      `unsafe plugin UI URL: ${reference}`,
    );
  }
  const resolved: string[] = [];
  for (const segment of `${directory(basePath)}${trimmed}`.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (resolved.length === 0)
        throw new PluginUiPreparationError(
          'UnsafePluginUi',
          'UI asset escapes package root',
        );
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }
  if (resolved.length === 0)
    throw new PluginUiPreparationError(
      'UnsafePluginUi',
      'UI asset path is empty',
    );
  return resolved.join('/');
}

function cssUrls(ast: CssNode): Url[] {
  const urls: Url[] = [];
  walk(ast, {
    enter(node: CssNode) {
      if (node.type === 'Atrule' && node.name.toLowerCase() === 'import') {
        throw new PluginUiPreparationError(
          'UnsafePluginUi',
          'CSS @import is not allowed',
        );
      }
      if (node.type === 'Raw') {
        throw new PluginUiPreparationError(
          'UnsafePluginUi',
          'unparsed CSS is not allowed',
        );
      }
      if (node.type === 'Function' && node.name.toLowerCase() === 'local') {
        throw new PluginUiPreparationError(
          'UnsafePluginUi',
          'local system font lookup is not allowed',
        );
      }
      if (node.type === 'Url') urls.push(node);
    },
  });
  return urls;
}

export async function prepareInstalledPluginUi(
  artifact: InstalledPluginArtifact,
  objectUrls: PluginUiObjectUrls = defaultObjectUrls,
): Promise<PreparedPluginUi> {
  const parsed = await parsePluginPackage(artifact.packageBytes);
  if (
    !parsed.ok ||
    parsed.artifact.manifest.id !== artifact.pluginId ||
    parsed.artifact.manifest.ui === undefined
  ) {
    throw new PluginUiPreparationError(
      'PluginUiMissing',
      'installed plugin has no valid UI entrypoint',
    );
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const uiPath = parsed.artifact.manifest.ui.path;
  const uiBytes = parsed.artifact.files.get(uiPath);
  if (!uiBytes)
    throw new PluginUiPreparationError(
      'PluginUiMissing',
      'installed plugin UI entrypoint is missing',
    );
  const created: string[] = [];
  const cache = new Map<string, string>();
  const resolving = new Set<string>();
  let revoked = false;
  const revoke = (): void => {
    if (revoked) return;
    revoked = true;
    for (const url of created) objectUrls.revokeObjectUrl(url);
  };

  const rewriteCss = async (
    source: string,
    sourcePath: string,
    context: 'stylesheet' | 'declarationList',
  ) => {
    let ast: CssNode;
    try {
      ast = parseCss(source, { context }) as CssNode;
    } catch {
      throw new PluginUiPreparationError(
        'UnsafePluginUi',
        `invalid CSS in ${sourcePath}`,
      );
    }
    for (const urlNode of cssUrls(ast)) {
      const path = resolveArtifactPath(sourcePath, urlNode.value);
      if (path !== 'inline') urlNode.value = await assetUrl(path);
    }
    return generate(ast);
  };

  const assetUrl = async (path: string): Promise<string> => {
    const cached = cache.get(path);
    if (cached) return cached;
    if (resolving.has(path))
      throw new PluginUiPreparationError(
        'UnsafePluginUi',
        'cyclic UI asset reference',
      );
    const bytes = parsed.artifact.files.get(path);
    if (!bytes)
      throw new PluginUiPreparationError(
        'PluginUiAssetMissing',
        `missing plugin UI asset: ${path}`,
      );
    resolving.add(path);
    try {
      const content =
        mimeType(path) === 'text/css'
          ? await rewriteCss(decoder.decode(bytes), path, 'stylesheet')
          : new Uint8Array(bytes);
      const url = objectUrls.createObjectUrl(
        new Blob([content], { type: mimeType(path) }),
      );
      cache.set(path, url);
      created.push(url);
      return url;
    } catch (error) {
      if (error instanceof TypeError) {
        throw new PluginUiPreparationError(
          'PluginUiInvalidEncoding',
          `invalid UTF-8 UI asset: ${path}`,
        );
      }
      throw error;
    } finally {
      resolving.delete(path);
    }
  };

  try {
    let source: string;
    try {
      source = decoder.decode(uiBytes);
    } catch {
      throw new PluginUiPreparationError(
        'PluginUiInvalidEncoding',
        'plugin UI must be UTF-8 HTML',
      );
    }
    const document = parse(source) as DefaultTreeAdapterMap['document'];
    const visit = async (node: HtmlNode): Promise<void> => {
      if (isElement(node)) {
        const tag = node.tagName.toLowerCase();
        const isRefresh =
          tag === 'meta' &&
          attribute(node, 'http-equiv')?.trim().toLowerCase() === 'refresh';
        if (
          tag === 'base' ||
          FORBIDDEN_ELEMENTS.has(tag) ||
          isRefresh ||
          node.attrs.some((item) => item.name === 'srcset')
        ) {
          throw new PluginUiPreparationError(
            'UnsafePluginUi',
            `${tag} contains unsupported navigation or sources`,
          );
        }
        if (tag === 'a' || tag === 'area') {
          const href = attribute(node, 'href');
          if (href !== undefined && !href.trim().startsWith('#')) {
            throw new PluginUiPreparationError(
              'UnsafePluginUi',
              'plugin UI navigation is not allowed',
            );
          }
        }
        if (tag === 'form' && attribute(node, 'action') !== undefined) {
          throw new PluginUiPreparationError(
            'UnsafePluginUi',
            'plugin UI form actions are not allowed',
          );
        }
        if (tag === 'link') {
          const href = attribute(node, 'href');
          const rel = attribute(node, 'rel')?.toLowerCase().split(/\s+/) ?? [];
          if (href !== undefined) {
            if (!rel.includes('stylesheet')) {
              throw new PluginUiPreparationError(
                'UnsafePluginUi',
                'only installed stylesheets may use link href',
              );
            }
            const path = resolveArtifactPath(uiPath, href);
            if (path === 'inline')
              throw new PluginUiPreparationError(
                'UnsafePluginUi',
                'stylesheet must be installed',
              );
            setAttribute(node, 'href', await assetUrl(path));
          }
        }
        for (const name of RESOURCE_ATTRIBUTES.get(tag) ?? []) {
          const value = attribute(node, name);
          if (value === undefined) continue;
          const path = resolveArtifactPath(uiPath, value);
          if (path !== 'inline') setAttribute(node, name, await assetUrl(path));
        }
        const inlineStyle = attribute(node, 'style');
        if (inlineStyle !== undefined) {
          setAttribute(
            node,
            'style',
            await rewriteCss(inlineStyle, uiPath, 'declarationList'),
          );
        }
        if (tag === 'style') {
          for (const child of childNodes(node)) {
            if (child.nodeName === '#text') {
              (child as HtmlText).value = await rewriteCss(
                (child as HtmlText).value,
                uiPath,
                'stylesheet',
              );
            }
          }
        }
      }
      for (const child of childNodes(node)) await visit(child);
    };
    await visit(document);
    return Object.freeze({ html: serialize(document), revoke });
  } catch (error) {
    revoke();
    throw error;
  }
}
