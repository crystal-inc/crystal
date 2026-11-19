import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { cdp } from '@vitest/browser/context';
import '@vitest/browser/providers/playwright';
import { expect, it } from 'vitest';
import { MarkdownContent } from '@/shared/markdown/MarkdownContent';

it('keeps nested Markdown lists compact', () => {
  const host = document.createElement('div');
  host.style.setProperty('--text-title', '14px');
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        createElement(MarkdownContent, {
          content:
            '1. Summary\n   - Timings\n     - Staging\n     - Migration\n   - Total',
        }),
      ),
    );
    const [staging, migration] = host.querySelectorAll(
      'ol > li > ul > li > ul > li',
    );
    const total = host.querySelector('ol > li > ul > li:last-child')!;
    const gap = (before: Element, after: Element) =>
      after.getBoundingClientRect().top - before.getBoundingClientRect().bottom;
    expect(gap(staging!, migration!)).toBeCloseTo(
      Number.parseFloat(getComputedStyle(migration!).marginTop),
      1,
    );
    expect(gap(migration!, total)).toBeCloseTo(
      Number.parseFloat(getComputedStyle(total).marginTop),
      1,
    );
  } finally {
    root.unmount();
    host.remove();
  }
});

it('reveals arriving words once without delaying text or moving it, and honors reduced motion', async () => {
  const session = cdp();
  await session.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  const host = document.createElement('div');
  host.style.setProperty('--foreground', '#222222');
  host.style.setProperty('--app-label-muted', '#777777');
  document.body.append(host);
  const root = createRoot(host);
  const show = (content: string, streaming: boolean) => {
    flushSync(() =>
      root.render(
        createElement(MarkdownContent, {
          content: `Previous paragraph.\n\n${content}`,
          streaming,
        }),
      ),
    );
  };
  try {
    show('Hello there', true);
    const paragraph = host.querySelectorAll('p').item(1);
    const previousWord = host.querySelector('[data-sd-animate]')!;
    const word = paragraph.querySelector('[data-sd-animate]')!;
    expect(getComputedStyle(word).animationDuration).toBe('0s');
    expect(getComputedStyle(word).opacity).toBe('1');
    show('Hello there friend', true);
    const firstAddition = paragraph
      .querySelectorAll('[data-sd-animate]')
      .item(2);
    const style = getComputedStyle(firstAddition);
    expect(paragraph.textContent).toBe('Hello there friend');
    expect(style.animationName).toBe('sd-ai-chat-reveal');
    expect(style.animationDuration).toBe('0.28s');
    expect(style.animationDelay).toBe('0s');
    expect(style.animationIterationCount).toBe('1');
    expect(style.transform).toBe('none');
    expect(style.maskImage).toContain('linear-gradient');

    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(word);
    selection.removeAllRanges();
    selection.addRange(range);
    show('Hello there friend again', true);
    expect(selection.toString()).toBe('Hello ');
    expect(host.querySelectorAll('p').item(1)).toBe(paragraph);
    expect(getComputedStyle(previousWord).animationDuration).toBe('0s');
    expect(paragraph.querySelector('[data-sd-animate]')).toBe(word);
    expect(getComputedStyle(word).animationDuration).toBe('0s');

    const burst =
      'Hello there friend again one **two three** [four](/docs) five';
    show(burst, true);
    const words = [...host.querySelectorAll('[data-sd-animate]')];
    const animated = words.filter(
      (word) => getComputedStyle(word).animationName !== 'none',
    );
    expect(animated).toHaveLength(1);
    expect(animated[0]?.textContent).toBe('five');
    expect(getComputedStyle(animated[0]!).maskImage).toContain(
      'linear-gradient',
    );
    for (const word of words.slice(0, -1)) {
      expect(getComputedStyle(word).maskImage).toBe('none');
      expect(getComputedStyle(word).opacity).toBe('1');
    }
    expect(selection.toString()).toBe('Hello ');

    show(`${burst}\n\nA new paragraph`, true);
    const newParagraphWord = host
      .querySelectorAll('p')
      .item(2)
      .querySelector('[data-ai-chat-tail]')!;
    expect(getComputedStyle(newParagraphWord).animationDuration).toBe('0.28s');
    expect(getComputedStyle(previousWord).animationDuration).toBe('0s');
    expect(selection.toString()).toBe('Hello ');

    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(
      true,
    );
    const arrivingWord = paragraph
      .querySelectorAll('[data-sd-animate]')
      .item(3);
    expect(getComputedStyle(arrivingWord).animationName).toBe('none');
    expect(getComputedStyle(arrivingWord).maskImage).toBe('none');
    expect(getComputedStyle(arrivingWord).opacity).toBe('1');
    expect(getComputedStyle(arrivingWord).color).toBe('rgb(34, 34, 34)');

    show(`${burst}\n\nA new paragraph`, false);
    expect(paragraph.textContent).toBe(
      'Hello there friend again one two three four five',
    );
    expect(
      getComputedStyle(host.querySelector('[data-ai-chat-tail]')!)
        .animationName,
    ).toBe('none');
  } finally {
    root.unmount();
    host.remove();
    await session.send('Emulation.setEmulatedMedia', { features: [] });
  }
});

it('lays image results side by side and wraps them to the available chat width', () => {
  const host = document.createElement('div');
  host.style.width = '250px';
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        createElement(MarkdownContent, {
          content:
            '![One](artifact:one)\n![Two](artifact:two)\n\n![Three](artifact:three)',
          renderArtifact: (_reference: string, alt: string) =>
            createElement('img', {
              src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQ1cAAAAASUVORK5CYII=',
              alt,
              width: 110,
              height: 60,
            }),
        }),
      ),
    );
    const gallery = host.querySelector('.ai-chat-image-results')!;
    expect(getComputedStyle(gallery).display).toBe('flex');
    expect(getComputedStyle(gallery).flexWrap).toBe('wrap');
    const images = [...gallery.querySelectorAll('img')];
    const boxes = images.map((image) => image.getBoundingClientRect());
    expect(boxes[0]!.top).toBe(boxes[1]!.top);
    expect(boxes[1]!.left).toBeGreaterThan(boxes[0]!.right);
    expect(boxes[2]!.top).toBeGreaterThan(boxes[0]!.bottom);
    host.style.width = '140px';
    expect(images[1]!.getBoundingClientRect().top).toBeGreaterThan(
      images[0]!.getBoundingClientRect().bottom,
    );
  } finally {
    root.unmount();
    host.remove();
  }
});
