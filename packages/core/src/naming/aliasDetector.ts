import { splitWords } from './nameForms.js';
import type { NameMap } from './nameMap.js';
import type { AliasSuggestion } from '../planning/types.js';

const IDENTIFIER = /[A-Za-z][A-Za-z0-9]{2,}/g;
const joinLower = (name: string): string => splitWords(name).join('').toLowerCase();

/**
 * Collects words that look like a misspelling of the old name (edit distance 1, e.g. "Acne" for
 * "Acme") so the user can add them as aliases. Feed it every source text file and path.
 */
export class AliasDetector {
  private readonly target: string;
  private readonly wordCount: number;
  private readonly known: Set<string>;
  private readonly hits = new Map<string, { count: number; example: string }>();

  constructor(private readonly map: NameMap) {
    this.target = joinLower(map.oldName);
    this.wordCount = splitWords(map.oldName).length;
    this.known = new Set([map.oldName, map.newName, ...map.aliases].map(joinLower));
  }

  observe(relativePath: string, text: string): void {
    if (this.target.length < 3) return; // too short to guess typos reliably

    for (const token of text.matchAll(IDENTIFIER)) {
      const value = token[0];
      if (value.length < this.target.length - 1 || value[0]!.toLowerCase() !== this.target[0]) continue;
      const words = splitWords(value);
      for (let i = 0; i + this.wordCount <= words.length; i++) {
        this.consider(words.slice(i, i + this.wordCount).join('').toLowerCase(), relativePath);
      }
    }

    for (const segment of relativePath.split(/[\\/]/)) {
      const words = splitWords(segment);
      for (let i = 0; i + this.wordCount <= words.length; i++) {
        this.consider(words.slice(i, i + this.wordCount).join('').toLowerCase(), relativePath);
      }
    }
  }

  get suggestions(): AliasSuggestion[] {
    return [...this.hits.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([word, h]) => ({ word, occurrences: h.count, exampleFile: h.example }));
  }

  private consider(candidate: string, path: string): void {
    if (Math.abs(candidate.length - this.target.length) > 1 || this.known.has(candidate)) return;
    // For 3-char names (e.g. "Car"), only surface superstring partial matches (e.g. "Cart", "Card").
    if (this.target.length === 3 && !candidate.startsWith(this.target)) return;
    if (levenshtein(candidate, this.target) !== 1) return;
    if (this.map.matchesEnglish(candidate)) return; // "acmeh" holds the name, so it is replaced anyway
    const hit = this.hits.get(candidate);
    this.hits.set(candidate, hit ? { count: hit.count + 1, example: hit.example } : { count: 1, example: path });
  }
}

export function levenshtein(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  let current = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + cost);
    }
    [previous, current] = [current, previous];
  }
  return previous[b.length]!;
}
