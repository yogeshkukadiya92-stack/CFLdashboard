// Lossless JSON transport for repeated dashboard rows. String values and object
// field layouts are sent once; no records or detail fields are dropped.
type Node = number | boolean | null | Node[];
export type PackedDashboard = { format: "cfl-tag/1"; strings: string[]; shapes: string[][]; nodes: Node[][]; root: Node };

export function packTagDashboard(value: unknown): PackedDashboard {
  const strings: string[] = [], shapes: string[][] = [];
  const nodes: Node[][] = [];
  const nodeIds = new Map<string, number>();
  function intern(node: Node[]): Node {
    const signature = JSON.stringify(node);
    let id = nodeIds.get(signature);
    if (id === undefined) { id = nodes.length; nodes.push(node); nodeIds.set(signature, id); }
    return [-3, id];
  }
  const stringIds = new Map<string, number>(), shapeIds = new Map<string, number>();
  function pack(value: unknown): Node {
    if (typeof value === "string") {
      let id = stringIds.get(value);
      if (id === undefined) { id = strings.length; strings.push(value); stringIds.set(value, id); }
      return id;
    }
    if (typeof value === "number") return Number.isFinite(value) ? [-2, value] : null;
    if (value == null) return null;
    if (typeof value === "boolean") return value;
    if (Array.isArray(value)) return intern([-1, ...value.map(pack)]);
    if (typeof value !== "object") throw new Error("Unsupported dashboard value");
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter(key => record[key] !== undefined);
    const signature = JSON.stringify(keys);
    let shape = shapeIds.get(signature);
    if (shape === undefined) { shape = shapes.length; shapes.push(keys); shapeIds.set(signature, shape); }
    return intern([shape, ...keys.map(key => pack(record[key]))]);
  }
  const root = pack(value);
  return { format: "cfl-tag/1", strings, shapes, nodes, root };
}

export function unpackTagDashboard(value: unknown): unknown {
  if (!value || typeof value !== "object" || !("format" in value) || value.format !== "cfl-tag/1") return value;
  const packed = value as PackedDashboard;
  const restored = new Map<number, unknown>();
  function unpack(node: Node): unknown {
    if (typeof node === "number") return packed.strings[node];
    if (!Array.isArray(node)) return node;
    const [shape, ...values] = node;
    if (shape === -3) {
      const id = values[0] as number;
      if (!restored.has(id)) restored.set(id, unpack(packed.nodes[id]));
      return restored.get(id);
    }
    if (shape === -2) return values[0];
    if (shape === -1) return values.map(unpack);
    return Object.fromEntries(packed.shapes[shape as number].map((key, i) => [key, unpack(values[i])]));
  }
  return unpack(packed.root);
}
