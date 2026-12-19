import { describe, expect, it } from 'vitest';
import { AcpRegistryIdSchema } from '../../src/local-ai/agents/identity';

describe('AcpRegistryIdSchema', () => {
  it.each(['a', 'cline', 'open-code', 'agent2', 'a'.repeat(64)])(
    'accepts %s',
    (id) => {
      expect(AcpRegistryIdSchema.safeParse(id).success).toBe(true);
    },
  );

  it.each(['', '1agent', '-agent', 'Agent', 'a_b', 'a:b', 'a'.repeat(65)])(
    'rejects %s',
    (id) => {
      expect(AcpRegistryIdSchema.safeParse(id).success).toBe(false);
    },
  );
});
