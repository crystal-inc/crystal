// Derivation → a Crystal document (.crystal text) and the contract beside it.

import { parse, print } from '@repo/crystal-format';
import { bindKey, LAYOUT_ATTRS } from './layout';
import { radiusAttr } from './radius';
import type {
  Binding,
  Derivation,
  DesignNode,
  DerivedComponent,
} from './derive';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const q = (s: string) => JSON.stringify(s);
const num = (n: number) => String(Math.round(n * 100) / 100);

function hexToRgba(hex: string) {
  const h = hex.slice(1);
  const c = (i: number) =>
    Math.round((parseInt(h.slice(i, i + 2), 16) / 255) * 10000) / 10000;
  return { r: c(0), g: c(2), b: c(4), a: h.length === 8 ? c(6) : 1 };
}

export interface EmitOptions {
  /** the page's name */
  title: string;
  viewport: { w: number; h: number };
  /** the page's id (default `live`) */
  pageId?: string;
  /** the token set's id and name (default `code` / `Code`) */
  tokenSet?: { id: string; name: string };
}

export function emitCrystal(der: Derivation, opts: EmitOptions): string {
  const lines: string[] = [];
  const tokensOf = new Map<string, Binding[]>();
  for (const b of der.bindings)
    if (b.token) tokensOf.set(b.node, [...(tokensOf.get(b.node) ?? []), b]);

  const attrsFor = (d: DesignNode): string => {
    const parts = [
      `id=${q(d.id)}`,
      `name=${q(d.name)}`,
      `x={${num(d.x)}}`,
      `y={${num(d.y)}}`,
      `w={${num(d.w)}}`,
      `h={${num(d.h)}}`,
    ];
    const bound = tokensOf.get(d.id) ?? [];
    const bind: Record<string, { source: string }> = {};
    const fillTok = bound.find((b) => b.attr === 'fill');
    if (typeof d.attrs.fill === 'string') {
      if (fillTok) {
        const fill = [
          {
            paint: { type: 'solid', color: hexToRgba(d.attrs.fill) },
            opacity: 1,
            visible: true,
            referenceId: 'fill',
          },
        ];
        parts.push(`fill={${JSON.stringify(fill)}}`);
        bind['fill:fill:paint'] = { source: `{${fillTok.token}}` };
      } else parts.push(`fill=${q(d.attrs.fill)}`);
    } else if (d.tag === 'Frame') parts.push('fill={[]}');
    if (d.attrs.radius !== undefined) {
      const radius = radiusAttr(d.attrs.radius);
      parts.push(
        `radius={${typeof radius === 'number' ? num(radius) : JSON.stringify(radius)}}`,
      );
      const r = bound.find((b) => b.attr === 'radius');
      if (r) bind['cornerRadius:all'] = { source: `{${r.token}}` };
    }
    if (d.layout) {
      const [t, r, b, l] = d.layout.padding;
      parts.push(
        `layout=${q(d.layout.dir)}`,
        `gap={${num(d.layout.gap)}}`,
        `padding={[${[t, r, b, l].map(num).join(',')}]}`,
      );
      for (const attr of LAYOUT_ATTRS) {
        const token = bound.find((x) => x.attr === attr)?.token;
        if (token) bind[bindKey(attr)] = { source: `{${token}}` };
      }
    }
    if (Object.keys(bind).length) parts.push(`bind={${JSON.stringify(bind)}}`);
    return parts.join(' ');
  };

  const textBody = (d: DesignNode) => {
    const s = d.textStyle ?? {};
    const span = [
      `family=${q(s.family ?? 'Inter')}`,
      `size={${s.size ?? 16}}`,
      ...(s.weight && s.weight !== 400 ? [`weight={${s.weight}}`] : []),
    ];
    return `<span ${span.join(' ')}>${esc(d.text ?? '')}</span>`;
  };

  const emitNode = (
    d: DesignNode,
    indent: string,
    extra = '',
    inMaster?: { comp: DerivedComponent; rel: string },
  ) => {
    if (d.instanceOf && !inMaster) {
      const props = Object.keys(d.instanceOf.props).length
        ? ` props={${JSON.stringify(d.instanceOf.props)}}`
        : '';
      lines.push(
        `${indent}<Instance id=${q(d.id)} name=${q(d.name)} x={${num(d.x)}} y={${num(d.y)}} w={${num(d.w)}} h={${num(d.h)}} of=${q(d.instanceOf.variant)} ofSet=${q(d.instanceOf.set)}${props} />`,
      );
      return;
    }
    if (d.tag === 'Text') {
      const pid = inMaster?.comp.textProps.get(inMaster.rel);
      const refs = pid
        ? ` propRefs={${JSON.stringify({ characters: pid })}}`
        : '';
      lines.push(
        `${indent}<Text ${attrsFor(d)}${extra}${refs}>${textBody(d)}</Text>`,
      );
      return;
    }
    const tag = extra.includes('variant=') ? 'Variant' : 'Frame';
    lines.push(`${indent}<${tag} ${attrsFor(d)}${extra}>`);
    d.children.forEach((c, i) =>
      emitNode(
        c,
        indent + '  ',
        '',
        inMaster
          ? { comp: inMaster.comp, rel: `${inMaster.rel}/${i}` }
          : undefined,
      ),
    );
    lines.push(`${indent}</${tag}>`);
  };

  lines.push('<Crystal version="1">');
  if (der.tokens.length) {
    const set = opts.tokenSet ?? { id: 'code', name: 'Code' };
    lines.push(`  <Tokens id=${q(set.id)} name=${q(set.name)}>`);
    for (const t of der.tokens)
      lines.push(
        `    ${t.path}: ${t.type} = ${q(t.value)} -- ${q(`${t.literal.file}:${t.literal.line}`)}`,
      );
    lines.push('  </Tokens>');
  }
  lines.push(`  <Page id=${q(opts.pageId ?? 'live')} name=${q(opts.title)}>`);
  let sx = opts.viewport.w + 160;
  for (const c of der.components) {
    const m = c.master;
    const propDefs = c.propDefs.map((p) => ({
      id: p.id,
      name: p.name,
      type: 'text',
      defaultValue: p.defaultValue,
    }));
    lines.push(
      `    <ComponentSet id=${q(c.setId)} name=${q(c.name)} x={${sx}} y={0} w={${num(m.w + 40)}} h={${num(m.h + 40)}} axes={[]} defaultVariant=${q(c.variantId)} propDefs={${JSON.stringify(propDefs)}}>`,
    );
    const master: DesignNode = {
      ...m,
      id: c.variantId,
      name: 'Default',
      x: 20,
      y: 20,
      instanceOf: undefined,
    };
    // the variant is the master layer under a new id: it keeps its token bindings
    if (tokensOf.has(m.id)) tokensOf.set(c.variantId, tokensOf.get(m.id)!);
    emitNode(master, '      ', ' variant={{}}', { comp: c, rel: '' });
    lines.push('    </ComponentSet>');
    sx += m.w + 120;
  }
  emitNode(der.root, '    ');
  lines.push('  </Page>');
  lines.push('</Crystal>');
  // the canonical text: the same spelling every later write of the file
  // (follow, the editor) produces, so the first one changes only what moved
  const parsed = parse(lines.join('\n') + '\n', { mode: 'strict' });
  if (!parsed.ok)
    throw new Error(
      `The derived design is not valid .crystal: ${parsed.diagnostics[0]?.message ?? 'invalid'}`,
    );
  return print(parsed.doc);
}
