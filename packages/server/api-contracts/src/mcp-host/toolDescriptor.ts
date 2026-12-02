import { z } from 'zod/v4';
import type { CanonicalJsonValue } from '@repo/shared';

/** One entry of an MCP tool catalog as the host publishes it to the relay. */
export type McpToolDescriptor = {
  readonly name: string;
  readonly description: string;
  readonly inputJsonSchema: Readonly<Record<string, CanonicalJsonValue>>;
  readonly readOnly: boolean;
};

/** The catalog entry for a tool whose input is validated by `schema`. */
export function mcpToolDescriptor(
  name: string,
  description: string,
  schema: z.ZodType,
  readOnly: boolean,
): McpToolDescriptor {
  const { $schema: _dialect, ...inputJsonSchema } = z.toJSONSchema(schema, {
    target: 'draft-7',
  });
  return {
    name,
    description,
    inputJsonSchema: inputJsonSchema as Readonly<
      Record<string, CanonicalJsonValue>
    >,
    readOnly,
  };
}
