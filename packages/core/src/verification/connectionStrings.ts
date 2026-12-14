import { basename, extname } from 'node:path';
import type { ConnectionStringFinding } from '../planning/types.js';

const CONFIG_EXTENSIONS = new Set(['.json', '.config', '.xml', '.env', '.yml', '.yaml', '.properties', '.ini', '.toml']);
const SQL_STYLE = /(Server|Data Source|Host|Address)\s*=.*?(Database|Initial Catalog)\s*=/i;
const URI_STYLE = /\b(mongodb(\+srv)?|postgres(ql)?|mysql|redis|amqp):\/\//i;
const SECRET = /(Password|Pwd)\s*=\s*[^;"]*/gi;
const URI_PASSWORD = /(:\/\/[^:/@\s]+):[^@/\s]+@/g;

export function isConfigFile(relativePath: string): boolean {
  const name = basename(relativePath);
  return CONFIG_EXTENSIONS.has(extname(name).toLowerCase()) || name.toLowerCase().startsWith('.env');
}

/**
 * Lists connection strings in a configuration file so they are never carried into a new project
 * unnoticed. Passwords are masked. (Rewriting them is feature 002.)
 */
export function findConnectionStrings(relativePath: string, text: string): ConnectionStringFinding[] {
  const findings: ConnectionStringFinding[] = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/\r$/, '');
    if (line.trimStart().startsWith('//')) return;
    if (!SQL_STYLE.test(line) && !URI_STYLE.test(line)) return;

    let masked = line.trim().replace(SECRET, (_m, key: string) => `${key}=***`).replace(URI_PASSWORD, '$1:***@');
    if (masked.length > 200) masked = masked.slice(0, 200) + '…';
    findings.push({ path: relativePath, line: index + 1, masked });
  });
  return findings;
}
