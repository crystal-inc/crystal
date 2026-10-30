/** Self-contained: only protected CSSOM needs loaded response bodies from a host. */
export function listProtectedStyleSheetUrls(): string[] {
  const urls = new Set<string>();
  const visited = new Set<CSSStyleSheet>();
  const visit = (sheet: CSSStyleSheet): void => {
    if (visited.has(sheet)) return;
    visited.add(sheet);
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      if (sheet.href) urls.add(sheet.href);
      return;
    }
    for (const rule of rules)
      if (rule instanceof CSSImportRule && rule.styleSheet)
        visit(rule.styleSheet);
  };
  for (const sheet of Array.from(document.styleSheets)) visit(sheet);
  for (const sheet of document.adoptedStyleSheets ?? []) visit(sheet);
  return [...urls];
}
