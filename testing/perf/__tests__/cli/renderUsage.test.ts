import { describe, expect, it } from 'vitest';
import { renderUsage } from '../../src/cli/renderUsage';

describe('renderUsage', () => {
  it('renders a declared option with its value hint and description', () => {
    const usage = renderUsage({
      command: 'pnpm widget',
      description: 'Does a thing.',
      options: {
        color: {
          type: 'string',
          valueHint: '<hex>',
          description: 'The widget color.',
        },
      },
    });
    expect(usage).toContain('--color <hex>');
    expect(usage).toContain('The widget color.');
  });

  it('marks a repeatable option as repeatable, and a non-repeatable one not', () => {
    const usage = renderUsage({
      command: 'pnpm widget',
      description: 'Does a thing.',
      options: {
        tag: {
          type: 'string',
          multiple: true,
          valueHint: '<id>',
          description: 'A tag.',
        },
        name: { type: 'string', valueHint: '<name>', description: 'A name.' },
      },
    });
    expect(usage).toMatch(/--tag <id>[\s\S]*Repeatable\./);
    expect(usage).not.toMatch(/A name\.[\s\S]*Repeatable\./);
  });

  it('renders a short flag alongside the long one', () => {
    const usage = renderUsage({
      command: 'pnpm widget',
      description: 'Does a thing.',
      options: {
        help: { type: 'boolean', short: 'h', description: 'Show this help.' },
      },
    });
    expect(usage).toContain('-h, --help');
  });

  it('appends an examples section only when examples are given', () => {
    const withExamples = renderUsage({
      command: 'pnpm widget',
      description: 'Does a thing.',
      options: { help: { type: 'boolean', description: 'Show this help.' } },
      examples: ['pnpm widget --help'],
    });
    expect(withExamples).toContain('Examples:\n  pnpm widget --help');

    const withoutExamples = renderUsage({
      command: 'pnpm widget',
      description: 'Does a thing.',
      options: { help: { type: 'boolean', description: 'Show this help.' } },
    });
    expect(withoutExamples).not.toContain('Examples:');
  });
});
