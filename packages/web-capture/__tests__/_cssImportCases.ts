export const CSS_IMPORT_CASES = [
  {
    name: 'no separating whitespace',
    css: '@import"./no-space.css";',
    hrefs: ['./no-space.css'],
  },
  {
    name: 'comment separator',
    css: '@import/**/url("./comment.css");',
    hrefs: ['./comment.css'],
  },
  {
    name: 'bare URL and escaped close parenthesis',
    css: String.raw`@import url(./a\)b.css);`,
    hrefs: ['./a)b.css'],
  },
  {
    name: 'hexadecimal string escape',
    css: String.raw`@import "./e\73 caped.css";`,
    hrefs: ['./escaped.css'],
  },
  {
    name: 'escaped at-keyword',
    css: String.raw`@\69mport "./keyword.css";`,
    hrefs: ['./keyword.css'],
  },
  {
    name: 'escaped quoted URL function',
    css: String.raw`@import u\72l("./function.css");`,
    hrefs: ['./function.css'],
  },
  {
    name: 'escaped bare URL function',
    css: String.raw`@import u\72l(./function.css);`,
    hrefs: ['./function.css'],
  },
  {
    name: 'case-insensitive keyword and function',
    css: '@IMPORT URL("./upper.css");',
    hrefs: ['./upper.css'],
  },
  {
    name: 'layer statements before imports',
    css: '@layer reset,brand;@import"./layer.css";@layer extras;@import"./other.css";',
    hrefs: ['./layer.css'],
  },
  {
    name: 'conditional suffix',
    css: '@import"./conditional.css" layer(brand) supports(display:grid) screen and (width > 1px);',
    hrefs: ['./conditional.css'],
  },
  {
    name: 'EOF-terminated import',
    css: '@import"./eof.css"',
    hrefs: ['./eof.css'],
  },
  {
    name: 'escaped quote in string',
    css: String.raw`@import './a\'b.css';`,
    hrefs: ["./a'b.css"],
  },
  {
    name: 'line continuation in string',
    css: '@import "./line\\\nbreak.css";',
    hrefs: ['./linebreak.css'],
  },
  {
    name: 'comments and rule string decoys',
    css: String.raw`/* @import "ghost.css"; */.x{content:'@import "inside.css";'}@import"late.css";`,
    hrefs: [],
  },
  {
    name: 'nested import',
    css: '@media screen{@import"nested.css";}',
    hrefs: [],
  },
  {
    name: 'import after ordinary rule',
    css: 'body{color:red}@import"late.css";',
    hrefs: [],
  },
  {
    name: 'import after layer block',
    css: '@layer theme{body{color:red}}@import"late.css";',
    hrefs: [],
  },
  {
    name: 'import after namespace',
    css: '@namespace svg url(http://www.w3.org/2000/svg);@import"late.css";',
    hrefs: [],
  },
  { name: 'import block', css: '@import"block.css"{}', hrefs: [] },
  {
    name: 'invalid bare URL whitespace',
    css: '@import url(bad url.css);',
    hrefs: [],
  },
  { name: 'non-URL function', css: '@import var(--fake);', hrefs: [] },
  { name: 'similar at-keyword', css: '@importurl("fake.css");', hrefs: [] },
  {
    name: 'import after stray semicolon',
    css: ';@import"after-stray-semicolon.css";',
    hrefs: [],
  },
  {
    name: 'import after repeated charset',
    css: '@charset "UTF-8";@charset "UTF-8";@import"x.css";',
    hrefs: ['x.css'],
  },
  {
    name: 'malformed import followed by valid import',
    css: '@import "bad.css");@import"good.css";',
    hrefs: ['bad.css', 'good.css'],
  },
] as const;
