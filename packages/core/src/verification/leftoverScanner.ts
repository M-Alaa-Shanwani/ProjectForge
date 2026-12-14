import { buildNameForms } from '../naming/nameForms.js';
import { NameMap, toLatin1View } from '../naming/nameMap.js';
import type { Leftover } from '../planning/types.js';

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fromLatin1View = (value: string): string => Buffer.from(value, 'latin1').toString('utf8');

/**
 * Finds any remaining trace of the old project (old name forms, aliases, Arabic name) in text and paths,
 * case-insensitively. Runs on the planned output (dry run) and on the written target (real run).
 */
export class LeftoverScanner {
  private readonly english: RegExp;
  private readonly arabic?: string;
  private readonly arabicLatin1?: string;

  constructor(map: NameMap) {
    const words = [map.oldName, ...map.aliases]
      .flatMap((n) => Object.values(buildNameForms(n)))
      .map((w) => w.toLowerCase());
    const alternatives = [...new Set(words)].sort((a, b) => b.length - a.length).map(escapeRegex);
    this.english = new RegExp(alternatives.join('|'), 'gi');
    if (map.oldArabicName) {
      this.arabic = map.oldArabicName;
      this.arabicLatin1 = toLatin1View(map.oldArabicName);
    }
  }

  pathHasLeftover(relativePath: string): boolean {
    this.english.lastIndex = 0;
    return this.english.test(relativePath) || (!!this.arabic && relativePath.includes(this.arabic));
  }

  /** True when any old name is present in the latin1 view of raw bytes (used for binary files). */
  bytesHaveLeftover(latin1Text: string): boolean {
    this.english.lastIndex = 0;
    return this.english.test(latin1Text) || (!!this.arabicLatin1 && latin1Text.includes(this.arabicLatin1));
  }

  /** @param isLatin1View true when `text` is the latin1 view of UTF-8 bytes. */
  scan(relativePath: string, text: string, isLatin1View: boolean, max = 20): Leftover[] {
    const found: Leftover[] = [];
    const arabic = isLatin1View ? this.arabicLatin1 : this.arabic;
    const show = (value: string): string => (isLatin1View ? fromLatin1View(value) : value);
    const lines = text.split('\n');

    for (let i = 0; i < lines.length && found.length < max; i++) {
      const line = lines[i]!.replace(/\r$/, '');
      for (const m of line.matchAll(this.english)) {
        found.push({ path: relativePath, line: i + 1, match: show(m[0]), context: show(snippet(line, m.index ?? 0)) });
        if (found.length >= max) return found;
      }
      if (arabic) {
        const idx = line.indexOf(arabic);
        if (idx >= 0) found.push({ path: relativePath, line: i + 1, match: show(arabic), context: show(snippet(line, idx)) });
      }
    }
    return found;
  }
}

function snippet(line: string, index: number): string {
  const start = Math.max(0, index - 40);
  return line.slice(start, start + 120).trim();
}
