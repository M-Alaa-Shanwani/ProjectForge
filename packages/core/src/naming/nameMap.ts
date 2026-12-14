import { buildNameForms, NAME_FORM_KINDS } from './nameForms.js';

export interface NameMapOptions {
  oldName: string;
  newName: string;
  aliases?: readonly string[];
  oldArabicName?: string;
  newArabicName?: string;
  /** Only replace the name as a whole word (for short or common names like "App"). */
  wholeWord?: boolean;
}

export interface ReplaceResult {
  text: string;
  count: number;
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isAlnum = (value: string): boolean => /^[\p{L}\p{N}]+$/u.test(value);
const hasLetters = (value: string): boolean => /\p{L}/u.test(value);

/** The latin1 view of a string's UTF-8 bytes: one char per byte (see FileContent). */
export const toLatin1View = (value: string): string => Buffer.from(value, 'utf8').toString('latin1');

/**
 * Maps every form of the old project name (and its aliases) to the matching form of the new name and
 * applies it in a single pass, so a replacement is never matched again (Shop → ShopPro stays ShopPro).
 * English forms match case-insensitively and carry the case of each match over; Arabic names are
 * replaced ordinally in a separate pass so case folding never touches non-ASCII text.
 */
export class NameMap {
  readonly oldName: string;
  readonly newName: string;
  readonly aliases: readonly string[];
  readonly oldArabicName?: string;
  readonly newArabicName?: string;
  readonly wholeWord: boolean;

  /** Exact old form → new form, for previews and reports. */
  readonly pairs = new Map<string, string>();

  /** Occurrences per matched spelling since construction (e.g. "Acme" → 6985). */
  readonly matchCounts = new Map<string, number>();

  /** Words where a non-whole-word match sat inside a lowercase run (e.g. "Car" inside "Cart"). */
  readonly partialMatches = new Map<string, number>();

  private readonly byFold = new Map<string, string>();
  private readonly english: RegExp;
  private readonly newCamel: string;
  private readonly newLower: string;
  private readonly newUpper: string;
  private readonly newForms: Record<ReturnType<typeof buildNameForms> extends infer R ? keyof R : never, string>;
  private readonly arabicUnicode: Array<[string, string]> = [];
  private readonly arabicLatin1: Array<[string, string]> = [];

  constructor(options: NameMapOptions) {
    this.oldName = options.oldName.trim();
    this.newName = options.newName.trim();
    this.wholeWord = !!options.wholeWord;
    if (!this.oldName || !this.newName) throw new Error('Old and new names are required.');

    const seen = new Set<string>();
    this.aliases = (options.aliases ?? [])
      .map((a) => a.trim())
      .filter((a) => a && !seen.has(a.toLowerCase()) && seen.add(a.toLowerCase()));

    const newForms = buildNameForms(this.newName);
    this.newForms = newForms;
    this.newCamel = newForms.camel;
    this.newLower = newForms.lower;
    this.newUpper = newForms.upper;

    for (const source of [this.oldName, ...this.aliases]) {
      const oldForms = buildNameForms(source);
      for (const kind of NAME_FORM_KINDS) {
        const oldForm = oldForms[kind];
        if (!this.pairs.has(oldForm)) this.pairs.set(oldForm, newForms[kind]);
        // First registration wins (asGiven first), so "AcMe" maps to the new name as given.
        if (!this.byFold.has(oldForm.toLowerCase())) this.byFold.set(oldForm.toLowerCase(), newForms[kind]);
      }
    }

    const alternatives = [...new Set([...this.pairs.keys()].map((k) => k.toLowerCase()))]
      .sort((a, b) => b.length - a.length || a.localeCompare(b))
      .map(escapeRegex);
    const core = `(?:${alternatives.join('|')})`;
    const pattern = options.wholeWord ? `(?<![\\p{L}\\p{N}_])${core}(?![\\p{L}\\p{N}_])` : core;
    this.english = new RegExp(pattern, options.wholeWord ? 'giu' : 'gi');

    if (options.oldArabicName?.trim() && options.newArabicName?.trim()) {
      this.oldArabicName = options.oldArabicName.trim();
      this.newArabicName = options.newArabicName.trim();
      this.arabicUnicode.push([this.oldArabicName, this.newArabicName]);
      this.arabicLatin1.push([toLatin1View(this.oldArabicName), toLatin1View(this.newArabicName)]);
    }
  }

