import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { projectHostManifest } from '@crystal/universal-plugin/tooling';
import {
  CANVAS_SYNC_BRIDGE_ORIGIN,
  CANVAS_SYNC_DESCRIPTION,
  canvasSyncFigmaDefines,
  canvasSyncFigmaOptions,
  canvasSyncManifest,
  grantsPrivatePluginApi,
  PRIVATE_PLUGIN_API_FLAG,
} from '../../figma-client/artifact';
import { LOCAL_BRIDGE_PORT } from '../../src/protocol';

function uiSource(): string {
  return readFileSync(fileURLToPath(new URL('../../figma-client/source/ui.html', import.meta.url)), 'utf8');
}

function mainSource(): string {
  return readFileSync(fileURLToPath(new URL('../../figma-client/source/main.ts', import.meta.url)), 'utf8');
}

/**
 * The client's source with its prose dropped, so a claim about CODE is one.
 *
 * The same rule the `loadAllPagesAsync` assertion below states by matching a
 * call's opening bracket: a comment naming a thing is not a second use of it.
 * A property read has no bracket to match on, so the prose is removed instead —
 * whole-line only, which is all this file's comments are, and which cannot
 * truncate a `//` inside a string literal the way a general stripper would.
 */
function mainCode(): string {
  return mainSource()
    .split('\n')
    .filter((line) => {
      const trimmed = line.trimStart();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*');
    })
    .join('\n');
}

/** The body of one top-level `const NAME = ... => { ... }` in the client. */
function functionBody(source: string, name: string): string {
  const start = source.indexOf(`const ${name} =`);
  if (start === -1) throw new Error(`${name} is not declared in the client`);
  const open = source.indexOf('{', source.indexOf('=>', start));
  let depth = 0;
  for (let at = open; at < source.length; at += 1) {
    if (source[at] === '{') depth += 1;
    else if (source[at] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, at + 1);
    }
  }
  throw new Error(`${name} is not closed`);
}

function project(distribution: 'development' | 'public-community') {
  return projectHostManifest('figma', canvasSyncManifest, {
    description: CANVAS_SYNC_DESCRIPTION,
    figma: canvasSyncFigmaOptions(distribution),
  });
}

