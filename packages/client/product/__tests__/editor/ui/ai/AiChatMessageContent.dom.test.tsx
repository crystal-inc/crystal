import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Markdown from 'react-markdown';
import { AiChatMessageContent } from '@/features/editor/ui/ai/AiChatMessageContent';

afterEach(cleanup);

describe('assistant message content', () => {
  it('shows the first snapshot immediately, reveals appended words together, and settles on completion', () => {
    const view = render(
      <AiChatMessageContent content='Hello there' streaming />,
    );
    const paragraph = view.container.querySelector('p');
    expect(paragraph?.textContent).toBe('Hello there');
    expect(paragraph?.querySelectorAll('[data-sd-animate]').length).toBe(2);

    const firstWord = paragraph?.querySelector('[data-sd-animate]');
    view.rerender(
      <AiChatMessageContent content='Hello there friend' streaming />,
    );
    expect(view.container.querySelector('p')?.textContent).toBe(
      'Hello there friend',
    );
    expect(view.container.querySelector('p')).toBe(paragraph);
    expect(paragraph?.querySelector('[data-sd-animate]')).toBe(firstWord);
    expect(firstWord?.getAttribute('style')).toContain('--sd-duration: 0ms');
    const lastWord = paragraph?.querySelectorAll('[data-sd-animate]').item(2);
    expect(lastWord?.getAttribute('style')).toContain('--sd-duration: 280ms');
    expect(lastWord?.getAttribute('style')).not.toContain('--sd-delay:');

    view.rerender(
      <AiChatMessageContent content='Hello there friend' streaming={false} />,
    );
    expect(view.container.querySelector('[data-sd-animate]')).toBeNull();
    expect(screen.getByText('Hello there friend')).toBeTruthy();
  });

  it('does not replay earlier paragraphs when an active history snapshot receives more text', () => {
    const view = render(
      <AiChatMessageContent
        content={'Earlier paragraph.\n\nCurrent'}
        streaming
      />,
    );
    const earlierWord = view.container.querySelector('[data-sd-animate]');
    view.rerender(
      <AiChatMessageContent
        content={'Earlier paragraph.\n\nCurrent addition'}
        streaming
      />,
    );
    expect(view.container.querySelector('[data-sd-animate]')).toBe(earlierWord);
    expect(earlierWord?.getAttribute('style')).toContain('--sd-duration: 0ms');
  });

  it('renders settled history immediately and does not animate unrelated updates', () => {
    const view = render(<AiChatMessageContent content='A finished answer' />);
    const paragraph = screen.getByText('A finished answer');
    expect(view.container.querySelector('[data-sd-animate]')).toBeNull();
    view.rerender(<AiChatMessageContent content='A finished answer' />);
    expect(screen.getByText('A finished answer')).toBe(paragraph);
    expect(view.container.querySelector('[data-sd-animate]')).toBeNull();
  });

  it('keeps native CommonMark structure without adding controls or richer formats', () => {
    const view = render(
      <AiChatMessageContent
        content={[
          '# Heading',
          '',
          'A **strong** and *gentle* answer with `inline code`.',
          '',
          '- First',
          '- Second',
          '',
          '3. Third',
          '4. Fourth',
          '',
          '> A quote',
          '',
          '---',
          '',
          '```js title="example"',
          'const value = 1;',
          '```',
          '',
          '~~Keep tildes~~ and https://example.com and $x^2$.',
          '',
          '- [x] Keep the checkbox as text',
          '',
          '| Name | Value |',
          '| --- | --- |',
          '| A | B |',
        ].join('\n')}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Heading' }).tagName).toBe('H1');
    expect(screen.getByText('strong').tagName).toBe('STRONG');
    expect(screen.getByText('gentle').tagName).toBe('EM');
    expect(screen.getByText('inline code').tagName).toBe('CODE');
    expect(screen.getAllByRole('list')).toHaveLength(3);
    expect(view.container.querySelector('ol')?.getAttribute('start')).toBe('3');
    expect(
      view.container.querySelector('blockquote')?.textContent?.trim(),
    ).toBe('A quote');
    expect(view.container.querySelector('hr')).toBeTruthy();
    const code = screen.getByText('const value = 1;');
    expect(code.tagName).toBe('CODE');
    expect(code.parentElement?.tagName).toBe('PRE');
    expect(code.className).toBe('language-js');
    expect(view.container.querySelector('del, table, input, svg')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getByText('~~Keep tildes~~ and https://example.com and $x^2$.'),
    ).toBeTruthy();
    expect(screen.getByText('[x] Keep the checkbox as text')).toBeTruthy();
    expect(view.container.querySelector('[data-sd-animate]')).toBeNull();
  });

  it.each([
    {
      content: 'Paragraph\n| A | B |\n| - | - |\n| C | D |\nAfter',
      tags: ['P'],
    },
    { content: '<http://a.example>\n---', tags: ['H2'] },
    { content: '    indent\n\n2. second', tags: ['PRE', 'P'] },
  ])(
    'matches the existing CommonMark document for $content',
    ({ content, tags }) => {
      const reference = render(<Markdown skipHtml>{content}</Markdown>);
      expect(
        Array.from(reference.container.children, (child) => child.tagName),
      ).toEqual(tags);
      const view = render(<AiChatMessageContent content={content} />);
      const actual = document.createElement('div');
      actual.innerHTML = view.container.firstElementChild!.innerHTML;
      // External-link attributes are the existing product adapter, tested above.
      actual.querySelectorAll('a').forEach((link) => {
        link.removeAttribute('target');
        link.removeAttribute('rel');
      });
      expect(actual.innerHTML).toBe(reference.container.innerHTML);
    },
  );

  it('preserves CommonMark reference links, setext headings and escaped markup', () => {
    const view = render(
      <AiChatMessageContent
        content={[
          'Setext heading',
          '---',
          '',
          '[Read the guide][guide]',
          '',
          'Escaped \\*literal\\* and \\# text.',
          '',
          '[guide]: /guide',
        ].join('\n')}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'Setext heading', level: 2 }),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Read the guide' }).getAttribute('href'),
    ).toBe('/guide');
    expect(screen.getByText('Escaped *literal* and # text.')).toBeTruthy();
    expect(view.container.querySelector('em')).toBeNull();
  });

  it.each([false, true])(
    'preserves safe links, drops raw HTML and never fetches generated images (streaming=%s)',
    (streaming) => {
      const view = render(
        <AiChatMessageContent
          streaming={streaming}
          content={[
            '<script>alert("raw block")</script>',
            '',
            'Inline <b>text stays</b><img src="https://example.com/raw.png" onerror="alert(1)">.',
            '',
            '[Safe](https://example.com/path) [Relative](/docs) [Mail](mailto:hello@example.com)',
            '',
            '[Unsafe](javascript:alert%281%29) [Data](data:text/html,hello) [File](file:///private/test)',
            '',
            '![A generated preview](https://example.com/generated.png)',
          ].join('\n')}
        />,
      );
      const safe = screen.getByRole('link', { name: 'Safe' });
      expect(safe.getAttribute('href')).toBe('https://example.com/path');
      expect(safe.getAttribute('target')).toBe('_blank');
      expect(safe.getAttribute('rel')).toBe('noopener noreferrer');
      expect(
        screen.getByRole('link', { name: 'Relative' }).getAttribute('href'),
      ).toBe('/docs');
      expect(
        screen.getByRole('link', { name: 'Mail' }).getAttribute('href'),
      ).toBe('mailto:hello@example.com');
      expect(screen.getAllByRole('link')).toHaveLength(3);
      expect(view.container.textContent).toContain('Unsafe Data File');
      expect(view.container.textContent).toContain('Inline text stays.');
      expect(view.container.textContent).toContain('A generated preview');
      expect(view.container.textContent).not.toContain('raw block');
      expect(view.container.textContent).not.toContain('<b>');
      expect(view.container.querySelector('script, b, img')).toBeNull();
    },
  );
});
