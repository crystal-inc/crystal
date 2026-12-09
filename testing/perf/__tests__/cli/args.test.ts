import { describe, expect, it } from 'vitest';
import { CliArgsError, parseArgs } from '../../src/cli/args';

describe('parseArgs', () => {
  it('defaults to no explicit scripts/scenes, stdout output, no repeat, no compare', () => {
    expect(parseArgs([])).toEqual({
      scripts: [],
      scenes: [],
      jsonPath: null,
      repeat: undefined,
      compareRef: null,
      help: false,
    });
  });

  it('accumulates repeated --script and --scene flags, in order', () => {
    const args = parseArgs([
      '--script',
      'marquee',
      '--scene',
      'mixed-1506',
      '--script',
      'hover',
      '--scene',
      'mixed-4506',
    ]);
    expect(args.scripts).toEqual(['marquee', 'hover']);
    expect(args.scenes).toEqual(['mixed-1506', 'mixed-4506']);
  });

  it('parses --json', () => {
    expect(parseArgs(['--json', 'out.json']).jsonPath).toBe('out.json');
  });

  it('parses a positive integer --repeat', () => {
    expect(parseArgs(['--repeat', '5']).repeat).toBe(5);
  });

  it('rejects a non-positive-integer --repeat', () => {
    expect(() => parseArgs(['--repeat', '0'])).toThrow(CliArgsError);
    expect(() => parseArgs(['--repeat', '-1'])).toThrow(CliArgsError);
    expect(() => parseArgs(['--repeat', '1.5'])).toThrow(CliArgsError);
    expect(() => parseArgs(['--repeat', 'abc'])).toThrow(/positive integer/);
  });

  it('parses --compare', () => {
    expect(parseArgs(['--compare', 'main']).compareRef).toBe('main');
  });

  it('parses -h and --help', () => {
    expect(parseArgs(['-h']).help).toBe(true);
    expect(parseArgs(['--help']).help).toBe(true);
  });

  it('rejects an unknown flag', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(CliArgsError);
    expect(() => parseArgs(['--bogus'])).toThrow(/--bogus/);
  });

  it('rejects a flag missing its value', () => {
    expect(() => parseArgs(['--script'])).toThrow(CliArgsError);
    expect(() => parseArgs(['--script'])).toThrow(/--script/);
    expect(() => parseArgs(['--repeat'])).toThrow(CliArgsError);
    expect(() => parseArgs(['--repeat'])).toThrow(/--repeat/);
  });
});
