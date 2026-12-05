import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MarkdownContent } from '@/shared/markdown/MarkdownContent';

afterEach(cleanup);

describe('assistant message content', () => {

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
