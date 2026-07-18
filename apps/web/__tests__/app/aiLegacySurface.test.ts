import { readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sourceRoot = resolve(webRoot, 'src');
const sourceExtensions = new Set(['.css', '.html', '.js', '.json', '.jsx', '.mjs', '.ts', '.tsx']);
const configFiles = readdirSync(webRoot, { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isFile() &&
      (entry.name.startsWith('.env') || sourceExtensions.has(extname(entry.name))),
  )
  .map((entry) => resolve(webRoot, entry.name));

function sourceFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return sourceExtensions.has(extname(entry.name)) ? [path] : [];
  });
}

const forbiddenLegacySurface = [
  ['autocomplete host mount', /\bAutocompleteMount\b/],
  ['eager AI experiment import', /@repo\/ai\/experiments/],
  ['legacy experiment autostart', /\brunExperiment\b/],
  ['active-document AI bridge', /\bsetBridgeWorkspace\b|@repo\/ai\/bridge/],
  ['legacy active-document AI bridge references', /\bAI bridge\b/],
  ['active-document AI preview channel', /\bai\/preview(?:\/|\b)/],
  ['active-document preview consumer', /\binstallPreviewConsumer\b/],
  ['active-document AI preview store', /\buseAiPreviewStore\b|\/aiPreview(?:['"]|\.)/],
  ['stale AI preview host comments', /\bAI ghosts\b|\bpreview consumer\b/],
  ['client provider installation', /\binstallAi(?:From\w+)?\b/],
  ['legacy AI dev-panel style source', /@repo\/ai\/src\/devPanel/],
  ['legacy AI Vite entry', /@repo\/ai\/vite/],
  ['legacy AI proxy', /\baiProxy\b/],
  ['Moonshot browser credential', /\bVITE_MOONSHOT_API_KEY\b/],
  ['Anthropic browser credential', /\bVITE_ANTHROPIC_API_KEY\b/],
  ['OpenAI browser credential', /\bVITE_OPENAI_API_KEY\b/],
  ['Google browser credential', /\bVITE_GOOGLE_API_KEY\b/],
] as const;

describe('public web host has no legacy AI integration', () => {
  it.each(forbiddenLegacySurface)('contains no %s', (_label, pattern) => {
    const findings = [...sourceFiles(sourceRoot), ...configFiles].flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      return pattern.test(source) ? [relative(webRoot, path)] : [];
    });

    expect(findings).toEqual([]);
  });
});
