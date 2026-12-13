import type { ConversionResult } from '../../convert/HostConverter';
import { Unavailable } from '../../errors';
import type { Paint as NeutralPaint } from '../../paint';
import type { HostId } from '../../host';
import {
  type CornerRadius,
  type NodeId,
  type ReadableNodeKind,
  nodeId,
} from '../../ir/operation';
import type { RichNodeSnapshot } from '../../ir/read';
import type { ExportNodeOptions, PluginExport } from '../session/types';
import type { StagedAll } from '../universal/recorder';
import { assertExportTargetSupported } from '../runtime/export';
import { makeStrictProxy } from './unimplemented';

/**
 * The RICH read context an existing-node proxy closes over: the neutral snapshot
 * it reads from, plus a `resolve` to build proxies for related nodes (children /
 * parent). Supplied by the host façade on a rich run.
 */
export interface RichCtx<Node> {
  rich: RichNodeSnapshot;
  resolve(id: NodeId): Node | null;
}

/** What one host façade names and converts differently; everything else is shared. */
export interface StagedNodeHost<HostPaint, ExportConfig> {
  readonly host: Exclude<HostId, 'crystal'>;
  readonly paintToHost: (paint: NeutralPaint) => ConversionResult<HostPaint>;
  readonly paintToNeutral: (paint: HostPaint) => NeutralPaint;
  /** The host's node `type` string for a crystal kind (throws when it has none). */
  readonly typeName: (kind: ReadableNodeKind) => string;
  readonly mapExport: (config: ExportConfig) => ExportNodeOptions;
  /** The host's names for the shared members it calls differently. */
  readonly names: {
    readonly cornerRadius: string;
    readonly bounds: string;
    readonly export: string;
  };
}

/**
 * Build a host node proxy over a recorder {@link StagedAll} handle: the shared
 * staged core (geometry, name, opacity, corner, fills, hierarchy, plugin data,
 * text, rich reads, export) plus the host's own members (`hostMembers`, each
 * an object whose getters, setters and methods are copied on as they are),
 * behind {@link makeStrictProxy} so any unmapped host API throws
 * `Unimplemented('<host>.node.<x>')` rather than reading back `undefined`.
 *
 * `fills` speak the host's paint shape both ways, so
 * `node.fills = [...node.fills, paint]` round-trips; a fill the host cannot
 * hold exactly throws `Unavailable` on read rather than coming back changed. The rich getters are
 * present only with a rich ctx, and the export member only with an export
 * capability; otherwise they stay absent and the strict proxy throws.
 */
