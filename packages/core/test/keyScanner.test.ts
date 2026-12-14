import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clone, verifyFolder } from '../src/engine.js';
import { redactKeys, scanKeys } from '../src/verification/keyScanner.js';

// Built at run time, so that no scanner takes this file for a leak.
const body = 'Zq8Rw2Lk7Vb4Nc9Xt3Hy6Jm1Pd5Fs0GaQeUiOoTr';
const pem = `-----BEGIN ${'PRIVATE'} KEY-----`;
const samples = {
  google: 'AIza' + body.slice(0, 35),
  googleOAuth: 'GOCSPX' + '-' + body.slice(0, 28),
  aws: 'AKIA' + 'Q7RW2LK9VB4NC8XT',
  stripe: 'sk_' + 'live_' + body.slice(0, 24),
  github: 'ghp' + '_' + body.slice(0, 36),
  slack: 'xoxb' + '-' + body.slice(0, 30),
  sendgrid: `SG.${body.slice(0, 22)}.${(body + body).slice(0, 43)}`,
  jwt: ['eyJ' + body.slice(0, 20), 'eyJ' + body.slice(3, 30), body.slice(0, 30)].join('.'),
};

describe('scanKeys', () => {
  it.each(Object.entries(samples))('finds a %s key and masks it', (kind, value) => {
    const found = scanKeys('a.ts', `line one\nconst key = "${value}";\n`);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind, line: 2, path: 'a.ts' });
    expect(JSON.stringify(found)).not.toContain(value);
    expect(redactKeys(`x ${value} y`)).not.toContain(value);
  });

  it('finds private keys and service accounts once', () => {
    expect(scanKeys('k.pem', `${pem}\n${body}${body}\n`)).toMatchObject([{ kind: 'privateKey', line: 1, masked: '***' }]);
    const json = `{\n "type": "service_account",\n "private_key": "${pem}\\n${body}${body}\\n"\n}`;
    expect(scanKeys('sa.json', json)).toMatchObject([{ kind: 'serviceAccount', line: 3 }]);
  });

  it('leaves placeholders, public certificates, bare headers and vendor files', () => {
    const clean = [
      'AKIAIOSFODNN7EXAMPLE',
      'AIza' + 'x'.repeat(35),
      'sk_' + 'test_' + body,
      `-----BEGIN CERTIFICATE-----\n${body}${body}`,
      `const header = '${pem}';`,
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    ];
    for (const text of clean) expect(scanKeys('a.ts', text)).toEqual([]);
    expect(scanKeys('a.min.js', samples.google)).toEqual([]);
    expect(scanKeys('src/wwwroot/libs/x/x.js', samples.google)).toEqual([]);
    expect(scanKeys('package-lock.json', samples.google)).toEqual([]);
  });
});

describe('keys in a run', () => {
  it('lists them in dry run and clone, edits nothing and writes no value to a report', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forge-keys-'));
    try {
      const source = join(root, 'Acme');
      const put = (rel: string, text: string): void => {
        mkdirSync(dirname(join(source, rel)), { recursive: true });
        writeFileSync(join(source, rel), text);
      };
      put('Acme/map.ts', `// Acme\nconst k = '${samples.google}';\n`);
      put('docs/ar.html', `<p>نوفا</p><script src="x?key=${samples.google}"></script>`);
      put('key.txt', `${pem}\n${body}${body}\n`);
      const target = join(root, 'out');
      const dry = clone({ source, newName: 'Nova', oldName: 'Acme', dryRun: true, reportDir: join(root, 'dry') });
      const real = clone({ source, target, newName: 'Nova', oldName: 'Acme', git: false });
      const list = (r: typeof real) => r.report.keys!.map((k) => [k.path.replace(/\\/g, '/'), k.line, k.kind]);
      expect(list(real)).toEqual([
        ['Nova/map.ts', 2, 'google'],
        ['docs/ar.html', 1, 'google'],
        ['key.txt', 1, 'privateKey'],
      ]);
      expect(list(dry)).toEqual(list(real));
      expect(real.report.exitCode).toBe(0);
      expect(readFileSync(join(target, 'Nova/map.ts'), 'utf8')).toContain(samples.google);
      for (const file of Object.values(real.reportFiles!)) {
        expect(readFileSync(file, 'utf8')).not.toContain(samples.google);
        expect(readFileSync(file, 'utf8')).not.toContain(body);
      }
      expect((await verifyFolder({ root: source, reportDir: join(root, 'v') })).report.keys).toHaveLength(3);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