  /** True when the English name or an alias would be replaced in this text; counts nothing. */
  matchesEnglish(text: string): boolean {
    return text.search(this.english) >= 0;
  }

  /** Replace in normal text (paths, UTF-16 files). */
  replace(text: string): ReplaceResult {
    return this.apply(text, this.arabicUnicode);
  }

  /** Replace in the latin1 view of UTF-8 bytes. */
  replaceInLatin1View(latin1Text: string): ReplaceResult {
    return this.apply(latin1Text, this.arabicLatin1);
  }

  /** Maps each segment of a relative path; separators are preserved. */
  mapPath(relativePath: string): ReplaceResult {
    let count = 0;
    const text = relativePath
      .split(/([\\/])/)
      .map((part) => {
        if (part === '/' || part === '\\') return part;
        const r = this.replace(part);
        count += r.count;
        return r.text;
      })
      .join('');
    return { text, count };
  }

  private apply(text: string, arabic: Array<[string, string]>): ReplaceResult {
    let count = 0;
    let result = text.replace(this.english, (match: string, offset: number) => {
      count++;
      this.matchCounts.set(match, (this.matchCounts.get(match) ?? 0) + 1);
      if (!this.wholeWord && isAlnum(match)) {
        const prev = offset > 0 ? text.charAt(offset - 1) : '';
        const next = text.charAt(offset + match.length);
        const embeddedBefore = /^[a-z]$/.test(prev);
        const embeddedAfter = /^[a-z]$/.test(next) && match.length <= 4;
        if (embeddedBefore || embeddedAfter) {
          let start = offset;
          while (start > 0 && /[A-Za-z0-9]/.test(text.charAt(start - 1))) start--;
          let end = offset + match.length;
          while (end < text.length && /[A-Za-z0-9]/.test(text.charAt(end))) end++;
          const full = text.slice(start, end);
          if (full.length > match.length && full.length <= 40) {
            this.partialMatches.set(full, (this.partialMatches.get(full) ?? 0) + 1);
          }
        }
      }
      return this.mapMatch(match, text.charAt(offset + match.length));
    });

    for (const [oldValue, newValue] of arabic) {
      const parts = result.split(oldValue);
      if (parts.length > 1) {
        count += parts.length - 1;
        const label = this.oldArabicName ?? oldValue;
        this.matchCounts.set(label, (this.matchCounts.get(label) ?? 0) + parts.length - 1);
        result = parts.join(newValue);
      }
    }
    return { text: result, count };
  }

  private mapMatch(match: string, next: string): string {
    // Forms with separators (my-shop, MY_SHOP, My Shop) are unambiguous: use the paired form.
    if (!isAlnum(match)) {
      const exact = this.pairs.get(match);
      if (exact) return exact;
      const folded = this.byFold.get(match.toLowerCase())!;
      if (hasLetters(match) && match === match.toUpperCase()) return folded.toUpperCase();
      return folded;
    }

    if (hasLetters(match) && match === match.toLowerCase()) {
      // "shopService" starts a camelCase identifier; "shop.com" / "shopdb" stays lowercase.
      return next && next !== next.toLowerCase() && next === next.toUpperCase() ? this.newCamel : this.newLower;
    }
    if (hasLetters(match) && match === match.toUpperCase()) return this.newUpper;

    return this.pairs.get(match) ?? this.byFold.get(match.toLowerCase()) ?? this.newForms.pascal;
  }
}
