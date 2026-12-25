import { describe, expect, it } from 'vitest';
import { readHtml } from '../src/source-web/html';
import { readJquery } from '../src/source-web/jquery';
import type { SourceRef, WebReadContext } from '../src/source-web/model';

function read(html: string, files: Record<string, string> = {}) {
  const issues: { at: SourceRef; message: string }[] = [];
  const ctx: WebReadContext = {
    file: 'page.html',
    text: html,
    exportName: 'default',
    props: {},
    slots: [],
    sources: new Map(Object.entries(files)),
    resolve: (path) => (Object.hasOwn(files, path) ? path : undefined),
    issue: (at, message) => {
      issues.push({ at, message });
    },
    render: () => [],
    stylesheet: () => {},
  };
  const nodes = readHtml(ctx);
  readJquery(ctx, nodes);
  return { nodes, issues };
}

describe('static jQuery initial DOM', () => {
  it('applies chained literal mutations in order and preserves script text provenance', () => {
    const script =
      "$('.label').addClass('active label').css({marginTop:4,color:'red'}).text('Updated <b>');";
    const { nodes, issues } = read(
      '<h1 class="label">Original</h1><script src="site.js"></script>',
      { './site.js': script },
    );
    expect(issues).toEqual([]);
    const h1 = nodes[0]!;
    expect(h1.attrs).toMatchObject({
      class: 'label active',
      style: 'margin-top:4px;color:red',
    });
    const text = h1.children![0]!;
    expect(text.text).toBe('Updated <b>');
    expect(text.source.file).toBe('./site.js');
    expect(script.slice(text.source.start, text.source.end)).toBe(
      "'Updated <b>'",
    );
  });

  it('honors parser order, deferred scripts and document-ready callbacks', () => {
    const html = `<script>
      $('#early').text('Too early');
      $(document).ready(function(){ $('.changed').addClass('ready'); });
      $(() => $('#early').text('Ready'));
      </script><script src="late.js" defer></script><h2 id="early">Before</h2>`;
    const { nodes, issues } = read(html, {
      './late.js': "$('h2').addClass('changed')",
    });
    expect(issues).toEqual([]);
    expect(nodes[0]!.attrs?.class).toBe('changed ready');
    const text = nodes[0]!.children![0]!;
    expect(text.text).toBe('Ready');
    expect(html.slice(text.source.start, text.source.end)).toBe("'Ready'");
    expect(
      read(
        "<script>$('#early').text('Too early')</script><h2 id='early'>Before</h2>",
      ).nodes[0]?.children?.[0]?.text,
    ).toBe('Before');
  });

  it('does not apply event handlers, dynamic arguments or inert scripts', () => {
    const html = `<p>Keep</p><!-- <script>$('p').text('comment')</script> -->
      <template><script>$('p').text('inert')</script></template>
      <script type="application/json">{"hi":true}</script>
      <script>$('p').on('click', () => $('p').text('clicked')); $('p').text(run());</script>`;
    const { nodes, issues } = read(html);
    expect(nodes[0]!.children![0]!.text).toBe('Keep');
    expect(issues.map((i) => i.message)).toEqual([
      'Dynamic or unsupported jQuery operation: on',
      'Dynamic or unsupported jQuery operation: text',
    ]);
  });
});
