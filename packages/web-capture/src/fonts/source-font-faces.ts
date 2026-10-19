import type { CaptureHost, LoadedStyleSheet } from '../capture-host';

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
      const seen = new Set<string>();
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
            if (seen.has(key)) continue;
            if (faces.length >= maxFaces)
              throw new Error('CRYSTAL_CAPTURE_FONT_FACE_LIMIT');
            seen.add(key);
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
          return;
        }
        readRules(rules, sheet.href || base);
      };
      for (const sheet of Array.from(document.styleSheets))
        readSheet(sheet, document.baseURI);
      for (const sheet of document.adoptedStyleSheets)
        readSheet(sheet, document.baseURI);
      for (const source of sheets) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(source.text);
        readSheet(sheet, source.url);
      }
      return faces;
    },
    { sheets, families, maxFaces },
  );
}
