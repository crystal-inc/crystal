/**
 * The press gate is inherited, not remembered.
 *
 * Every other suite here asks what the session DOES. This one asks a question
 * about the shape of the code, and it is here because the defect it guards
 * against is a shape rather than a behaviour: the rule was written at some of
 * the sites that carry content and not at the others, and each ungated site
 * passed every behavioural test that existed because no test had been written
 * for the route it opened. Two rounds of that — the press landing on two of
 * five routes, then on three of five — is what makes the funnel worth pinning.
 *
 * So the claim under test is: **`syncPairing` is the one place content crosses,
 * and the press is asked there.** A sixth caller then inherits the gate by
 * existing, rather than by its author knowing there was a gate to remember.
 *
 * A source-reading test is the right instrument for exactly that reason and no
 * other. "This function is the only route" is a statement about the call graph,
 * and no test over inputs and outputs can hold it: a second carry path agrees
 * with the first on every input anybody thought to try, and diverges only on the
 * one nobody did. `figma-client/artifact.test.ts` and `figma-client/panel.test.ts`
 * read source in this package for the same kind of claim.
 *
 * ## What to do when this fails
 *
 * - **A new `syncPairing` caller.** Usually fine — it inherits the gate. Add it
 *   to {@link CARRY_CALLERS} with a sentence saying what it is, and check the
 *   one thing the gate cannot do for you: whether your caller records anything
 *   from a client BEFORE it calls, the way the two inbound handlers do. What
 *   the carry gate stops is content crossing; it cannot un-record a mirror,
 *   a mapping or a discharged write that was written on the way in.
 * - **A caller removed.** Delete its row.
 * - **`awaitingPress` gone from `syncPairing`.** Do not update the expectation.
 *   That is the funnel losing the gate, which is the whole defect this file
 *   exists for.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
  fileURLToPath(new URL('../../src/session/canvasSyncSession.ts', import.meta.url)),
  'utf8',
);
const LINES = SOURCE.split('\n');

/**
 * Everything that reaches the carry, and what each one is.
 *
 * A map rather than a bare list because the VALUE is the point: a row nobody
 * can write a sentence for is a row nobody understands, and the sentence is
 * what a reader of a failure gets instead of five line numbers.
 */
const CARRY_CALLERS = new Map<string, string>([
  ['syncSoon', 'a change made in this document, and the live gesture ticker'],
  ['pairingPass', 'a first pairing and a resume, both of which bind before they call'],
  ['handleState', 'the client reporting its whole file'],
  ['handleWritten', 'the client reporting a write it carried out, which carries its file too'],
  ['resume', 'a person here pressing Resume on a paused pairing'],
]);

/**
 * Which function a line sits inside, by walking back to the nearest thing that
 * opens one.
 *
 * Two shapes, because the session is a closure returning an object: `const name
 * = ...` at two spaces for everything inside the closure, and `name(args) {` at
 * four for the methods of the object it returns. The method form insists on
 * ending in `{` so that an ordinary statement call — `forgetRefusals(pairing);`
 * — cannot be mistaken for a declaration, and the keyword list keeps `if (…) {`
 * out for the same reason.
 */
const OWNER_DECLARATION = /^ {2}const (\w+) = /;
const OWNER_METHOD = /^ {4}(?:async )?([A-Za-z_$][\w$]*)\([^()]*\)\s*\{\s*$/;
const NOT_A_DECLARATION = new Set(['if', 'for', 'while', 'switch', 'catch', 'do', 'function', 'return']);

function ownerOf(lineIndex: number): string {
  for (let index = lineIndex; index >= 0; index -= 1) {
    const line = LINES[index] ?? '';
    const declared = OWNER_DECLARATION.exec(line);
    if (declared?.[1] !== undefined) return declared[1];
    const method = OWNER_METHOD.exec(line);
    if (method?.[1] !== undefined && !NOT_A_DECLARATION.has(method[1])) return method[1];
  }
  return '<file scope>';
}

/**
 * One two-space-indented function's body, from its declaration to the `};` that
 * closes it.
 *
 * Brace counting would be the general answer and is the wrong one here: it has
 * to understand strings, template literals and comments to be right, and this
 * file has all three. The indentation is not a guess — every function in the
 * session closure is declared at exactly two spaces and closed by a `};` at
 * exactly two, and anything nested is indented further.
 */
function bodyOf(name: string): string {
  const start = LINES.findIndex((line) => line.startsWith(`  const ${name} = `));
  expect(start, `${name} is declared in the session closure`).toBeGreaterThanOrEqual(0);
  const end = LINES.findIndex((line, index) => index > start && line === '  };');
  expect(end, `${name} is closed by a two-space \`};\``).toBeGreaterThan(start);
  return LINES.slice(start, end + 1).join('\n');
}

/** Every call to `syncPairing`, as `owner → line number`. */
function carryCallers(): Map<string, number[]> {
  const found = new Map<string, number[]>();
  LINES.forEach((line, index) => {
    // The declaration reads `const syncPairing = async (`, so it does not match
    // — there is no `(` against the name. Nothing else has to be excluded.
    if (!/\bsyncPairing\(/.test(line)) return;
    const owner = ownerOf(index);
    const at = found.get(owner) ?? [];
    at.push(index + 1);
    found.set(owner, at);
  });
  return found;
}

describe('the carry has one funnel and the press is asked at it', () => {
  it('names every route into `syncPairing`, so a sixth cannot arrive unnoticed', () => {
    const found = carryCallers();
    const describeFound = [...found.entries()]
      .map(([owner, at]) => `${owner} (line${at.length === 1 ? '' : 's'} ${at.join(', ')})`)
      .sort();

    expect(
      [...found.keys()].sort(),
      `The set of things that reach the carry has changed. Found: ${describeFound.join('; ')}. `
      + 'A new caller is usually fine — it inherits the press gate from `syncPairing` itself — '
      + 'but add it to CARRY_CALLERS with a sentence saying what it is, and check whether it '
      + 'records anything from a client BEFORE it calls, which the carry gate cannot undo.',
    ).toEqual([...CARRY_CALLERS.keys()].sort());
  });

  it('asks the press inside `syncPairing`, which is what makes it inherited', () => {
    // Read against the parameter it is asked WITH, not just the name. The
    // connection is what a person did or did not confirm; asking about anything
    // else would compile, pass a name check, and gate on the wrong fact.
    expect(bodyOf('syncPairing')).toContain('awaitingPress(pairing, pairing.connectionId)');
  });

  it('refuses at both inbound handlers too, because a mirror written on the way in outlives the refusal', () => {
    // Not the same rule twice. These two record the client's word — its file,
    // the correspondences it claims, the writes it discharges — before anything
    // crosses, and every one of those survives a carry that was refused
    // downstream. So the frame is turned away at the top, with a sentence.
    for (const handler of ['handleState', 'handleWritten']) {
      const body = bodyOf(handler);
      expect(body, `${handler} asks the press`).toContain('awaitingPress(pairing, connectionId)');
      expect(body, `${handler} answers the client rather than dropping it`).toContain('refuseUntilPressed');
    }
  });

  it('hands `handleWritten` the connection id, which is what made its gate unreachable', () => {
    // The precise shape of the defect: the gate in `handleWritten` was not
    // merely unwritten. `handleState(connectionId, sessionToken, message)` took
    // the connection and `handleWritten(sessionToken, message)` did not, so
    // there was no connection to ask about and no way to write the gate without
    // changing the signature first.
    expect(SOURCE).toContain('return handleWritten(connectionId, sessionToken, message);');
  });
});
