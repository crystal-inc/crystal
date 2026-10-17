import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import {
  createBehaviorEntry,
  type BehaviorEntry,
} from '../../src/nodes/behavior';
import {
  admitNodeBehavior,
  behaviorCssRule,
  behaviorHtmlIsSafe,
  serializeBehaviorManifest,
  BEHAVIOR_MANIFEST_ELEMENT_ID,
} from '../../src/html-export/emitBehavior';

describe('behavior CSS rules', () => {
  it('scopes CSS to the body and escapes a closing style tag', () => {
    expect(behaviorCssRule('n1', '&:hover{scale:1.08}')).toBe(
      '[data-crystal-id="n1"]>.crystal-body{&:hover{scale:1.08}}',
    );
    const rule = behaviorCssRule('n1', 'content:"</style><script>"');
    expect(rule).not.toBeNull();
    expect(rule).not.toMatch(/<\/style/i);
    expect(rule).not.toContain('<');
  });

  it('escapes the node id inside the selector', () => {
    expect(behaviorCssRule('a"]{x}<', 'color:red')).not.toMatch(/[<]|"\]\{x/);
  });

  it('rejects CSS whose braces escape the scope, ignoring braces in strings and comments', () => {
    expect(behaviorCssRule('n1', '} body{display:none} x{')).toBeNull();
    expect(behaviorCssRule('n1', 'a{')).toBeNull();
    expect(behaviorCssRule('n1', 'content:"}" /* { */')).not.toBeNull();
    expect(behaviorCssRule('n1', "content:'\\'}'")).not.toBeNull();
  });

  it('rejects an unterminated string or comment that would swallow the scope', () => {
    expect(behaviorCssRule('n1', 'content:"x')).toBeNull();
    expect(behaviorCssRule('n1', 'color:red /* x')).toBeNull();
  });

  it.each([
    ['a raw newline ending a string', 'content:"a\n} body{display:none} x{"'],
    ['a raw carriage return ending a string', "content:'a\r} body{x:y} x{'"],
    ['braces inside an unquoted url', 'x:url({)} y{z:w}'],
    ['braces inside an escaped url name', 'x:\\75rl({)} y{z:w}'],
    ['a bad unquoted url', 'x:url(a b)'],
    ['a trailing backslash', 'color:red\\'],
    ['an unclosed parenthesis', 'x:a('],
    ['an unclosed bracket', 'x:a['],
    ['braces after a hash named url', 'x:#url({)'],
  ])('rejects %s', (_, css) => expect(behaviorCssRule('n1', css)).toBeNull());

  it.each([
    'background:url(data:image/png;base64,AA==)',
    'background:url( "a{" )',
    'content:"a\\\nb"',
    '.a\\:b{color:red}',
    'myurl(x){color:red}',
    'background:image-set(url(a.png) 1x)',
    '[data-x="}"]{color:red}',
  ])('accepts %s', (css) => expect(behaviorCssRule('n1', css)).not.toBeNull());
});

describe('behavior HTML safety', () => {
  it.each([
    '<script>x</script>',
    '<style></style>',
    '<!-- x',
    '</div>',
    '<div>',
    '<template></template>',
    '</main>',
    '<iframe></iframe>',
    '<body>',
    '<span title="x',
    'a < b',
    '<b><i></b></i>',
    '<div/>',
    '<b/>',
    '<svg><foreignObject><div/></foreignObject></svg>',
    '<noembed><p title="</noembed><div>"></p></noembed>',
    '<noframes></noframes>',
    '<svg><div/></svg>',
    '<svg><b/></svg>',
    '<math><span/></math>',
    '<svg><font size="3"/></svg>',
    '<svg><p></p><div/></svg>',
    '<svg><table/></svg>',
  ])('rejects unsafe or unbalanced behavior HTML %s', (html) =>
    expect(behaviorHtmlIsSafe(html)).toBe(false),
  );

  it.each([
    '<button class="x">Go</button>',
    '<img src="data:image/png;base64,AA=="><br>',
    '<svg><path d="M0 0"/></svg>',
    '<svg><path/></svg>',
    '<math><mi/></math>',
    '<p>a &lt; b</p>',
    '<span title="a > b">x</span>',
    '',
  ])('accepts balanced markup %s', (html) =>
    expect(behaviorHtmlIsSafe(html)).toBe(true),
  );
});

describe('admitNodeBehavior', () => {
  it('admits at most 32 entries per node and drops oversize or invalid entries with a warning', () => {
    const valid = Array.from({ length: 33 }, () =>
      createBehaviorEntry({ kind: 'hover', css: '&:hover{opacity:.5}' }),
    );
    const invalid = {
      ...createBehaviorEntry({ kind: 'hover' }),
      kind: 'explode',
    } as unknown as BehaviorEntry;
    const oversize = createBehaviorEntry({
      kind: 'hover',
      css: 'é'.repeat(8192) + 'x', // 16_385 UTF-8 bytes
    });
    const node = createNode('rect', {
      behavior: { entries: [invalid, oversize, ...valid] },
    });
    const codes: string[] = [];
    const admitted = admitNodeBehavior(node, (code) => codes.push(code));
    expect(admitted).toHaveLength(32);
    expect(admitted.map((entry) => entry.id)).toEqual(
      valid.slice(0, 32).map((entry) => entry.id),
    );
    expect(codes).toEqual([
      'behavior-invalid',
      'behavior-limit-exceeded',
      'behavior-limit-exceeded',
    ]);
  });

  it('keeps disabled entries with their flag and returns nothing without the component', () => {
    const entry = createBehaviorEntry({ kind: 'press', enabled: false });
    const warn = () => {
      throw new Error('unexpected warning');
    };
    expect(
      admitNodeBehavior(
        createNode('rect', { behavior: { entries: [entry] } }),
        warn,
      ),
    ).toEqual([entry]);
    expect(admitNodeBehavior(createNode('rect'), warn)).toEqual([]);
  });
});

describe('behavior manifest', () => {
  it('serializes script-safe JSON', () => {
    const text = serializeBehaviorManifest({
      host: 'standalone',
      roots: ['r'],
      pageNodes: ['r'],
      entries: [
        {
          entryId: 'e',
          nodeId: 'r',
          js: 'x="</script>\u2028\u2029"',
          enabled: true,
        },
      ],
    });
    expect(text).not.toMatch(/[<\u2028\u2029]/);
    expect(JSON.parse(text).entries[0].js).toBe('x="</script>\u2028\u2029"');
    expect(BEHAVIOR_MANIFEST_ELEMENT_ID).toBe('crystal-behavior');
  });
});