export function stagedNodeProxy<Node, HostPaint, ExportConfig>(
  host: StagedNodeHost<HostPaint, ExportConfig>,
  staged: StagedAll,
  kind: ReadableNodeKind | undefined,
  richCtx: RichCtx<Node> | undefined,
  exportCap: PluginExport | undefined,
  ...hostMembers: readonly object[]
): Node {
  const impl = {
    get id(): string {
      return String(staged.ref);
    },
    get width(): number {
      return staged.width;
    },
    get height(): number {
      return staged.height;
    },
    get x(): number {
      return staged.x;
    },
    set x(v: number) {
      staged.x = v;
    },
    get y(): number {
      return staged.y;
    },
    set y(v: number) {
      staged.y = v;
    },
    get name(): string {
      return staged.name;
    },
    set name(v: string) {
      staged.name = v;
    },
    get opacity(): number {
      return staged.opacity;
    },
    set opacity(v: number) {
      staged.opacity = v;
    },
    get fills(): readonly HostPaint[] {
      // A rich run reads the REAL fills off the existing node; the recorder path
      // reads the bounded write buffer.
      const paints =
        richCtx && !staged.isStaged('fills')
          ? richCtx.rich.fills
          : staged.fills;
      return paints.map((paint) => {
        // A read the plugin may write back must not lose anything: a paint
        // the host cannot hold exactly (a sheared gradient on penpot) is
        // refused, as every other lossy read is.
        const { value, degrades } = host.paintToHost(paint);
        const [lost] = degrades;
        if (lost) throw new Unavailable('node.fills', host.host, lost.reason);
        return value;
      });
    },
    set fills(paints: readonly HostPaint[]) {
      staged.fills = paints.map((paint) => host.paintToNeutral(paint));
    },
    remove(): void {
      staged.remove();
    },
    appendChild(child: { id: string }): void {
      staged.appendChild({ ref: nodeId(child.id) });
    },
    insertChild(index: number, child: { id: string }): void {
      staged.insertChild(index, { ref: nodeId(child.id) });
    },
    resize(w: number, h: number): void {
      staged.width = w;
      staged.height = h;
    },
    setPluginData(key: string, value: string): void {
      staged.setPrivatePluginData(key, value);
    },
    setSharedPluginData(namespace: string, key: string, value: string): void {
      staged.setSharedPluginData(namespace, key, value);
    },
  };

  const define = (
    name: string,
    get: () => unknown,
    set?: (value: never) => void,
  ): void => {
    Object.defineProperty(impl, name, { get, set, enumerable: true });
  };

  define(
    host.names.cornerRadius,
    (): CornerRadius =>
      richCtx && !staged.isStaged('cornerRadius')
        ? richCtx.rich.cornerRadius
        : staged.cornerRadius,
    (v: CornerRadius) => {
      staged.cornerRadius = v;
    },
  );

  if (kind !== undefined) define('type', () => host.typeName(kind));

  if (staged.kind === 'text') {
    define(
      'characters',
      () =>
        staged.isStaged('characters') || richCtx?.rich.characters === undefined
          ? (staged.characters ?? '')
          : richCtx.rich.characters,
      (value: string) => {
        staged.characters = value;
      },
    );
  }

  if (richCtx !== undefined) {
    const { rich, resolve } = richCtx;
    define('strokes', () => rich.strokes);
    define('children', () =>
      rich.childrenIds.map(resolve).filter((n): n is Node => n !== null),
    );
    define('parent', () =>
      rich.parentId === null ? null : resolve(rich.parentId),
    );
    define(host.names.bounds, () => rich.renderedBounds ?? null);
  }

  if (exportCap !== undefined) {
    // `async` so an unmappable host-only format from the mapper surfaces as a
    // REJECTED promise, matching the hosts' async export.
    Object.defineProperty(impl, host.names.export, {
      value: async (config: ExportConfig): Promise<Uint8Array | string> => {
        const options = host.mapExport(config);
        assertExportTargetSupported(kind, options.format, host.host);
        return exportCap.exportNode(String(staged.ref), options);
      },
      enumerable: true,
    });
  }

  for (const members of hostMembers)
    Object.defineProperties(impl, Object.getOwnPropertyDescriptors(members));

  // The rich and host getters are attached at runtime (or absent → the proxy
  // throws), so the cast reconciles `impl` with the host's full node surface.
  return makeStrictProxy(impl, host.host, `${host.host}.node`) as Node;
}

/**
 * Stage component/variant property writes on an instance, refusing at the call
 * a property the instance does not have or a value of the wrong type, so the
 * plugin learns what went wrong and its other changes still commit. Every entry
 * is checked before any is staged. Only a rich read knows the instance's
 * properties: without one the commit stays the judge.
 */
export function stageComponentProperties(
  host: HostId,
  staged: StagedAll,
  rich: RichNodeSnapshot | undefined,
  values: Readonly<Record<string, string | boolean>>,
): void {
  if (rich) {
    for (const [defId, value] of Object.entries(values)) {
      const problem = componentPropertyProblem(rich, defId, value);
      if (problem)
        throw new Unavailable('node.setComponentProperty', host, problem);
    }
  }
  for (const [defId, value] of Object.entries(values))
    staged.setComponentProperty(defId, value);
}

function componentPropertyProblem(
  rich: RichNodeSnapshot,
  defId: string,
  value: string | boolean,
): string | null {
  const { variantProperties, componentProperties } = rich;
  if (variantProperties === undefined && componentProperties === undefined)
    return 'the layer is not a component instance';
  const type =
    ownEntry(componentProperties, defId)?.type ??
    (ownEntry(variantProperties, defId) === undefined ? undefined : 'variant');
  if (type === undefined) return `the component has no property "${defId}"`;
  const expected = type === 'boolean' ? 'boolean' : 'string';
  return typeof value === expected
    ? null
    : `the component property "${defId}" takes a ${expected} value`;
}

function ownEntry<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return record && Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}
