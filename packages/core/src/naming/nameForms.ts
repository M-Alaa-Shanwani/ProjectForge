/** The spelling variants a project name takes across code, config, URLs and assets. */
export type NameFormKind =
  | 'asGiven'
  | 'pascal'
  | 'camel'
  | 'lower'
  | 'upper'
  | 'kebab'
  | 'snake'
  | 'screamingSnake'
  | 'dot'
  | 'title';

/** Registration order matters: structured forms precede asGiven so kebab/snake oldNames still map cleanly. */
export const NAME_FORM_KINDS: readonly NameFormKind[] = [
  'pascal', 'camel', 'lower', 'upper', 'kebab', 'snake', 'screamingSnake', 'dot', 'title', 'asGiven',
];

const NON_ALPHANUMERIC = /[^\p{L}\p{N}]+/u;
// Acronym runs (XML in XMLParser), capitalised words, lowercase runs, digit runs, other letters (Arabic).
const WORD_PART = /\p{Lu}+(?=\p{Lu}\p{Ll})|\p{Lu}?\p{Ll}+|\p{Lu}+|\p{N}+|\p{L}+/gu;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** "ProjectForge", "project-forge", "Project Forge", "XMLParser" → words. */
export function splitWords(name: string): string[] {
  const words: string[] = [];
  for (const chunk of name.split(NON_ALPHANUMERIC)) {
    if (!chunk) continue;
    for (const match of chunk.matchAll(WORD_PART)) words.push(match[0]);
  }
  return words;
}

const cap = (word: string): string => (word ? word[0]!.toUpperCase() + word.slice(1).toLowerCase() : word);

/** Every form of a name. Kinds that collapse to the same text are still listed. */
export function buildNameForms(name: string): Record<NameFormKind, string> {
  const words = splitWords(name);
  if (words.length === 0) throw new Error(`'${name}' does not contain any letters or digits.`);
  const lower = words.map((w) => w.toLowerCase());

  return {
    asGiven: name,
    pascal: words.map(cap).join(''),
    camel: lower[0]! + words.slice(1).map(cap).join(''),
    lower: lower.join(''),
    upper: lower.join('').toUpperCase(),
    kebab: lower.join('-'),
    snake: lower.join('_'),
    screamingSnake: lower.join('_').toUpperCase(),
    dot: lower.join('.'),
    title: words.map(cap).join(' '),
  };
}

/** True when the name can be used as an identifier segment in C#, TS, Java… */
export const isIdentifier = (name: string): boolean => IDENTIFIER.test(name);
