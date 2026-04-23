/** Exhaustiveness helper — call in a `default:` branch with a `never` operand
 *  so TS fails the build if a new case is added without a handler. */
export function assertNever(x: never): never {
  throw new Error(`unhandled case: ${x as unknown as string}`);
}
