/** Join property values to the component that declares or consumes them as swaps.
 * Discovery is incremental: a nested assignment, its source and its declaration
 * can arrive in any order as a render scope or clipboard forest expands. */
export class ComponentSwapDependencies {
  private readonly properties = new Map<string, Map<string, SwapProperty>>();
  private readonly layers = new Map<string, OwnerLayers>();
  private readonly work: (() => void)[] = [];
  private flushing = false;

  private readonly include: (
    value: string,
    source: string,
  ) => string | undefined;

  constructor(include: (value: string, source: string) => string | undefined) {
    this.include = include;
  }

  private property(source: string, key: string): SwapProperty {
    let props = this.properties.get(source);
    if (!props) {
      props = new Map();
      this.properties.set(source, props);
    }
    let prop = props.get(key);
    if (!prop) {
      prop = {
        active: false,
        pending: [],
        targets: new Set(),
        layers: new Set(),
      };
      props.set(key, prop);
    }
    return prop;
  }

  private ownerLayers(owner: string): OwnerLayers {
    let layers = this.layers.get(owner);
    if (!layers) {
      layers = { sources: new Map(), observers: new Map(), longPaths: [] };
      this.layers.set(owner, layers);
    }
    return layers;
  }

  /** A declaration, or a mainComponent binding connecting the value to a layer. */
  declare(source: string, key: string, layerId?: string): void {
    const prop = this.property(source, key);
    if (layerId !== undefined && !prop.layers.has(layerId)) {
      prop.layers.add(layerId);
      for (const target of prop.targets)
        this.layerSource(source, layerId, target);
    }
    if (!prop.active) {
      prop.active = true;
      for (const apply of prop.pending) this.work.push(apply);
      prop.pending.length = 0;
      this.flush();
    }
  }

  layerSource(owner: string, id: string, source: string): void {
    const layers = this.ownerLayers(owner);
    let sources = layers.sources.get(id);
    if (!sources) {
      sources = new Set();
      layers.sources.set(id, sources);
    }
    if (sources.has(source)) return;
    sources.add(source);
    for (const observe of layers.observers.get(id) ?? [])
      this.work.push(() => observe(id, source));
    for (const observe of layers.longPaths)
      this.work.push(() => observe(id, source));
    this.flush();
  }

  /** A nested instance keeps its own values and overrides when its enclosing
   * component swaps the source. Read that entire bag once for each possible
   * source, including swaps discovered later in the dependency walk. */
  instanceSources(
    authored: string | undefined,
    parent: string | undefined,
    layer: string | undefined,
    binding: string | undefined,
    read?: (source: string | undefined) => void,
  ): void {
    if (parent !== undefined) {
      if (layer !== undefined && authored !== undefined)
        this.layerSource(parent, layer, authored);
      if (binding !== undefined) this.declare(parent, binding, layer);
    }
    if (!read) return;
    read(authored);
    if (parent === undefined) return;
    const observe = (source: string) => {
      if (source !== authored) read(source);
    };
    if (layer !== undefined) {
      this.observeLayer(this.ownerLayers(parent), layer, (_id, source) =>
        observe(source),
      );
    } else if (binding !== undefined) {
      // Format input may name a property binding before it has a layer ID.
      const prop = this.property(parent, binding);
      (prop.observers ??= []).push(observe);
      for (const source of prop.targets) this.work.push(() => observe(source));
      this.flush();
    }
  }

  private observeLayer(
    layers: OwnerLayers,
    id: string,
    observe: (id: string, source: string) => void,
  ): void {
    const observers = layers.observers.get(id);
    if (observers) observers.push(observe);
    else layers.observers.set(id, [observe]);
    for (const source of layers.sources.get(id) ?? [])
      this.work.push(() => observe(id, source));
    this.flush();
  }

  /** Layer IDs are local to the component. An override path may cross several
   * nested instances, with ordinary frame layers between the instance hops. */
  atLayer(
    owner: string,
    path: readonly string[],
    visit: (parent: string, layer: string, target: string) => void,
  ): void {
    if (!path.length) return;
    const positions = new Map<string, number[]>();
    for (const [i, id] of path.entries()) {
      const indexes = positions.get(id);
      if (indexes) indexes.push(i);
      else positions.set(id, [i]);
    }
    const visited = new Map<string, Set<number>>();
    const follow = (parent: string, start: number) => {
      let offsets = visited.get(parent);
      if (!offsets) {
        offsets = new Set();
        visited.set(parent, offsets);
      }
      if (offsets.has(start)) return;
      offsets.add(start);
      const observe = (layer: string, target: string) => {
        for (const i of positions.get(layer) ?? []) {
          if (i < start) continue;
          if (i === path.length - 1) visit(parent, layer, target);
          else this.work.push(() => follow(target, i + 1));
        }
      };
      const layers = this.ownerLayers(parent);
      // A long path through a chain of small definitions needs one subscription
      // per component, without indexing its remaining suffix at every level.
      if (positions.size > layers.sources.size + layers.longPaths.length + 1) {
        layers.longPaths.push(observe);
        for (const [id, targets] of layers.sources)
          for (const target of targets) observe(id, target);
        return;
      }
      for (const [id, indices] of positions) {
        if (indices[indices.length - 1]! < start) continue;
        this.observeLayer(layers, id, observe);
      }
    };
    this.work.push(() => follow(owner, 0));
    this.flush();
  }

  assign(source: string, key: string, value: string): void {
    const prop = this.property(source, key);
    const apply = () => {
      const target = this.include(value, source);
      if (target === undefined || prop.targets.has(target)) return;
      prop.targets.add(target);
      for (const observe of prop.observers ?? [])
        this.work.push(() => observe(target));
      for (const layer of prop.layers) this.layerSource(source, layer, target);
    };
    if (prop.active) {
      this.work.push(apply);
      this.flush();
    } else prop.pending.push(apply);
  }

  private flush(): void {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (let i = 0; i < this.work.length; i++) this.work[i]!();
    } finally {
      this.work.length = 0;
      this.flushing = false;
    }
  }
}

interface SwapProperty {
  active: boolean;
  readonly pending: (() => void)[];
  readonly targets: Set<string>;
  readonly layers: Set<string>;
  observers?: ((source: string) => void)[];
}

interface OwnerLayers {
  readonly sources: Map<string, Set<string>>;
  readonly observers: Map<string, ((id: string, source: string) => void)[]>;
  readonly longPaths: ((id: string, source: string) => void)[];
}

/** Resolve the nearest physical component set once per parent within this read.
 * The adapter supplies page-qualified keys where node IDs are page-local. */
export function componentOwnerLookup(
  read: (id: string) => { parent: string | null; set: boolean } | undefined,
): (parent: string | null) => string | undefined {
  const known = new Map<string, string | undefined>();
  return (parent) => {
    const visited = new Set<string>();
    let owner: string | undefined;
    while (parent && !visited.has(parent)) {
      if (known.has(parent)) {
        owner = known.get(parent);
        break;
      }
      visited.add(parent);
      const node = read(parent);
      if (!node) break;
      if (node.set) {
        owner = parent;
        break;
      }
      parent = node.parent;
    }
    for (const id of visited) known.set(id, owner);
    return owner;
  };
}
