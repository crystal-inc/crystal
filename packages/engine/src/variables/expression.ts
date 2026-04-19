/**
 * Recursive descent parser for arithmetic expressions with variable references.
 *
 * Grammar:
 *   expr   → term (('+' | '-') term)*
 *   term   → factor (('*' | '/') factor)*
 *   factor → NUMBER | '{' PATH '}' | '(' expr ')' | FUNC '(' expr ')'
 *   FUNC   → 'round' | 'ceil' | 'floor'
 */

const FUNCS: Record<string, (v: number) => number> = {
  round: Math.round,
  ceil: Math.ceil,
  floor: Math.floor,
};

type OpChar = '+' | '-' | '*' | '/';

const OP_CHARS = new Set<string>(['+', '-', '*', '/']);

function isOpChar(ch: string): ch is OpChar {
  return OP_CHARS.has(ch);
}

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'ref'; path: string }
  | { kind: 'func'; name: string }
  | { kind: 'op'; char: OpChar }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'eof' };

function tokenize(input: string): Token[] | undefined {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input.charAt(i);

    // Skip whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    // Number (integer or decimal)
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let start = i;
      while (i < input.length && ((input.charAt(i) >= '0' && input.charAt(i) <= '9') || input.charAt(i) === '.')) {
        i++;
      }
      const raw = input.slice(start, i);
      const value = parseFloat(raw);
      if (isNaN(value)) return undefined;
      tokens.push({ kind: 'number', value });
      continue;
    }

    // Variable reference {path}
    if (ch === '{') {
      i++; // skip '{'
      let start = i;
      while (i < input.length && input[i] !== '}') {
        i++;
      }
      if (i >= input.length) return undefined; // unclosed brace
      const path = input.slice(start, i).trim();
      if (path.length === 0) return undefined;
      i++; // skip '}'
      tokens.push({ kind: 'ref', path });
      continue;
    }

    // Operators and parens
    if (isOpChar(ch)) {
      tokens.push({ kind: 'op', char: ch });
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i++;
      continue;
    }

    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i++;
      continue;
    }

    // Identifier — must be a known function name
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let start = i;
      while (i < input.length && ((input.charAt(i) >= 'a' && input.charAt(i) <= 'z') || (input.charAt(i) >= 'A' && input.charAt(i) <= 'Z') || input.charAt(i) === '_')) {
        i++;
      }
      const name = input.slice(start, i);
      if (!(name in FUNCS)) return undefined; // unknown identifier
      tokens.push({ kind: 'func', name });
      continue;
    }

    // Unknown character
    return undefined;
  }

  tokens.push({ kind: 'eof' });
  return tokens;
}

class Parser {
  private pos = 0;
  private tokens: Token[];
  private resolve: (path: string) => number | undefined;
  constructor(tokens: Token[], resolve: (path: string) => number | undefined) {
    this.tokens = tokens;
    this.resolve = resolve;
  }

  peek(): Token {
    return this.tokens[this.pos] ?? { kind: 'eof' };
  }

  private consume(): Token {
    return this.tokens[this.pos++] ?? { kind: 'eof' };
  }

  /** expr → term (('+' | '-') term)* */
  parseExpr(): number | undefined {
    let left = this.parseTerm();
    if (left === undefined) return undefined;

    while (true) {
      const tok = this.peek();
      if (tok.kind !== 'op' || (tok.char !== '+' && tok.char !== '-')) break;
      this.consume();
      const right = this.parseTerm();
      if (right === undefined) return undefined;
      left = tok.char === '+' ? left + right : left - right;
    }

    return left;
  }

  /** term → factor (('*' | '/') factor)* */
  private parseTerm(): number | undefined {
    let left = this.parseFactor();
    if (left === undefined) return undefined;

    while (true) {
      const tok = this.peek();
      if (tok.kind !== 'op' || (tok.char !== '*' && tok.char !== '/')) break;
      this.consume();
      const right = this.parseFactor();
      if (right === undefined) return undefined;
      if (tok.char === '/') {
        if (right === 0) return undefined; // division by zero
        left = left / right;
      } else {
        left = left * right;
      }
    }

    return left;
  }

  /** factor → NUMBER | '{' PATH '}' | '(' expr ')' | FUNC '(' expr ')' | unary minus */
  private parseFactor(): number | undefined {
    const tok = this.peek();

    // Unary minus
    if (tok.kind === 'op' && tok.char === '-') {
      this.consume();
      const val = this.parseFactor();
      if (val === undefined) return undefined;
      return -val;
    }

    // Number literal
    if (tok.kind === 'number') {
      this.consume();
      return tok.value;
    }

    // Variable reference
    if (tok.kind === 'ref') {
      this.consume();
      return this.resolve(tok.path);
    }

    // Parenthesised expression
    if (tok.kind === 'lparen') {
      this.consume(); // '('
      const val = this.parseExpr();
      if (val === undefined) return undefined;
      const closing = this.consume();
      if (closing.kind !== 'rparen') return undefined;
      return val;
    }

    // Function call
    if (tok.kind === 'func') {
      this.consume(); // function name
      const fn = FUNCS[tok.name];
      if (!fn) return undefined;
      const lparen = this.consume();
      if (lparen.kind !== 'lparen') return undefined;
      const arg = this.parseExpr();
      if (arg === undefined) return undefined;
      const rparen = this.consume();
      if (rparen.kind !== 'rparen') return undefined;
      return fn(arg);
    }

    return undefined;
  }
}

export function evaluateExpression(
  expr: string,
  resolve: (path: string) => number | undefined,
): number | undefined {
  const trimmed = expr.trim();
  if (trimmed.length === 0) return undefined;

  const tokens = tokenize(trimmed);
  if (tokens === undefined) return undefined;

  const parser = new Parser(tokens, resolve);
  const result = parser.parseExpr();
  if (result === undefined) return undefined;

  // Ensure all input was consumed (no trailing garbage)
  const remaining = parser.peek();
  if (remaining.kind !== 'eof') return undefined;

  // Guard against Infinity, -Infinity, and NaN from overflow or edge cases
  if (!Number.isFinite(result)) return undefined;

  return result;
}