describe('canvas-sync Figma artifact', () => {
  it('grants the loopback bridge through Figma and NOT through the Crystal sandbox gate', () => {
    const projection = project('development');

    expect(canvasSyncManifest.network).toBeUndefined();
    expect(projection.ok).toBe(true);
    if (!projection.ok) return;
    expect(projection.manifest.networkAccess).toMatchObject({
      allowedDomains: [CANVAS_SYNC_BRIDGE_ORIGIN],
    });
  });

  it('carries the reasoning Figma requires for a local server', () => {
    const projection = project('development');

    expect(projection.ok).toBe(true);
    if (!projection.ok) return;
    const networkAccess = projection.manifest.networkAccess as { reasoning?: string };
    expect(networkAccess.reasoning).toContain('loopback');
  });

  it('points at the same port the client and the bridge agree on', () => {
    expect(CANVAS_SYNC_BRIDGE_ORIGIN).toBe(`ws://localhost:${LOCAL_BRIDGE_PORT}`);
  });

  it('asks for the private plugin API in development, and never in the release build', () => {
    // `figma.fileKey` is the one thing that tells two of a plugin's files apart,
    // and it decides two answers at once: whether Crystal can offer to reopen
    // the paired file, and whether that file may return to its pairing without a
    // code. Figma documents the grant — development plugins and plugins private
    // to an organization — and documents nothing about a public Community
    // submission that asks. What this pins is our own decision not to ask there,
    // which is right either way: both answers staying no is a supported state,
    // and the release build is the one that has to be correct in it.
    const development = projectHostManifest('figma', canvasSyncManifest, {
      description: CANVAS_SYNC_DESCRIPTION,
      figma: canvasSyncFigmaOptions('development'),
    });
    const release = projectHostManifest('figma', canvasSyncManifest, {
      description: CANVAS_SYNC_DESCRIPTION,
      figma: canvasSyncFigmaOptions('public-community'),
    });

    expect(development.ok && development.manifest.enablePrivatePluginApi).toBe(true);
    expect(release.ok && release.manifest).not.toHaveProperty('enablePrivatePluginApi');
  });

  it('says where the belief about the private plugin API comes from', () => {
    // The omission is right; the REASON given for it was not. Both this file and
    // the package README asserted that a public Community artifact asking for
    // `enablePrivatePluginApi` "would be refused" — a rule Figma's documentation
    // does not contain anywhere. The only sources are community forum posts.
    //
    // BOTH files, because both said it and the README is the one a reader
    // reaches for when they want the reasoning rather than the value. That the
    // claim is GONE is a wider question and is asked below, over every
    // production file rather than over these two.
    for (const [where, path] of [
      ['the artifact declaration', '../../figma-client/artifact.ts'],
      ['the package README', '../../README.md'],
    ] as const) {
      const text = readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

      expect(text, where).toContain('community forum posts');
    }
  });

  it('does not assert the retracted Figma rule anywhere in this package’s production source', () => {
    // Pinned the same way `ui.html`'s "Crystal refused the connection" is: a
    // sentence that was confidently wrong is asserted GONE, not merely
    // unreachable, because the way it comes back is somebody restating it from
    // memory while writing about something else. Which is exactly what happened:
    // the first version of this scanned the two files that had said it, and the
    // claim was alive the whole time in `canvasSyncSession.ts`, in production,
    // matching that version's own regular expression verbatim.
    //
    // So the SCOPE is derived rather than listed. Every `.ts` under the
    // package's production trees is read, and a file added tomorrow is covered
    // by existing where it exists rather than by somebody remembering to add it
    // to an array.
    //
    // And the text is NORMALIZED before it is matched, which is the other half
    // of how the residue survived. The second occurrence in the session file
    // said the same sentence, wrapped across two comment lines, so a pattern
    // written against one line missed it — and would have gone on missing it
    // however many files it was pointed at. A claim is a sequence of words, not
    // a sequence of words that happens to fit inside eighty columns.
    const claims = [
      // What was actually written, in its two spellings, plus the shapes a
      // restatement takes. Deliberately about the CLAIM rather than about any
      // phrase containing "refused": Crystal refuses things all over this
      // package and says so, and a pattern that caught those would be turned off
      // by the next person it inconvenienced.
      /public Community (artifact|submission|build)[^.]{0,120}(cannot|could not|may not|is not allowed to) ask/i,
      /(refuses|rejects|would refuse|would reject) a public Community (artifact|submission|build)/i,
      /public Community (artifact|submission|build)[^.]{0,120}would be refused/i,
    ];

    const roots = ['../../src', '../../figma-client'];
    const files = roots.flatMap((root) => {
      const directory = fileURLToPath(new URL(root, import.meta.url));
      return readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
        .map((entry) => join(entry.parentPath, entry.name));
    });
    // A sweep that found nothing because it looked nowhere is the failure this
    // whole test exists to stop, one level up.
    expect(files.length).toBeGreaterThan(20);

    /**
     * How many times one file states the claim, read as prose rather than as
     * lines: comment markers dropped and every run of whitespace collapsed, so
     * a sentence is the same sentence wherever the line breaks fell.
     */
    const stating = (path: string): number => {
      const prose = readFileSync(path, 'utf8').replace(/^\s*(\/\/|\/\*\*?|\*\/|\*)/gm, ' ').replace(/\s+/g, ' ');
      return claims.reduce((total, claim) => total + (prose.match(new RegExp(claim, 'gi')) ?? []).length, 0);
    };

    /**
     * The one file this cannot speak for yet, and the number it is allowed.
     *
     * `canvasSyncSession.ts` holds two statements of the retracted claim. They
     * are not fixed here because that file is held by a change landing beside
     * this one, and two edits to one file is how a merge silently keeps the
     * wrong half. They are reported for a follow-up instead.
     *
     * A BUDGET rather than an exemption, and the difference is what makes this
     * honest: a third occurrence in that file fails, and when the two go the
     * budget is simply unspent. Nothing has to be remembered for this to tighten
     * — the only thing that has to be remembered is to delete the entry, and an
     * entry allowing zero occurrences is harmless if nobody does.
     */
    const budget = new Map([['canvasSyncSession.ts', 2]]);

    for (const path of files) {
      const allowed = budget.get(basename(path)) ?? 0;
      expect(stating(path), `${basename(path)} states the retracted Figma rule`).toBeLessThanOrEqual(allowed);
    }
  });

  it('gates the file-key read on the same answer the manifest gives Figma', () => {
    // Two statements of one fact, and they must never drift: the manifest key
    // that ASKS Figma for the private plugin API, and the compile-time constant
    // that tells the client's source it may reach for what the grant provides.
    // Both come from `grantsPrivatePluginApi`, so this asserts the pair rather
    // than either half.
    for (const distribution of ['development', 'public-community'] as const) {
      const projection = project(distribution);
      const asked = projection.ok && projection.manifest.enablePrivatePluginApi === true;
      const folded = canvasSyncFigmaDefines(distribution)[PRIVATE_PLUGIN_API_FLAG];

      expect(folded, distribution).toBe(JSON.stringify(asked));
      expect(grantsPrivatePluginApi(distribution), distribution).toBe(asked);
    }
  });

  it('spells the folded constant the same way in the build and in the source', () => {
    // The hazard the whole guard turns on, and it is the silent kind. esbuild
    // substitutes an identifier by its TEXT, so the source cannot import this
    // name — it has to spell it. A mismatch does not fail: the substitution
    // simply never happens, the `typeof` guard reads `undefined`, and the
    // DEVELOPMENT build quietly stops producing file links while every test
    // that models the Community build goes on passing. Nothing else would say.
    const main = mainSource();

    expect(main).toContain(`declare const ${PRIVATE_PLUGIN_API_FLAG}: boolean;`);
    // And the guard is the ONLY route to the property, so the constant cannot be
    // declared, read once for show, and bypassed somewhere else in the file.
    expect(mainCode().match(/figma\.fileKey/g)).toHaveLength(1);
    expect(functionBody(main, 'fileUrl')).toContain('figma.fileKey');
    expect(functionBody(main, 'fileUrl')).toContain(PRIVATE_PLUGIN_API_FLAG);
  });

  it('keeps the release artifact identical in what it may reach', () => {
    const development = project('development');
    const release = project('public-community');

    expect(development.ok && release.ok).toBe(true);
    if (!development.ok || !release.ok) return;
    expect(release.manifest.networkAccess).toEqual(development.manifest.networkAccess);
  });

  it('reports the placeholder identity as unverified rather than runnable', () => {
    const projection = project('public-community');

    expect(projection.report.status).toBe('unverified');
    expect(projection.report.losses.map((loss) => loss.kind)).toContain('ExternalIdentityUnverified');
  });

  it('declares both directions, because both are carried', () => {
    expect(canvasSyncManifest.permissions).toEqual([
      'document.read',
      'document.write',
      'events',
      'ui',
      'network',
      'clientStorage',
    ]);
  });

  it('keeps the iframe dialling the address the manifest granted', () => {
    // `ui.html` is copied verbatim into the artifact, so it cannot import the
    // constant — this is the guard against the two drifting apart, which would
    // leave a plugin dialling an address its own manifest forbids.
    expect(uiSource()).toContain(`ws://localhost:${LOCAL_BRIDGE_PORT}/`);
  });

  it('tells the person that sync writes as well as reads, before they consent', () => {
    // The consent screen is the whole consent mechanism, so it has to describe
    // what actually happens. A screen promising to change nothing in front of a
    // plugin that writes is worse than no screen.
    const ui = uiSource();

    expect(ui).toContain('applied to it');
    expect(ui).not.toContain('will change nothing');
  });

  it('asks before it reads: nothing touches the file until a person presses Connect', () => {
    // Installation is not consent, and neither is opening the plugin. The
    // review guidelines reject a plugin that reads a file without the user's
    // explicit awareness, and it is the right behaviour regardless.
    const main = mainSource();

    // The two calls that make this plugin see anything at all live in ONE
    // function, and it is not reached at launch.
    const reading = functionBody(main, 'startReading');
    expect(reading).toContain('loadAllPagesAsync');
    expect(reading).toContain("figma.on('documentchange'");
    // Counted as CALLS — a comment naming either is not a second one.
    expect(main.match(/figma\.loadAllPagesAsync\(/g)).toHaveLength(1);
    expect(main.match(/figma\.on\('documentchange'/g)).toHaveLength(1);

    // It is called exactly once, from the welcome that answers a hello…
    expect(main.match(/await startReading\(\)/g)).toHaveLength(1);
    const welcome = main.slice(main.indexOf("isHostMessage(message, 'session.welcome')"));
    expect(welcome.slice(0, 500)).toContain('await startReading()');

    // …and the hello is sent once, only when the iframe reports the button was
    // pressed. Opening the plugin sends nothing.
    expect(main.match(/clientMessage\('session\.hello'/g)).toHaveLength(1);
    const connected = main.slice(main.indexOf("case 'ui.connected'"));
    // A window rather than the whole file, so "somewhere later in the module"
    // cannot pass. Wide enough to hold the comments that live between the case
    // and the send — this is a claim about ORDER, and shrinking it to fit the
    // prose of the day would make it a claim about prose.
    expect(connected.slice(0, 1_200)).toContain("clientMessage('session.hello'");
  });

  it('names why a self-rebuild has no pre-connect removal count', () => {
    const ui = uiSource();

    expect(ui).toMatch(
      /Exact removal counts appear after you connect, because the plugin reads nothing from this\s+file until then\./,
    );
  });

  it('does not let a stored token skip the asking', () => {
    // Reopening the plugin brings the token back so a pairing can resume — but
    // the button still has to be pressed, and nothing is read before it is.
    const ui = uiSource();

    expect(ui).toContain("connectButton.textContent = 'Reconnect'");
    expect(ui).toContain('connectButton.onclick');
    expect(ui).not.toMatch(/connect\(storedToken[^)]*\);\s*(\/\/[^\n]*)?\n\s*}\s*\n\s*(?!connectButton\.onclick)/);
  });

  it('shows an element cut mid-session, and not only a pause', () => {
    const main = mainSource();
    const applied = main.slice(main.indexOf("isHostMessage(message, 'file.applied')"), main.length);

    // BOTH facts off the same reply. Reading only `paused` — which is what this
    // did — threw `rejected` away, so a node the boundary cut ten minutes into
    // a session was reported on this side nowhere at all.
    expect(applied.slice(0, 800)).toContain('message.body.rejected');
    expect(applied.slice(0, 800)).toContain('message.body.paused');

    // And the line it composes names the element and the reason, which is what
    // the fidelity rule asks for — a count would say nothing actionable.
    const status = functionBody(main, 'sayStatus');
    expect(status).toContain('entry.name');
    expect(status).toContain('entry.detail');
  });

  it('reports a value it could not read on an element it DID carry', () => {
    const main = mainSource();

    // Every frame that describes the file carries it, or the loss reaches
    // Crystal on some reports and not others — which is worse than never,
    // because the panel would clear itself between edits.
    //
    // The two BINDING frames build their body from one bundle, so a source-text
    // assertion here could only pin down a local name. What they actually send
    // is asserted where it can be watched arriving — `returning.test.ts`, which
    // drives the real client through the real session and the real parser.
    for (const frame of ['file.state', 'file.written']) {
      const body = main.slice(main.indexOf(`clientMessage('${frame}'`));
      expect(body.slice(0, 500), `${frame} carries unreadable`).toContain('unreadable');
    }

    // And this side says it too, from its own memory rather than from a reply:
    // the element crossed, so it is not in `rejected`, and a status built only
    // from the reply would leave the loss unmentioned right where the designer
    // is looking. Through the SHARED wording, so the two surfaces cannot come
    // to describe one loss in two ways.
    const status = functionBody(main, 'sayStatus');
    expect(status).toContain('groupUnreadableValues(unreadable)');
    expect(status).toContain('describeUnreadableGroup(group)');
  });

  it('drops a refusal about an element the page no longer holds', () => {
    // A deletion costs no read — the event IS the fact — so nothing else would
    // take the entry away, and the panel would go on naming an element the
    // designer deleted.
    const main = mainSource();

    expect(functionBody(main, 'reportIfChanged')).toContain('onlyHeld(unreadable)');
    // `dropped` deliberately gets no such filter: its elements are precisely the
    // ones NOT in the mirror, and the same rule would erase the whole list.
    expect(functionBody(main, 'reportIfChanged')).not.toContain('onlyHeld(dropped)');
  });

  it('says when Crystal has stopped carrying, rather than looking healthy', () => {
    const main = mainSource();

    // A `page.applied` that applied nothing is indistinguishable from "nothing
    // to do", so a paused pairing has to be said out loud.
    expect(main).toContain('message.body.paused');
    expect(main).toMatch(/paused/i);
    // And an unpaired one clears the token instead of repeating a refusal it
    // cannot act on.
    expect(functionBody(main, 'onHostFrame')).toContain("'NotPaired'");
    expect(main).toContain("toUi({ type: 'main.unpaired' })");
    expect(uiSource()).toContain("message.type === 'main.unpaired'");
  });

  it('says what Crystal IS before it asks anybody to go and find it', () => {
    // Everything else on this panel assumes the reader knows what Crystal is.
    // Anyone installing from a public listing does not, and without this the
    // first thing they learn about the dependency is a connection that fails.
    const ui = uiSource();

    expect(ui).toContain('separate design application that runs on this computer');
    // And that it is a thing that has to BE there, which is the fact that makes
    // the failure explicable rather than mysterious.
    expect(ui).toContain('there is nothing for this to connect to');
  });

  it('describes what it does — a FILE pairing, and the application it needs', () => {
    // A pairing binds whole files; pages are carried content like anything else.
    // The old wording described a feature that has not existed since pages
    // started crossing, and this text is the seed of the listing, where an
    // accurate description is a stated review criterion.
    expect(CANVAS_SYNC_DESCRIPTION).toContain('Figma file');
    expect(CANVAS_SYNC_DESCRIPTION).not.toMatch(/\bpage\b/i);
    // The separate-application dependency is disclosed before anybody installs,
    // rather than discovered afterwards.
    expect(CANVAS_SYNC_DESCRIPTION).toContain('Crystal desktop application');
  });

  it('keeps the panel and the main thread agreeing on the word for a dead handshake', () => {
    // The hazard is that this string is MATCHED rather than called. `ui.html` is
    // plain JavaScript, so nothing checks its literal; the main thread compares
    // against a union, so the compiler checks that side. If the two ever drifted
    // apart, nothing would raise anything — the token would simply never be
    // dropped, and a plugin would go on re-dialling a pairing that cannot come
    // back. The panel's own suite pins what it emits; this pins the other half.
    expect(uiSource()).toContain("reason: 'never-opened'");
    expect(mainSource()).toContain("message.reason === 'never-opened'");

    // And the sentence that was false is gone from the shipped file entirely,
    // not merely unreachable.
    expect(uiSource()).not.toContain('Crystal refused the connection');
  });
});
