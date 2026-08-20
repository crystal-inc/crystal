import { describe, expect, it } from 'vitest';
import { buildFileLink, describeTarget, parseFileLink, storedFileLink } from '../../src/record';

const FIGMA = 'https://www.figma.com/design/aBcD1234efGH/Marketing-site';

describe('parseFileLink', () => {
  it('answers with both ways of opening the file, desktop first', () => {
    const link = parseFileLink('figma', FIGMA);

    // Both, because the pair of them IS the answer: the desktop application is
    // the only one that can load a development build, and the browser is what
    // works on a machine with no Figma installed.
    expect(link).toEqual({
      target: 'figma',
      key: 'aBcD1234efGH',
      desktopUrl: 'figma://design/aBcD1234efGH/Marketing-site',
      webUrl: 'https://www.figma.com/design/aBcD1234efGH/Marketing-site',
    });
  });

  it('keeps the path root rather than picking one', () => {
    // `file` and `design` both address a design file. Rewriting one into the
    // other would be this package guessing about a URL space it does not own.
    expect(parseFileLink('figma', 'https://www.figma.com/file/aBcD1234efGH/Old')?.desktopUrl).toBe(
      'figma://file/aBcD1234efGH/Old',
    );
  });

  it('accepts the host with and without www, and normalizes onto one', () => {
    expect(parseFileLink('figma', 'https://figma.com/design/aBcD1234efGH/Site')?.webUrl).toBe(
      'https://www.figma.com/design/aBcD1234efGH/Site',
    );
  });

  it('drops the query and the fragment', () => {
    // A pairing points at a FILE. Everything after the path is surface with
    // nothing behind it, and one less thing that could be carried anywhere.
    expect(parseFileLink('figma', `${FIGMA}?node-id=1%3A2&t=abc#comment`)?.webUrl).toBe(FIGMA);
  });

  it('drops a tail it cannot vouch for, and keeps the file', () => {
    // The slug is decoration — Figma serves the file from the key alone — so a
    // shorter correct URL beats a longer one that needed cleverness to be safe.
    const link = parseFileLink('figma', 'https://www.figma.com/design/aBcD1234efGH/a b<script>');

    expect(link?.webUrl).toBe('https://www.figma.com/design/aBcD1234efGH');
    expect(link?.desktopUrl).toBe('figma://design/aBcD1234efGH');
  });

  it('drops a tail carrying an escape, whatever it would have decoded to', () => {
    // `%2F` is a slash to one reader and two characters to another, and the tail
    // is handed to an operating system. The cost of refusing it is a URL with no
    // title in it, which opens the same file.
    for (const tail of ['a%2Fb', '%2e%2e', 'Caf%C3%A9']) {
      expect(parseFileLink('figma', `https://www.figma.com/design/aBcD1234efGH/${tail}`)?.webUrl, tail).toBe(
        'https://www.figma.com/design/aBcD1234efGH',
      );
    }
  });

  it('refuses every scheme that is not https, including the ones that execute', () => {
    // This is the whole reason the parse exists. The value arrives on a loopback
    // socket anything on the machine can answer, and it is then written into a
    // COLLABORATIVE document — so what a button would open is a value any
    // collaborator could have chosen.
    for (const hostile of [
      'javascript:alert(1)',
      'javascript:alert(1)//https://www.figma.com/design/aBcD1234efGH/x',
      'data:text/html,<script>alert(1)</script>',
      'http://www.figma.com/design/aBcD1234efGH/Site',
      'file:///etc/passwd',
      'figma://design/aBcD1234efGH/Site',
    ]) {
      expect(parseFileLink('figma', hostile), hostile).toBeNull();
    }
  });

  it('refuses a host that merely ends with the real one', () => {
    // Matched exactly, never by suffix: `figma.com.evil.test` is not figma.com,
    // and a suffix check is how that sentence stops being true.
    for (const host of ['figma.com.evil.test', 'evilfigma.com', 'www.figma.com.evil.test', 'figma.com:8080']) {
      expect(parseFileLink('figma', `https://${host}/design/aBcD1234efGH/Site`), host).toBeNull();
    }
  });

  it('refuses a path root it does not know and a key of the wrong shape', () => {
    expect(parseFileLink('figma', 'https://www.figma.com/community/aBcD1234efGH/Site')).toBeNull();
    expect(parseFileLink('figma', 'https://www.figma.com/design/short/Site')).toBeNull();
    expect(parseFileLink('figma', 'https://www.figma.com/design/has-a-dash-in-it/Site')).toBeNull();
    expect(parseFileLink('figma', 'https://www.figma.com/design')).toBeNull();
  });

  it('refuses a destination it has no addressing for, and anything that is not a string', () => {
    // A target with no row simply has no link, which is the honest reading of
    // "we do not know how to address that tool's files".
    expect(parseFileLink('penpot', FIGMA)).toBeNull();
    expect(parseFileLink('figma', undefined)).toBeNull();
    expect(parseFileLink('figma', 42)).toBeNull();
  });

  it('refuses a destination named off the prototype chain, rather than throwing', () => {
    // `target` is a string a CLIENT chose and a collaborator's stored record can
    // carry. Read with a plain `[target]`, every one of these resolves to an
    // inherited FUNCTION rather than to `undefined`, and the next line reads
    // `.hosts` off it and throws — out through `session.receive`, and out
    // through `pairings()`, which is what a panel renders from. This package's
    // contract is that failure is DATA.
    for (const target of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
      expect(() => parseFileLink(target, FIGMA), target).not.toThrow();
      expect(parseFileLink(target, FIGMA), target).toBeNull();
      expect(() => buildFileLink(target, 'aBcD1234efGH', 'Site'), target).not.toThrow();
      expect(buildFileLink(target, 'aBcD1234efGH', 'Site'), target).toBeNull();
      expect(describeTarget(target), target).toBe(target);
    }
  });
});

