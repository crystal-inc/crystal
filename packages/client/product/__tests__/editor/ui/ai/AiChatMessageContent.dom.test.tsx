import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Markdown from 'react-markdown';
import { MarkdownContent } from '@/shared/markdown/MarkdownContent';

afterEach(cleanup);

describe('assistant message content', () => {
  it.each([false, true])(
    'renders tables and CJK emphasis (streaming=%s)',
    (streaming) => {
      const view = render(
        <MarkdownContent
          streaming={streaming}
          content={
            '| Wskaźnik | Wynik |\n| --- | ---: |\n| Wykonany zakres | 72,1% |\n\n**한국어 구문(괄호 포함)**을 강조.\n\n**中文文本（带括号）。**这句子继续也没问题。\n\nhttps://example.com。这是一个链接。'
          }
        />,
      );
      expect(screen.getByRole('table')).toBeTruthy();
      expect(screen.getAllByRole('columnheader')).toHaveLength(2);
      expect(screen.getByRole('cell', { name: '72,1%' })).toBeTruthy();
      expect(view.container.querySelectorAll('strong')).toHaveLength(2);
      expect(screen.getByRole('link').getAttribute('href')).toBe(
        'https://example.com',
      );
      expect(screen.queryByRole('button')).toBeNull();
    },
  );

  it.each([
    'Here are options: ![A](artifact:a) ![B](artifact:b)',
    '![A](artifact:a)  \n![B](artifact:b)',
  ])('groups images with prose and hard breaks: %s', (content) => {
    const renderArtifact = (_reference: string, alt: string) => (
      <img src='data:image/png;base64,YQ==' alt={alt} />
    );
    const view = render(
      <MarkdownContent content={content} renderArtifact={renderArtifact} />,
    );
    expect(
      view.container.querySelectorAll('.ai-chat-image-results'),
    ).toHaveLength(1);
    expect(
      view.container
        .querySelector('.ai-chat-image-results')
        ?.querySelectorAll('img'),
    ).toHaveLength(2);
    if (content.startsWith('Here'))
      expect(screen.getByText(/Here are options/).tagName).toBe('P');
  });

  it('groups consecutive Markdown images into a wrapping gallery while prose separates groups', () => {
    const renderArtifact = (_reference: string, alt: string) => (
      <img src='data:image/png;base64,YQ==' alt={alt} />
    );
    const view = render(
      <MarkdownContent
        content={
          '![One](artifact:one)\n![Two](artifact:two)\n\n![Three](artifact:three)\n\nDescription.\n\n![Four](artifact:four)'
        }
        renderArtifact={renderArtifact}
      />,
    );
    const galleries = view.container.querySelectorAll('.ai-chat-image-results');
    expect(galleries).toHaveLength(2);
    expect(galleries[0]?.querySelectorAll('img')).toHaveLength(3);
    expect(galleries[1]?.querySelectorAll('img')).toHaveLength(1);
    expect(screen.getByText('Description.').tagName).toBe('P');
  });

  it('renders only explicitly referenced artifacts, including during streaming', () => {
    const renderArtifact = (reference: string, alt: string) =>
      reference === 'artifact:chosen' ? (
        <img src='data:image/png;base64,YQ==' alt={alt} />
      ) : (
        <span>{alt}</span>
      );
    const view = render(
      <MarkdownContent
        content='Selected: ![Final](artifact:chosen)'
        streaming
        renderArtifact={renderArtifact}
      />,
    );
    expect(screen.getByRole('img', { name: 'Final' }).getAttribute('src')).toBe(
      'data:image/png;base64,YQ==',
    );
    view.rerender(
      <MarkdownContent
        content='Selected: ![Final](artifact:chosen) ![Unknown](https://example.com/x.png)'
        renderArtifact={renderArtifact}
      />,
    );
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByText('Unknown')).toBeTruthy();
    expect(
      view.container
        .querySelector('[data-ai-chat-tail]')
        ?.getAttribute('style'),
    ).toContain('--sd-duration: 0ms');
  });

  it('reveals the first live text and preserves the last reveal on completion', () => {
    const view = render(<MarkdownContent content='Hello there' streaming />);
    const paragraph = view.container.querySelector('p');
    expect(paragraph?.textContent).toBe('Hello there');
    expect(paragraph?.querySelectorAll('[data-sd-animate]').length).toBe(2);

    const firstWord = paragraph?.querySelector('[data-sd-animate]');
    expect(
      paragraph?.querySelector('[data-ai-chat-tail]')?.getAttribute('style'),
    ).toContain('--sd-duration: 280ms');
    view.rerender(<MarkdownContent content='Hello there friend' streaming />);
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
      <MarkdownContent content='Hello there friend' streaming={false} />,
    );
    expect(
      view.container
        .querySelector('[data-ai-chat-tail]')
        ?.getAttribute('style'),
    ).toContain('--sd-duration: 280ms');
    expect(view.container.querySelector('p')?.textContent).toBe(
      'Hello there friend',
    );
  });

  it('does not replay earlier paragraphs when an active history snapshot receives more text', () => {
    const view = render(
      <MarkdownContent content={'Earlier paragraph.\n\nCurrent'} streaming />,
    );
    const earlierWord = view.container.querySelector('[data-sd-animate]');
    view.rerender(
      <MarkdownContent
        content={'Earlier paragraph.\n\nCurrent addition'}
        streaming
      />,
    );
    expect(view.container.querySelector('[data-sd-animate]')).toBe(earlierWord);
    expect(earlierWord?.getAttribute('style')).toContain('--sd-duration: 0ms');
  });

  it('renders settled history immediately and does not animate unrelated updates', () => {
    const view = render(<MarkdownContent content='A finished answer' />);
    const paragraph = screen.getByText('A finished answer');
    expect(view.container.querySelector('[data-sd-animate]')).toBeNull();
    view.rerender(<MarkdownContent content='A finished answer' />);
    expect(screen.getByText('A finished answer')).toBe(paragraph);
    expect(view.container.querySelector('[data-sd-animate]')).toBeNull();
  });

  it('keeps native Markdown structure and GFM without adding controls', () => {
    const view = render(
      <MarkdownContent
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
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('checkbox').hasAttribute('disabled')).toBe(true);
    expect(view.container.querySelector('del')?.textContent).toBe(
      'Keep tildes',
    );
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      'https://example.com',
    );
    expect(view.container.querySelector('svg')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Keep the checkbox as text')).toBeTruthy();
    expect(view.container.querySelector('[data-sd-animate]')).toBeNull();
  });

  it.each([
    { content: '<http://a.example>\n---', tags: ['H2'] },
    { content: '    indent\n\n2. second', tags: ['PRE', 'P'] },
  ])(
    'matches the existing CommonMark document for $content',
    ({ content, tags }) => {
      const reference = render(<Markdown skipHtml>{content}</Markdown>);
      expect(
        Array.from(reference.container.children, (child) => child.tagName),
      ).toEqual(tags);
      const view = render(<MarkdownContent content={content} />);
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
      <MarkdownContent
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
        <MarkdownContent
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
