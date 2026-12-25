import { describe, expect, it } from 'vitest';
import { CRYSTAL_MCP_SERVER_NAME_PATTERN } from '../src/utils/crystalMcpServerName';

describe('CRYSTAL_MCP_SERVER_NAME_PATTERN', () => {
  it.each(['crystal', 'crystal-dev-3011'])('matches %s', (name) => {
    expect(CRYSTAL_MCP_SERVER_NAME_PATTERN.test(name)).toBe(true);
  });

  it.each(['crystalline', 'my-crystal', 'crystal-', 'Crystal'])(
    'does not match %s',
    (name) => {
      expect(CRYSTAL_MCP_SERVER_NAME_PATTERN.test(name)).toBe(false);
    },
  );
});