describe('buildFileLink', () => {
  it('builds what parseFileLink would read back, from the parts a client has', () => {
    // The two are one decision. A client that built its own URL from its own
    // copy of the key shape and the slug alphabet would be free to disagree with
    // the parser that is going to read it — and the disagreement would show up
    // as a link that silently stopped being offered.
    const built = buildFileLink('figma', 'aBcD1234efGH', 'Marketing site');

    expect(built?.webUrl).toBe('https://www.figma.com/design/aBcD1234efGH/Marketing-site');
    expect(parseFileLink('figma', built?.webUrl)).toEqual(built);
  });

  it('round-trips a name full of things a URL has opinions about', () => {
    for (const name of ['Café / Ünicode ✱', '  spaces  ', '---', 'a'.repeat(400), '', '100% done']) {
      const built = buildFileLink('figma', 'aBcD1234efGH', name);
      expect(built, name).not.toBeNull();
      // Whatever it built, its own parser reads it back as the same link. That
      // is the property, not the exact slug.
      expect(parseFileLink('figma', built?.webUrl), name).toEqual(built);
    }
  });

  it('refuses a key its parser would refuse', () => {
    expect(buildFileLink('figma', '', 'Site')).toBeNull();
    expect(buildFileLink('figma', 'short', 'Site')).toBeNull();
    expect(buildFileLink('figma', 'has-a-dash', 'Site')).toBeNull();
    expect(buildFileLink('penpot', 'aBcD1234efGH', 'Site')).toBeNull();
  });
});

describe('describeTarget', () => {
  it('answers with a name a person reads, and with the identifier when it has none', () => {
    expect(describeTarget('figma')).toBe('Figma');
    expect(describeTarget('penpot')).toBe('penpot');
  });
});

describe('storedFileLink', () => {
  it('checks a stored link again on the way out', () => {
    // What was stored is a URL this side built — but the document it was stored
    // in synchronizes to everyone who can open it, so "we wrote it" and "we read
    // it" are different claims.
    expect(storedFileLink('figma', 'javascript:alert(1)')).toBeNull();
    expect(storedFileLink('figma', null)).toBeNull();
    expect(storedFileLink('figma', FIGMA)?.desktopUrl).toBe('figma://design/aBcD1234efGH/Marketing-site');
  });
});
