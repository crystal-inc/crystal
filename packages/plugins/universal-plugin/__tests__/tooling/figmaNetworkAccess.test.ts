import { describe, expect, it } from 'vitest';
import { isLocalOrDevelopmentPattern, requiresNetworkReasoning } from '../../src/tooling/figmaNetworkAccess';

describe('isLocalOrDevelopmentPattern', () => {
  it.each([
    'localhost',
    'localhost:3000',
    'http://localhost:3000',
    'https://localhost',
    'ws://localhost:8080/bridge',
    'wss://LOCALHOST',
    'api.localhost',
    '127.0.0.1',
    'http://127.0.0.1:5173',
    'https://127.42.0.9/health',
    '[::1]',
    'ws://[::1]:8080',
    'crystal.local',
    'http://crystal.local:1234',
  ])('reads %s as a local or development server', (pattern) => {
    expect(isLocalOrDevelopmentPattern(pattern)).toBe(true);
  });

  it.each([
    'none',
    '*',
    'example.com',
    'https://api.example.com',
    '*.example.com',
    'https://api.example.com/rest/get',
    'wss://sync.example.com:443',
    'localhost.example.com',
    'notlocalhost',
    'local.example.com',
  ])('reads %s as a public server', (pattern) => {
    expect(isLocalOrDevelopmentPattern(pattern)).toBe(false);
  });
});

describe('requiresNetworkReasoning', () => {
  it('does not require reasoning for the no-network default', () => {
    expect(requiresNetworkReasoning(['none'])).toBe(false);
  });

  it('does not require reasoning for exact public origins', () => {
    expect(requiresNetworkReasoning(['https://api.example.com', '*.example.com'])).toBe(false);
  });

  it('requires reasoning for the all-domains wildcard', () => {
    expect(requiresNetworkReasoning(['*'])).toBe(true);
  });

  it('requires reasoning when any entry names a local or development server', () => {
    expect(requiresNetworkReasoning(['https://api.example.com', 'http://localhost:3000'])).toBe(true);
  });
});
