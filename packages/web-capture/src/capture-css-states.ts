/** Only computed paint/pose endpoints; no author CSS or page script crosses the boundary. */
export interface CapturedCssState {
  hover: boolean;
  active: boolean;
  focusVisible: boolean;
  opacity?: number;
  backgroundColor?: string;
  transform?: [number, number, number, number, number, number];
  transformOrigin?: [number, number];
}
export interface CapturedCssStateLayer {
  index: number;
  focusable: boolean;
  states: CapturedCssState[];
  unsupported: string[];
}

/**
 * Self-contained browser closure. Replacing pseudo classes in place keeps native
 * specificity, order, layers, !important, @media and @supports resolution intact.
 */
export async function captureCssStates(options: {
  stateKey: string;
  maxCssBytes: number;
  maxRules: number;
  maxScannedRules?: number;
  maxSelectors: number;
  maxSamples: number;
  maxMs: number;
  styleSheets?: readonly { url: string; text: string }[];
}): Promise<{ layers: CapturedCssStateLayer[]; warnings: string[] }> {
  const started = performance.now();
  const marker = `data-crystal-capture-css-state-${crypto.getRandomValues(new Uint32Array(2)).join('-')}`;
  const elements = (globalThis as unknown as Record<string, unknown>)[
    options.stateKey
  ] as (Element | null)[];
  const indices = new Map<Element, number>();
  elements?.forEach((element, index) => {
    if (element) indices.set(element, index);
  });
  const warnings = new Set<string>();
  for (const element of indices.keys()) {
    const root = element.getRootNode();
    if (
      root instanceof ShadowRoot &&
      (root.querySelector('style,link[rel="stylesheet"]') ||
        root.adoptedStyleSheets.length)
    ) {
      warnings.add('Shadow-root CSS interaction rules were not captured');
      break;
    }
  }
  type Candidate = {
    index: number;
    properties: Set<string>;
    unsupported: Set<string>;
    nativeState: boolean;
    flags: number;
  };
  const candidates = new Map<Element, Candidate>();
  const diagnosticCandidates = new Map<Element, Candidate>();
  const changed: { rule: CSSStyleRule; selector: string }[] = [];
  const prepared: {
    rule: CSSStyleRule;
    selector: string;
    replacement: string;
    targets: { query: string; flag: number }[];
  }[] = [];
  const result: CapturedCssStateLayer[] = [];
  let cssBytes = 0,
    scannedRules = 0,
    rules = 0,
    selectors = 0,
    samples = 0;
  const maxScannedRules = options.maxScannedRules ?? options.maxRules;
  let phase = 'discovery';
  let discoveryComplete = true;
  const reportedBudgets = new Set<string>();
  const exhausted = () =>
    performance.now() - started > options.maxMs ||
    rules > options.maxRules ||
    scannedRules > maxScannedRules ||
    selectors > options.maxSelectors ||
    cssBytes > options.maxCssBytes;
  const budgetWarning = (reason?: string, value?: number, limit?: number) => {
    warnings.add(
      'CSS interaction capture reached its bounded rule, selector or sampling budget',
    );
    if (!reason) {
      if (scannedRules > maxScannedRules) {
        reason = 'scanned-rules';
        value = scannedRules;
        limit = maxScannedRules;
      } else if (rules > options.maxRules) {
        reason = 'state-rules';
        value = rules;
        limit = options.maxRules;
      } else if (selectors > options.maxSelectors) {
        reason = 'selectors';
        value = selectors;
        limit = options.maxSelectors;
      } else if (cssBytes > options.maxCssBytes) {
        reason = 'css-bytes';
        value = cssBytes;
        limit = options.maxCssBytes;
      } else {
        reason = 'elapsed-ms';
        value = performance.now() - started;
        limit = options.maxMs;
      }
    }
    if (!reportedBudgets.has(reason)) {
      reportedBudgets.add(reason);
      warnings.add(
        `CSS interaction budget ${reason} exceeded in ${phase}: ${Math.round(value ?? 0)}/${limit ?? 0}; scanned=${scannedRules}, stateRules=${rules}, selectors=${selectors}, samples=${samples}, elapsedMs=${Math.round(performance.now() - started)}`,
      );
    }
  };
  const candidate = (element: Element, supported = false) => {
    const index = indices.get(element);
    if (index === undefined) return undefined;
    const sampled = candidates.get(element);
    if (sampled) return sampled;
    const diagnostic = diagnosticCandidates.get(element);
    if (diagnostic && !supported) return diagnostic;
    const entries = supported ? candidates : diagnosticCandidates;
    if (entries.size >= options.maxSamples) {
      budgetWarning(
        supported ? 'candidates' : 'diagnostic-candidates',
        entries.size + 1,
        options.maxSamples,
      );
      return undefined;
    }
    const entry = diagnostic ?? {
      index,
      properties: new Set<string>(),
      unsupported: new Set<string>(),
      nativeState: element.matches(':hover,:active,:focus-visible'),
      flags: 0,
    };
    if (supported) diagnosticCandidates.delete(element);
    entries.set(element, entry);
    return entry;
  };
  // This is only a lexical guard; native selectors perform all matching and
  // validation. Escaped identifiers and quoted attribute values remain intact.
  const selectorTokens = (selector: string) => {
    const commas: number[] = [],
      colons: number[] = [];
    let quote = '',
      brackets = 0,
      functional = false,
      nesting = false;
    for (let at = 0; at < selector.length; at++) {
      const char = selector[at]!;
      if (char === '\\') {
        at++;
        continue;
      }
      if (quote) {
        if (char === quote) quote = '';
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        continue;
      }
      if (char === '[') brackets++;
      if (char === ']') brackets--;
      if (brackets) continue;
      if (char === '(' || char === ')') functional = true;
      if (char === '&') nesting = true;
      if (char === ',') commas.push(at);
      if (char === ':') colons.push(at);
    }
    return {
      commas,
      colons,
      functional,
      nesting,
      malformed: !!quote || brackets !== 0,
    };
  };
  const markComplex = (selector: string) => {
    let potential = selector;
    for (const at of selectorTokens(selector).colons.reverse()) {
      const state = /^:(?:hover|active|focus-visible)\b/.exec(
        selector.slice(at),
      );
      if (state)
        potential =
          potential.slice(0, at) + potential.slice(at + state[0].length);
    }
    try {
      let matches = 0;
      for (const element of document.querySelectorAll(potential)) {
        if (++matches > options.maxSamples) {
          budgetWarning('query-matches', matches, options.maxSamples);
          break;
        }
        candidate(element)?.unsupported.add(
          'Complex CSS state selector was not captured',
        );
      }
    } catch {
      warnings.add('Complex CSS state selector was not captured');
    }
  };
  // A nested state is admitted only under one static style-rule parent.
  // Keeping that parent in the CSSOM preserves native nesting specificity.
  const prepareRule = (
    rule: CSSStyleRule,
    parent: string | null | undefined,
  ): void => {
    const original = rule.selectorText;
    cssBytes += original.length * 2;
    if (exhausted()) {
      discoveryComplete = false;
      budgetWarning();
      return;
    }
    if (!/:(?:hover|active|focus-visible)\b/.test(original)) return;
    rules++;
    cssBytes += rule.style.cssText.length * 2;
    if (exhausted()) {
      discoveryComplete = false;
      budgetWarning();
      return;
    }
    const tokens = selectorTokens(original);
    if (tokens.functional || tokens.malformed) {
      if (parent !== undefined)
        warnings.add('Complex CSS state selector was not captured');
      markComplex(original);
      return;
    }
    let start = 0;
    const parts = [...tokens.commas, original.length].map((end) => {
      const part = original.slice(start, end).trim();
      start = end + 1;
      const colons = selectorTokens(part).colons;
      const match = /:(hover|active|focus-visible)$/.exec(part);
      return {
        selector: part,
        match,
        own: !!match && colons.length === 1 && colons[0] === match.index,
        colons,
      };
    });
    selectors += parts.length;
    if (exhausted()) {
      discoveryComplete = false;
      budgetWarning();
      return;
    }
    if (
      parent !== undefined &&
      (parent === null ||
        parts.some(
          (part) =>
            !part.own || part.selector.slice(0, part.match!.index) !== '&',
        ))
    ) {
      warnings.add('Complex CSS state selector was not captured');
      markComplex(original);
      return;
    }
    // Rewrite a selector list completely or leave it untouched. Otherwise an
    // unhandled condition in the same rule could change the sampled endpoint.
    if (parts.some((part) => part.colons.length && !part.own)) {
      markComplex(original);
      return;
    }
    let rewritten = false;
    let invalidQuery = false;
    const targets: { query: string; flag: number }[] = [];
    const matchedElements = new Set<Element>();
    const replacement = parts.map(({ selector, match, own }) => {
      if (!own || !match) return selector;
      const base = selector.slice(0, match.index);
      const query = parent ?? `${base}:is(*)`;
      targets.push({
        query,
        flag: match[1] === 'hover' ? 1 : match[1] === 'active' ? 2 : 4,
      });
      try {
        let matches = 0;
        // A universal terminal pseudo preserves the target of `.nav > :hover`
        // as well as `.nav > .button:hover`, without rebuilding its grammar.
        for (const element of document.querySelectorAll(query)) {
          if (++matches > options.maxSamples) {
            budgetWarning('query-matches', matches, options.maxSamples);
            break;
          }
          if (indices.has(element)) matchedElements.add(element);
        }
      } catch {
        invalidQuery = true;
      }
      if (exhausted()) return selector;
      rewritten = true;
      return `${base}[${marker}~="${match[1]}"]`;
    });
    if (invalidQuery) {
      markComplex(original);
      return;
    }
    if (rewritten) {
      for (const element of matchedElements) {
        const entry = candidate(element, true);
        if (!entry) continue;
        for (const property of Array.from(rule.style))
          entry.properties.add(property);
      }
      prepared.push({
        rule,
        selector: original,
        replacement: replacement.join(','),
        targets,
      });
    }
  };
  const scan = (
    list: CSSRuleList,
    depth: number,
    parent?: string | null,
  ): void => {
    if (depth > 12) {
      discoveryComplete = false;
      budgetWarning('nesting-depth', depth, 12);
      return;
    }
    for (const rule of list) {
      scannedRules++;
      if (exhausted()) {
        discoveryComplete = false;
        budgetWarning();
        return;
      }
      if (rule instanceof CSSStyleRule) {
        prepareRule(rule, parent);
        if (rule.cssRules.length) {
          let nestedParent: string | null = null;
          const tokens = selectorTokens(rule.selectorText);
          if (
            parent === undefined &&
            !tokens.functional &&
            !tokens.malformed &&
            !tokens.colons.length &&
            !tokens.nesting
          ) {
            selectors += tokens.commas.length + 1;
            nestedParent = `:is(${rule.selectorText})`;
          }
          if (exhausted()) {
            discoveryComplete = false;
            budgetWarning();
            return;
          }
          scan(rule.cssRules, depth + 1, nestedParent);
        }
      } else {
        try {
          if ('cssRules' in rule)
            scan((rule as CSSGroupingRule).cssRules, depth + 1, parent);
          else if (rule instanceof CSSImportRule && rule.styleSheet)
            scan(rule.styleSheet.cssRules, depth + 1, parent);
        } catch {
          discoveryComplete = false;
          warnings.add(
            'Protected stylesheet CSS interaction rules were not captured',
          );
        }
      }
      if (!discoveryComplete) return;
    }
  };
  const identity = (style: CSSStyleDeclaration) =>
    style.transform === 'none' &&
    [style.translate, style.rotate, style.scale].every(
      (value) => !value || value === 'none',
    );
  const matrix = (
    style: CSSStyleDeclaration,
    width: number,
    height: number,
  ): CapturedCssState['transform'] => {
    const length = (value: string, size: number) =>
      value.endsWith('%')
        ? (parseFloat(value) * size) / 100
        : value.endsWith('px') || value === '0'
          ? parseFloat(value)
          : NaN;
    const translate =
      !style.translate || style.translate === 'none'
        ? ['0', '0']
        : style.translate.split(' ');
    const scale =
      !style.scale || style.scale === 'none'
        ? [1]
        : style.scale.split(' ').map(Number);
    const rotate =
      !style.rotate || style.rotate === 'none'
        ? 0
        : /^-?[\d.]+deg$/.test(style.rotate)
          ? parseFloat(style.rotate)
          : NaN;
    const transform = new DOMMatrix(
      style.transform === 'none' ? undefined : style.transform,
    );
    const m = new DOMMatrix()
      .translate(
        length(translate[0]!, width),
        length(translate[1] ?? '0', height),
      )
      .rotate(rotate)
      .scale(scale[0], scale[1] ?? scale[0])
      .multiply(transform);
    const values: CapturedCssState['transform'] = [
      m.a,
      m.b,
      m.c,
      m.d,
      m.e,
      m.f,
    ];
    return translate.length <= 2 &&
      scale.length <= 2 &&
      m.is2D &&
      values.every(Number.isFinite)
      ? values
      : undefined;
  };
  const sourceSheets = [
    ...Array.from(document.styleSheets),
    ...document.adoptedStyleSheets,
  ];
  const uniqueSheets = [...new Set(sourceSheets)];
  let sheets = sourceSheets;
  let restoreSheets: (() => void) | undefined;
  // Constructed sheets ignore @import and Chromium ignores their baseURL.
  // Rebase URL tokens without changing strings such as content:"url(...)".
  const rebase = (text: string, base: string) => {
    const decode = (value: string) =>
      value.replace(
        /\\(?:([\da-f]{1,6})\s?|\r\n|[\n\r\f]|([^\n\r\f]))/gi,
        (_, hex: string | undefined, char: string | undefined) =>
          hex
            ? String.fromCodePoint(
                Math.min(parseInt(hex, 16) || 0xfffd, 0x10ffff),
              )
            : (char ?? ''),
      );
    const absolute = (value: string) => {
      const decoded = decode(value);
      return !decoded || decoded.startsWith('#')
        ? decoded
        : new URL(decoded, base).href;
    };
    const quoted = (value: string) =>
      JSON.stringify(value).replace(/</g, '\\3c ');
    const stringEnd = (start: number) => {
      const quote = text[start];
      let end = start + 1;
      for (; end < text.length; end++) {
        if (text[end] === '\\') end++;
        else if (text[end] === quote) return end + 1;
      }
      throw new Error('Unterminated CSS string');
    };
    let output = '',
      at = 0;
    const functions: string[] = [];
    while (at < text.length) {
      if (text.startsWith('/*', at)) {
        const end = text.indexOf('*/', at + 2);
        if (end < 0) throw new Error('Unterminated CSS comment');
        output += text.slice(at, end + 2);
        at = end + 2;
      } else if (text[at] === '"' || text[at] === "'") {
        const end = stringEnd(at);
        output += /^(?:-webkit-)?image-set$/.test(functions.at(-1) ?? '')
          ? quoted(absolute(text.slice(at + 1, end - 1)))
          : text.slice(at, end);
        at = end;
      } else if (/[-_a-zA-Z\\]/.test(text[at]!) || text.charCodeAt(at) > 127) {
        const start = at;
        while (
          at < text.length &&
          (/[\w-]/.test(text[at]!) || text.charCodeAt(at) > 127)
        )
          at++;
        // Escaped identifiers can encode url or import; don't silently miss them.
        if (text[at] === '\\') throw new Error('Escaped CSS identifier');
        const name = text.slice(start, at).toLowerCase();
        if (text[start - 1] === '@' && name === 'import')
          throw new Error('CSS @import requires its original network cascade');
        if (text[at] === '(' && name === 'url') {
          at++;
          while (/\s/.test(text[at] ?? '') && at < text.length) at++;
          let value: string;
          if (text[at] === '"' || text[at] === "'") {
            const end = stringEnd(at);
            value = text.slice(at + 1, end - 1);
            at = end;
            while (/\s/.test(text[at] ?? '') && at < text.length) at++;
          } else {
            const valueStart = at;
            while (at < text.length && text[at] !== ')') {
              if (text[at] === '\\') at++;
              else if (/\s/.test(text[at]!)) {
                const tail = text.slice(at).match(/^\s*\)/);
                if (!tail) throw new Error('Unquoted CSS URL whitespace');
              }
              at++;
            }
            value = text.slice(valueStart, at).trim();
            if (value.includes('/*')) throw new Error('CSS URL comment');
          }
          if (text[at] !== ')') throw new Error('Unterminated CSS URL');
          output += `url(${quoted(absolute(value))})`;
          at++;
        } else {
          output += text.slice(start, at);
          if (text[at] === '(') {
            functions.push(name);
            output += '(';
            at++;
          }
        }
      } else {
        const char = text[at++]!;
        if (char === '(') functions.push('');
        if (char === ')') functions.pop();
        output += char;
      }
    }
    return output;
  };
  const readable = (sheet: CSSStyleSheet) => {
    try {
      void sheet.cssRules;
      return true;
    } catch {
      return false;
    }
  };
  let discoveryRules = 0;
  let discoveryLimited = false;
  const protectedSheet = (sheet: CSSStyleSheet, depth = 0): boolean => {
    if (sheet.disabled) return false;
    if (!readable(sheet)) return true;
    if (depth > 12 || exhausted()) {
      discoveryLimited = true;
      return false;
    }
    let imported = false;
    for (const rule of sheet.cssRules) {
      if (++discoveryRules > maxScannedRules) {
        discoveryLimited = true;
        return false;
      }
      if (rule instanceof CSSImportRule) {
        imported = true;
        if (rule.styleSheet && protectedSheet(rule.styleSheet, depth + 1))
          return true;
      } else if (
        !imported &&
        (rule.type === CSSRule.CHARSET_RULE ||
          (!(rule instanceof CSSStyleRule) &&
            !('cssRules' in rule) &&
            /^@layer\s/.test(rule.cssText)))
      ) {
        continue;
      } else break;
    }
    return false;
  };
  const needsReconstruction = uniqueSheets.some((sheet) =>
    protectedSheet(sheet),
  );
  if (discoveryLimited) {
    budgetWarning('import-discovery', discoveryRules, maxScannedRules);
    return { layers: [], warnings: [...warnings].slice(0, 16) };
  }
  if (needsReconstruction) {
    phase = 'reconstruction';
    try {
      if (
        uniqueSheets.some(
          (sheet) =>
            !sheet.disabled &&
            sheet.ownerNode instanceof Element &&
            (sheet.ownerNode.getAttribute('title')?.trim() ||
              (sheet.ownerNode instanceof HTMLLinkElement &&
                sheet.ownerNode.relList.contains('alternate'))),
        )
      )
        throw new Error(
          'Titled or alternate stylesheet activation could not be preserved',
        );
      const bodies = new Map<string, string>();
      let sourceBytes = 0;
      if (
        sourceSheets.length > options.maxRules ||
        (options.styleSheets?.length ?? 0) > options.maxRules
      )
        throw new Error('Stylesheet reconstruction budget');
      for (const source of options.styleSheets ?? []) {
        sourceBytes += source.text.length * 2;
        if (sourceBytes > options.maxCssBytes || exhausted())
          throw new Error('Stylesheet reconstruction budget');
        bodies.set(new URL(source.url, document.baseURI).href, source.text);
      }
      const clones: CSSStyleSheet[] = [];
      const clonesBySource = new Map<CSSStyleSheet, CSSStyleSheet>();
      for (const sheet of sourceSheets) {
        if (sheet.disabled) continue;
        const previous = clonesBySource.get(sheet);
        if (previous) {
          clones.push(previous);
          continue;
        }
        const text = readable(sheet)
          ? Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n')
          : bodies.get(sheet.href!);
        if (text === undefined)
          throw new Error('Missing protected stylesheet response');
        cssBytes += text.length * 2;
        if (exhausted()) throw new Error('Stylesheet reconstruction budget');
        const clone = new CSSStyleSheet({ media: sheet.media.mediaText });
        clone.replaceSync(rebase(text, sheet.href ?? document.baseURI));
        clonesBySource.set(sheet, clone);
        clones.push(clone);
      }
      sheets = clones;
      const adopted = [...document.adoptedStyleSheets];
      const disabled = uniqueSheets.map((sheet) => sheet.disabled);
      restoreSheets = () => {
        try {
          document.adoptedStyleSheets = adopted;
        } finally {
          uniqueSheets.forEach((sheet, index) => {
            sheet.disabled = disabled[index]!;
          });
        }
      };
    } catch (error) {
      warnings.add(
        `Protected stylesheet CSS state reconstruction was skipped: ${error instanceof Error ? error.message : 'unavailable CSSOM'}`,
      );
      // An unreadable state rule could outrank any readable endpoint. A partial
      // cascade would claim a visual state that the source never displays.
      return { layers: [], warnings: [...warnings].slice(0, 16) };
    }
  }
  try {
    phase = 'discovery';
    for (const sheet of new Set(sheets)) {
      if (sheet.disabled) continue;
      if (exhausted()) {
        budgetWarning();
        break;
      }
      try {
        scan(sheet.cssRules, 0);
      } catch {
        discoveryComplete = false;
        warnings.add(
          'Protected stylesheet CSS interaction rules were not captured',
        );
      }
    }
    // Candidate admission can stop early, but every admitted node must be checked
    // against every prepared selector, including rules encountered before it.
    if (!discoveryComplete || exhausted()) {
      if (exhausted()) budgetWarning();
      return { layers: [], warnings: [...warnings].slice(0, 16) };
    }
    phase = 'candidate membership';
    for (const [element, entry] of candidates) {
      for (const preparedRule of prepared) {
        if (exhausted()) {
          budgetWarning();
          return { layers: [], warnings: [...warnings].slice(0, 16) };
        }
        for (const target of preparedRule.targets)
          if (element.matches(target.query)) {
            entry.flags |= target.flag;
            for (const property of Array.from(preparedRule.rule.style))
              entry.properties.add(property);
          }
      }
    }
    if (restoreSheets) {
      phase = 'activation';
      const geometry = [...candidates.keys()].map((element) => {
        const box = element.getBoundingClientRect();
        return [element, [box.x, box.y, box.width, box.height]] as const;
      });
      uniqueSheets.forEach((sheet) => {
        sheet.disabled = true;
      });
      document.adoptedStyleSheets = sheets;
      // Selecting the cloned font faces can be asynchronous even for cached URLs.
      for (const [element] of geometry) element.getBoundingClientRect();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          document.fonts.ready,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('Font reconstruction budget')),
              Math.max(0, options.maxMs - (performance.now() - started)),
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (
        exhausted() ||
        geometry.some(([element, before]) => {
          const box = element.getBoundingClientRect();
          return [box.x, box.y, box.width, box.height].some(
            (value, index) => Math.abs(value - before[index]!) > 0.05,
          );
        })
      ) {
        warnings.add(
          'Protected stylesheet CSS state reconstruction changed source geometry or reached its font budget',
        );
        return { layers: [], warnings: [...warnings] };
      }
    }
    // Read every source selector/native state before changing any selector. One
    // rule's removal can otherwise change the hit target seen by later rules.
    phase = 'sampling';
    for (const entry of prepared) {
      try {
        entry.rule.selectorText = entry.replacement;
        changed.push(entry);
      } catch {
        warnings.add(
          'Protected stylesheet CSS interaction rules were not captured',
        );
        return { layers: [], warnings: [...warnings].slice(0, 16) };
      }
    }
    for (const entry of diagnosticCandidates.values())
      result.push({
        index: entry.index,
        focusable: false,
        states: [],
        unsupported: [...entry.unsupported].slice(0, 8),
      });
    for (const [element, entry] of candidates) {
      if (exhausted()) {
        budgetWarning();
        break;
      }
      if (!(element instanceof HTMLElement || element instanceof SVGElement))
        continue;
      if (entry.nativeState) {
        result.push({
          index: entry.index,
          focusable: false,
          states: [],
          unsupported: [
            'CSS states were captured from an already active source pose',
          ],
        });
        continue;
      }
      if (!entry.flags) {
        if (entry.unsupported.size)
          result.push({
            index: entry.index,
            focusable: false,
            states: [],
            unsupported: [...entry.unsupported].slice(0, 8),
          });
        continue;
      }
      const relevantBits = [1, 2, 3, 4, 5, 6, 7].filter(
        (bits) => (bits & entry.flags) === bits,
      );
      if (samples + relevantBits.length > options.maxSamples) {
        budgetWarning(
          'samples',
          samples + relevantBits.length,
          options.maxSamples,
        );
        break;
      }
      const previousMarker = element.getAttribute(marker);
      const previousStyle = element.getAttribute('style');
      const unsupported = new Set(entry.unsupported);
      const states: CapturedCssState[] = [];
      const endpoints = new Map<number, CapturedCssState>([
        [0, { hover: false, active: false, focusVisible: false }],
      ]);
      try {
        element.removeAttribute(marker);
        element.style.setProperty('transition', 'none', 'important');
        const base = getComputedStyle(element);
        const baseOpacity = Number(base.opacity),
          baseColor = base.backgroundColor,
          baseImage = base.backgroundImage,
          baseText = base.color;
        const baseIdentity = identity(base);
        const baseDisplay = base.display;
        // Computed transforms also exist on boxes that CSS never transforms.
        const transformable =
          element instanceof SVGElement ||
          !['inline', 'table-column', 'table-column-group'].includes(
            baseDisplay,
          ) ||
          [
            'IMG',
            'VIDEO',
            'CANVAS',
            'IFRAME',
            'OBJECT',
            'EMBED',
            'INPUT',
            'TEXTAREA',
            'SELECT',
          ].includes(element.tagName);
        const basePose = [
          base.transform,
          base.translate,
          base.rotate,
          base.scale,
          base.transformOrigin,
        ].join('|');
        const box = element.getBoundingClientRect();
        const before = new Map(
          [...entry.properties].map((property) => [
            property,
            base.getPropertyValue(property),
          ]),
        );
        for (const bits of relevantBits) {
          if (exhausted()) {
            budgetWarning();
            break;
          }
          samples++;
          const hover = !!(bits & 1),
            active = !!(bits & 2),
            focusVisible = !!(bits & 4);
          element.setAttribute(
            marker,
            [
              hover && 'hover',
              active && 'active',
              focusVisible && 'focus-visible',
            ]
              .filter(Boolean)
              .join(' '),
          );
          const state = getComputedStyle(element);
          const captured: CapturedCssState = { hover, active, focusVisible };
          if (Number(state.opacity) !== baseOpacity)
            captured.opacity = Number(state.opacity);
          if (state.backgroundImage !== baseImage)
            unsupported.add(
              'CSS state background image changes were not captured',
            );
          if (state.backgroundColor !== baseColor) {
            if (state.backgroundImage === baseImage)
              captured.backgroundColor = state.backgroundColor;
            else
              unsupported.add(
                'CSS state background image changes were not captured',
              );
          }
          if (
            transformable &&
            state.display === baseDisplay &&
            [
              state.transform,
              state.translate,
              state.rotate,
              state.scale,
              state.transformOrigin,
            ].join('|') !== basePose
          ) {
            const transform = baseIdentity
              ? matrix(state, box.width, box.height)
              : undefined;
            const origin = state.transformOrigin.split(' ').map(parseFloat);
            if (
              transform &&
              origin.slice(0, 2).every(Number.isFinite) &&
              (!origin[2] || origin[2] === 0)
            ) {
              captured.transform = transform;
              captured.transformOrigin = [origin[0]!, origin[1]!];
            } else
              unsupported.add(
                'CSS state pose with an existing or complex transform was not captured',
              );
          }
          if (state.color !== baseText)
            unsupported.add(
              'CSS state descendant text color mapping was not captured',
            );
          for (const property of entry.properties) {
            if (
              /^(?:opacity|background(?:-color)?|transform(?:-origin)?|translate|rotate|scale|color|transition(?:-.+)?)$/.test(
                property,
              )
            )
              continue;
            if (state.getPropertyValue(property) !== before.get(property))
              unsupported.add(
                'Additional CSS state properties were not captured',
              );
          }
          endpoints.set(bits, captured);
        }
        if (endpoints.size === relevantBits.length + 1)
          for (let bits = 1; bits < 8; bits++)
            states.push({
              ...endpoints.get(bits & entry.flags)!,
              hover: !!(bits & 1),
              active: !!(bits & 2),
              focusVisible: !!(bits & 4),
            });
        if (
          (states.length === 7 &&
            states.some((state) => Object.keys(state).length > 3)) ||
          unsupported.size
        )
          result.push({
            index: entry.index,
            focusable: element instanceof HTMLElement && element.tabIndex >= 0,
            states: states.length === 7 ? states : [],
            unsupported: [...unsupported].slice(0, 8),
          });
      } catch {
        result.push({
          index: entry.index,
          focusable: false,
          states: [],
          unsupported: ['CSS state sampling could not be resolved'],
        });
      } finally {
        if (previousMarker === null) element.removeAttribute(marker);
        else element.setAttribute(marker, previousMarker);
        if (previousStyle === null) {
          // Materialize the lazily serialized CSSOM attribute before removing it.
          // Otherwise engines can leave an empty style attribute behind.
          element.getAttribute('style');
          element.removeAttribute('style');
        } else element.setAttribute('style', previousStyle);
      }
    }
  } catch {
    result.length = 0;
    warnings.add(
      'Protected stylesheet CSS state reconstruction exceeded its font budget or could not be activated',
    );
  } finally {
    try {
      for (const { rule, selector } of changed.reverse())
        rule.selectorText = selector;
    } finally {
      restoreSheets?.();
    }
  }
  return { layers: result, warnings: [...warnings].slice(0, 16) };
}
