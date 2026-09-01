import { z } from 'zod';

/**
 * One module's claim that it implements a set of physical algorithm rows.
 *
 * This lives in the shared package rather than inside the private server
 * repository because the coverage validator anchors its trust on the exact
 * declared symbol. While the declaration was server-private, product, workspace
 * and application packages could not emit a recognized registration without
 * importing across a package boundary they are not allowed to cross.
 *
 * The server re-exports this exact symbol, so existing server registrations
 * keep resolving to one declaration.
 */
export type ImplementationCoverageRegistrationV1 = Readonly<{
  algorithmIds: readonly string[];
  implementationSymbol: `${string}#${string}`;
  testIds: readonly string[];
}>;

/**
 * Runtime closure over the same shape.
 *
 * The AST validator checks structure statically; this schema exists so the
 * contract can be attacked by a test rather than only by the linter.
 */
export const ImplementationCoverageRegistrationSchema = z
  .object({
    algorithmIds: z.array(z.string().min(1).max(512)).min(1).max(10_000),
    implementationSymbol: z
      .string()
      .min(3)
      .max(1_024)
      .regex(/^[^#\0\\]+#[^#\0\\]+$/, 'expected "path#exportName"'),
    testIds: z.array(z.string().min(1).max(512)).min(1).max(10_000),
  })
  .strict();
