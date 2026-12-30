import type { CaptureHost, LoadedStyleSheet } from '../capture-host';

/** Google Fonts cuts one Chinese or Japanese family into over a hundred faces a weight. */
export const MAX_SOURCE_FONT_FACES = 10_000;

export interface SourceFontFace {
  family: string;
  /** The `font-weight` descriptor as declared, or `'auto'` when the rule declares none. */
  weight: string;
  italic: boolean;
  urls: string[];
}

/** Browser CSSOM parses font declarations, including stylesheet bodies whose CSSOM is cross-origin protected. */
export function collectSourceFontFaces(
  host: CaptureHost,
  sheets: readonly LoadedStyleSheet[],
  families: string[],
  maxFaces: number,
): Promise<SourceFontFace[]> {
  return host.evaluate(
    ({ sheets, families, maxFaces }) => {
      const stripQuotes = (value: string) =>
        value.trim().replace(/^["']|["']$/g, '');
      const used = new Set(
        families.map((family) => stripQuotes(family).toLowerCase()),
      );
      const loaded = new Set<string>();
      document.fonts.forEach((font) => {
        if (font.status === 'loaded')
          loaded.add(stripQuotes(font.family).toLowerCase());
      });
      const faces: SourceFontFace[] = [];
      const seen = new Map<string, SourceFontFace>();
      const readableUrls = new Set<string>();
      const sourceUrl = (value: string): string => {
        try {
          const url = new URL(value, document.baseURI);
          url.hash = '';
          return url.href;
        } catch {
          return value;
        }
      };
      const sourceBodies = new Map(
        sheets.map((source) => [sourceUrl(source.url), source]),
      );
      const consumedBodies = new Set<string>();
      // Call-local parsing scratch: each host-bounded body is parsed once,
      // then its rules are replayed at every actual source-sheet occurrence.
      const parsedBodies = new Map<string, CSSStyleSheet>();
      const readRules = (rules: CSSRuleList, base: string): void => {
        for (const rule of Array.from(rules)) {
          if (rule instanceof CSSFontFaceRule) {
            const family = stripQuotes(
              rule.style.getPropertyValue('font-family'),
            );
            if (
              !used.has(family.toLowerCase()) ||
              !loaded.has(family.toLowerCase())
            )
              continue;
            const raw = rule.style.getPropertyValue('src');
            const urls: string[] = [];
            for (const match of raw.matchAll(
              /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/g,
            )) {
              try {
                const url = new URL(
                  (match[1] ?? match[2] ?? match[3] ?? '').trim(),
                  base,
                );
                url.hash = '';
                urls.push(url.href);
              } catch {
                /* Invalid declarations are not downloadable source faces. */
              }
            }
            const face = {
              family,
              // No descriptor is CSS Fonts 4 `auto`: the font's own range, not 400.
              weight: rule.style.getPropertyValue('font-weight') || 'auto',
              italic: /italic|oblique/.test(
                rule.style.getPropertyValue('font-style'),
              ),
              urls,
            };
            const key = JSON.stringify(face);
            const previous = seen.get(key);
            if (previous) faces.splice(faces.indexOf(previous), 1);
            else if (faces.length >= maxFaces)
              throw new Error('CRYSTAL_CAPTURE_FONT_FACE_LIMIT');
            seen.set(key, face);
            faces.push(face);
          } else if (rule instanceof CSSImportRule && rule.styleSheet) {
            readSheet(rule.styleSheet, rule.href || base);
          } else if ('cssRules' in rule) {
            if (
              rule instanceof CSSMediaRule &&
              !matchMedia(rule.conditionText).matches
            )
              continue;
            if (
              rule instanceof CSSSupportsRule &&
              !CSS.supports(rule.conditionText)
            )
              continue;
            readRules((rule as CSSGroupingRule).cssRules, base);
          }
        }
      };
      const visited = new Set<CSSStyleSheet>();
      const readSheet = (sheet: CSSStyleSheet, base: string): void => {
        if (visited.has(sheet)) return;
        visited.add(sheet);
        let rules: CSSRuleList;
        try {
          rules = sheet.cssRules;
        } catch {
          // The same URL can occur as both a readable CORS sheet and a later
          // protected sheet. Its protected occurrence still participates here,
          // at this position in the font-face source order.
          if (sheet.href) readSourceBody(sheet.href);
          return;
        }
        // Live CSSOM includes script edits made since the response was loaded.
        // Parsing that response again would append stale faces after current ones
        // and make font matching prefer the old resource.
        if (sheet.href) readableUrls.add(sourceUrl(sheet.href));
        readRules(rules, sheet.href || base);
      };
      const readSourceBody = (url: string): void => {
        const key = sourceUrl(url);
        const source = sourceBodies.get(key);
        if (!source) return;
        consumedBodies.add(key);
        let sheet = parsedBodies.get(key);
        if (!sheet) {
          sheet = new CSSStyleSheet();
          sheet.replaceSync(source.text);
          parsedBodies.set(key, sheet);
        }
        readRules(sheet.cssRules, source.url);
      };
      for (const sheet of Array.from(document.styleSheets))
        readSheet(sheet, document.baseURI);
      for (const sheet of document.adoptedStyleSheets)
        readSheet(sheet, document.baseURI);
      for (const source of sheets) {
        const key = sourceUrl(source.url);
        if (readableUrls.has(key) || consumedBodies.has(key)) continue;
        // Loaded descendants of a wholly protected @import graph cannot be
        // reached through its CSSOM. Keep the existing bounded discovery of
        // those faces without appending stale copies of readable sheets.
        readSourceBody(source.url);
      }
      return faces;
    },
    { sheets, families, maxFaces },
  );
}
