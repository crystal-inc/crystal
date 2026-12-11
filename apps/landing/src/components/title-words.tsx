import { Fragment, type CSSProperties, type JSX } from 'react';

/** Scripts written without spaces between words: Chinese and Japanese. */
const UNSPACED = /[぀-ヿ㐀-鿿豈-﫿]/;

/**
 * A text's words: split at its spaces, and a run in a script written without
 * them (Chinese, Japanese) at its words as the browser's dictionary finds
 * them, so a title in those languages still wraps and arrives word by word.
 */
function words(text: string): string[] {
  if (!UNSPACED.test(text)) return [text];
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

/**
 * A title with each word its own box, so the words can arrive one after
 * another: `--word` is each one's place (entrance.css).
 */
export function TitleWords({
  children,
  className,
}: {
  children: string;
  className: string;
}): JSX.Element[] {
  let place = 0;
  // Words at even places, the spaces and line breaks between them at odd ones.
  return children.split(/(\s+)/).flatMap((part, index) =>
    index % 2
      ? [<Fragment key={index}>{part}</Fragment>]
      : words(part).map((word, wordIndex) => (
          <span
            className={className}
            key={`${index}-${wordIndex}`}
            style={{ '--word': place++ } as CSSProperties}
          >
            {word}
          </span>
        )),
  );
}
