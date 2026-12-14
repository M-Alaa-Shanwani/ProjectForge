import { applyEdits, modify, type Node, parseTree, type ParseError } from 'jsonc-parser';

export interface JsonLeaf {
  /** Colon-joined path like ASP.NET configuration: "AuthServer:CertificatePassPhrase", arrays use the index. */
  keyPath: string;
  path: Array<string | number>;
  value: string | number | boolean | null;
  offset: number;
}

const PARSE_OPTIONS = { allowTrailingComma: true, disallowComments: false };

/** Every scalar value in a JSON / JSONC document (comments and trailing commas allowed). */
export function listJsonLeaves(text: string): JsonLeaf[] | undefined {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, PARSE_OPTIONS);
  if (!root || errors.length > 0) return undefined;

  const leaves: JsonLeaf[] = [];
  const walk = (node: Node, path: Array<string | number>): void => {
    if (node.type === 'object') {
      for (const property of node.children ?? []) {
        const [keyNode, valueNode] = property.children ?? [];
        if (keyNode && valueNode) walk(valueNode, [...path, String(keyNode.value)]);
      }
    } else if (node.type === 'array') {
      (node.children ?? []).forEach((child, i) => walk(child, [...path, i]));
    } else {
      leaves.push({ keyPath: path.join(':'), path, value: node.value as JsonLeaf['value'], offset: node.offset });
    }
  };
  walk(root, []);
  return leaves;
}

/** Sets one value in place; everything else (comments, spacing, order) is left byte-identical. */
export function setJsonValue(text: string, path: Array<string | number>, value: unknown): string {
  const edits = modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } });
  return applyEdits(text, edits);
}
