/**
 * Keys of the old client written in code, pages or documents. The config stage only reads config files;
 * this looks at every text file, reports a masked value and never edits: a key in code may be needed to run.
 * Distinct formats only, because guessing by randomness drowns the real ones.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { mask } from '../config/secretRules.js';
import { FileContent } from '../files/fileContent.js';
import { PathFilter } from '../files/pathFilter.js';

export type KeyKind =
  | 'privateKey'
  | 'serviceAccount'
  | 'google'
  | 'googleOAuth'
  | 'firebaseServer'
  | 'aws'
  | 'stripe'
  | 'github'
  | 'slack'
  | 'sendgrid'
  | 'jwt';

export interface KeyFinding {
  path: string;
  line: number;
  kind: KeyKind;
  masked: string;
}

const FORMATS: Array<[KeyKind, RegExp]> = [
  ['google', /(?<![\w-])AIza[\w-]{35}(?![\w-])/g],
  ['googleOAuth', /(?<![\w-])GOCSPX-[\w-]{28}(?![\w-])/g],
  ['firebaseServer', /(?<![\w-])AAAA[\w-]{7}:[\w-]{120,180}(?![\w-])/g],
  ['aws', /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g],
  ['stripe', /(?<![\w-])(?:sk|rk)_live_[0-9A-Za-z]{20,}/g],
  ['github', /(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/g],
  ['slack', /(?<![\w-])xox[abprs]-[0-9A-Za-z-]{20,}|hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{20,}/g],
  ['sendgrid', /(?<![\w-])SG\.[\w-]{22}\.[\w-]{43}(?![\w-])/g],
  ['jwt', /(?<![\w-])eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}/g],
];
/** A key body must follow: the bare header is how libraries look for one. "\n" may be written out in JSON. */
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?:\\r|\\n|\s)*(?:[\w-]+: [^\n\\]*(?:\\r|\\n|\s)+)*[A-Za-z0-9+/=]{40,}/g;
const SERVICE_ACCOUNT = /"type"\s*:\s*"service_account"/;

const SKIPPED_FILE = /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|.*\.min\.(?:js|css)|.*\.map)$/i;
const VENDOR_FOLDER = /(^|[\\/])(wwwroot[\\/]libs?|node_modules|bower_components|vendor)[\\/]/i;
const PLACEHOLDER = /example|placeholder|your[-_]?|dummy|sample|xxxx|\*\*\*|1234567890|abcdefghij/i;
/** The token every JWT tutorial shows. */
const KNOWN_SAMPLE = /SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c|TJVA95OrM7E2cBab30RMHrHDcEfxjoYZgeFONFh7HgQ/;
const MAX_PER_FILE = 20;

const isPlaceholder = (value: string): boolean => PLACEHOLDER.test(value) || KNOWN_SAMPLE.test(value) || new Set(value.slice(4)).size < 8;

export function scanKeys(path: string, text: string): KeyFinding[] {
  if (SKIPPED_FILE.test(basename(path)) || VENDOR_FOLDER.test(path)) return [];
  const found: Array<KeyFinding & { index: number }> = [];
  const lineAt = (index: number): number => {
    let line = 1;
    for (let i = text.indexOf('\n'); i >= 0 && i < index; i = text.indexOf('\n', i + 1)) line++;
    return line;
  };
  const serviceAccount = SERVICE_ACCOUNT.test(text);
  for (const m of text.matchAll(PRIVATE_KEY)) {
    const body = /[A-Za-z0-9+/=]{40,}$/.exec(m[0])![0];
    if (isPlaceholder(body)) continue;
    found.push({ path, line: lineAt(m.index), kind: serviceAccount ? 'serviceAccount' : 'privateKey', masked: '***', index: m.index });
  }
  for (const [kind, pattern] of FORMATS) {
    for (const m of text.matchAll(pattern)) {
      if (isPlaceholder(m[0])) continue;
      found.push({ path, line: lineAt(m.index), kind, masked: mask(m[0]), index: m.index });
      if (found.length >= MAX_PER_FILE) break;
    }
  }
  return found
    .sort((a, b) => a.index - b.index)
    .slice(0, MAX_PER_FILE)
    .map(({ path: p, line, kind, masked }) => ({ path: p, line, kind, masked }));
}

/** Text taken from the project (build output, context lines) without the keys it may show. */
export function redactKeys(text: string): string {
  let out = text.replace(PRIVATE_KEY, '***');
  for (const [, pattern] of FORMATS) out = out.replace(pattern, (m) => mask(m));
  return out;
}

/** Key scan of a folder on disk. */
export function scanFolderKeys(root: string, filter = new PathFilter()): KeyFinding[] {
  const found: KeyFinding[] = [];
  const walk = (rel: string): void => {
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel ? join(rel, entry.name) : entry.name;
      if ((!rel && entry.name === '.forge') || filter.isExcluded(path, entry.isDirectory())) continue;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && !SKIPPED_FILE.test(entry.name) && !VENDOR_FOLDER.test(path)) {
        try {
          const content = FileContent.fromBytes(readFileSync(join(root, path)));
          if (!content.isBinary) found.push(...scanKeys(path, content.text));
        } catch {
          /* unreadable files are reported by the clone */
        }
      }
    }
  };
  walk('');
  return found;
}
