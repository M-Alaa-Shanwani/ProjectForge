import { basename } from 'node:path';

export interface EnvEntry {
  key: string;
  value: string;
  line: number;
}

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*?)\s*$/;

export const isEnvFile = (relativePath: string): boolean => /^\.env(\..+)?$/i.test(basename(relativePath));

const unquote = (value: string): string => value.replace(/^(['"])(.*)\1$/, '$2');

export function listEnvEntries(text: string): EnvEntry[] {
  const entries: EnvEntry[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    if (/^\s*#/.test(line)) return;
    const m = LINE.exec(line);
    if (m) entries.push({ key: m[1]!, value: unquote(m[2]!), line: i + 1 });
  });
  return entries;
}

/** Replaces the value of one key, keeping quotes, spacing and line endings. */
export function setEnvValue(text: string, key: string, value: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^(\\s*(?:export\\s+)?${escaped}\\s*=\\s*)(['"]?)(.*?)\\2(\\s*)$`, 'm');
  return text.replace(re, (_m, head: string, quote: string, _old: string, tail: string) => `${head}${quote}${value}${quote}${tail}`);
}
