import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'jsonc-parser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSelfSignedPfx, pfxOpensWith } from '../src/config/certificates.js';
import { clone } from '../src/engine.js';

const OLD_CERT_PASS = '47bba040-9450-43d7-88bb-678aa15b61e6';
const OLD_ENC_PASS = 'GDbT2BzwGwId4IHe';
let root: string;
let source: string;

const put = (rel: string, content: string | Buffer): void => {
  mkdirSync(dirname(join(source, rel)), { recursive: true });
  writeFileSync(join(source, rel), content);
};
const read = (target: string, rel: string): string => readFileSync(join(target, rel), 'utf8');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'forge-config-'));
  source = join(root, 'Contoso');
  put('Contoso.sln', '');
  put(
    'src/Contoso.HttpApi.Host/appsettings.json',
    `{
  "App": {
    "SelfUrl": "https://localhost:44372",
    "AngularUrl": "http://localhost:4221",
    "CorsOrigins": "https://*.old-example.com,http://localhost:4221,https://contoso.old-example.com",
    "RedirectAllowedUrls": "http://localhost:4221,https://localhost:44372"
  },
  "ConnectionStrings": {
     "Default": "Server=135.181.184.147,50255;Database=Contosodb;User Id=Contosodb;Password=DummyPass1!;TrustServerCertificate=True"
     //"Default": "Server=DC,50250;Database=Contosodb;User Id=sa;Password=0"
  },
  "AuthServer": { "Authority": "https://localhost:44372", "CertificatePassPhrase": "${OLD_CERT_PASS}" },
  "StringEncryption": { "DefaultPassPhrase": "${OLD_ENC_PASS}" },
  "Settings": { "Abp.Mailing.Smtp.Password": "smtp-pass-1", "Abp.Mailing.Smtp.Port": 587 },
  "Payment": { "ApiKey": "live_abc123", "Enabled": true },
  "Redis": { "Configuration": "localhost:6379" },
  "IdentityDataSeed": { "AdminPassword": "1q2w3E*" },
}
//dotnet dev-certs https -v -ep openiddict.pfx -p ${OLD_CERT_PASS}
`,
  );
  put('src/Contoso.HttpApi.Host/Properties/launchSettings.json', '{ "iisSettings": { "iisExpress": { "applicationUrl": "https://localhost:44372", "sslPort": 44372 } } }\n');
  put('src/Contoso.HttpApi.Host/ContosoModule.cs', `// cert: AddProductionEncryptionAndSigningCertificate("openiddict.pfx", "${OLD_CERT_PASS}");\n`);
  put('src/Contoso.HttpApi.Host/openiddict.pfx', createSelfSignedPfx('Contoso', OLD_CERT_PASS));
  put('angular/src/environments/environment.ts', "const baseUrl = 'http://localhost:4221';\nexport const issuer = 'https://localhost:44372/';\n");
  put('angular/angular.json', '{ "projects": { "app": { "architect": { "serve": { "options": { "port": 4221 } } } } } }\n');
  put('.env', 'SMS_API_KEY=sk_live_999\nAPP_NAME=contoso\n');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = (extra: Record<string, unknown> = {}) => {
  const target = join(root, 'Nova');
  const result = clone({ source, target, newName: 'Nova', git: false, busyPorts: [44373, 4222], ...extra });
  return { target, ...result };
};
const host = (target: string) => read(target, 'src/Nova.HttpApi.Host/appsettings.json');

describe('config stage', () => {
  it('regenerates internal secrets and replaces them everywhere, consistently', () => {
    const { target, report } = run();
    const settings = parse(host(target));
    const newCertPass: string = settings.AuthServer.CertificatePassPhrase;

    expect(newCertPass).toMatch(/^[0-9a-f-]{36}$/);
    expect(newCertPass).not.toBe(OLD_CERT_PASS);
    expect(settings.StringEncryption.DefaultPassPhrase).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(settings.StringEncryption.DefaultPassPhrase).not.toBe(OLD_ENC_PASS);

    // The same new value in the comment and in code.
    expect(host(target)).toContain(`-p ${newCertPass}`);
    expect(read(target, 'src/Nova.HttpApi.Host/NovaModule.cs')).toContain(`"${newCertPass}"`);
    for (const file of ['src/Nova.HttpApi.Host/appsettings.json', 'src/Nova.HttpApi.Host/NovaModule.cs']) {
      expect(read(target, file)).not.toContain(OLD_CERT_PASS);
      expect(read(target, file)).not.toContain(OLD_ENC_PASS);
    }
    expect(report.configChanges.filter((c) => c.kind === 'secret')).toHaveLength(2);
    expect(JSON.stringify(report)).not.toContain(newCertPass); // never in clear text in the report
  });

  it('clears credentials of the old client and lists them', () => {
    const { target, report } = run();
    const settings = parse(host(target));

    expect(settings.Settings['Abp.Mailing.Smtp.Password']).toBe('');
    expect(settings.Payment.ApiKey).toBe('');
    expect(settings.Settings['Abp.Mailing.Smtp.Port']).toBe(587);
    expect(read(target, '.env')).toBe('SMS_API_KEY=\nAPP_NAME=nova\n');
    expect(settings.IdentityDataSeed.AdminPassword).toBe('1q2w3E*'); // dev default, reported only

    const credentials = report.configChanges.filter((c) => c.kind === 'credential').map((c) => c.location);
    expect(credentials.sort()).toEqual(['Payment:ApiKey', 'SMS_API_KEY', 'Settings:Abp.Mailing.Smtp.Password']);
  });

  it('keeps credentials with keepCredentials, still reporting them', () => {
    const { target, report } = run({ keepCredentials: true });
    expect(parse(host(target)).Payment.ApiKey).toBe('live_abc123');
    expect(report.configChanges.some((c) => c.kind === 'credential' && c.note?.includes('kept'))).toBe(true);
  });

  it('never points at the old remote database', () => {
    const { target } = run();
    const text = host(target);
    expect(parse(text).ConnectionStrings.Default).toBe('Server=localhost;Database=Novadb;TrustServerCertificate=True;Trusted_Connection=True');
    expect(text).not.toContain('135.181.184.147');
    expect(text).not.toContain('DummyPass1');
  });

  it('applies --db-server and --db-name', () => {
    const { target } = run({ dbServer: '.\\SQL2022', dbNames: [['Default', 'NovaMain']] });
    expect(parse(host(target)).ConnectionStrings.Default).toBe('Server=.\\SQL2022;Database=NovaMain;TrustServerCertificate=True;Trusted_Connection=True');
  });

  it('moves ports consistently and leaves service ports alone', () => {
    const { target, report } = run();
    const all = [host(target), read(target, 'src/Nova.HttpApi.Host/Properties/launchSettings.json'), read(target, 'angular/src/environments/environment.ts'), read(target, 'angular/angular.json')].join('\n');

    expect(all).not.toMatch(/44372|4221\b/);
    expect(all).toContain('localhost:44374'); // 44373 busy
    expect(all).toContain('"sslPort": 44374');
    expect(all).toContain('localhost:4223'); // 4222 busy
    expect(all).toContain('"port": 4223');
    expect(all).toContain('localhost:6379'); // Redis untouched
    expect(report.configChanges.filter((c) => c.kind === 'port').map((c) => [c.before, c.after])).toEqual([['4221', '4223'], ['44372', '44374']]);
  });

  it('keeps ports with keepPorts and honours explicit mappings', () => {
    expect(host(run({ keepPorts: true }).target)).toContain('localhost:44372');
    rmSync(join(root, 'Nova'), { recursive: true, force: true });
    expect(host(run({ ports: [[44372, 45000]] }).target)).toContain('localhost:45000');
  });

  it('maps domains', () => {
    const { target } = run({ domains: [['old-example.com', 'new-example.com']] });
    expect(parse(host(target)).App.CorsOrigins).toBe('https://*.new-example.com,http://localhost:4223,https://nova.new-example.com');
  });

  it('replaces the OpenIddict certificate with one that opens with the new passphrase', () => {
    const { target, report } = run();
    const newPass: string = parse(host(target)).AuthServer.CertificatePassPhrase;
    const pfx = readFileSync(join(target, 'src/Nova.HttpApi.Host/openiddict.pfx'));

    expect(pfxOpensWith(pfx, newPass)).toBe(true);
    expect(pfxOpensWith(pfx, OLD_CERT_PASS)).toBe(false);
    expect(report.configChanges.some((c) => c.kind === 'certificate')).toBe(true);
  }, 30_000);

  it('keeps JSON with comments valid and untouched outside the edited values', () => {
    const { target } = run();
    const text = host(target);
    expect(text).toContain('//"Default": "Server=DC,50250;Database=Novadb;User Id=sa;Password=0"');
    expect(text).toContain('"Enabled": true },');
    expect(parse(text)).toBeTruthy();
  });

  it('treats framework default passwords as development defaults, not credentials', () => {
    put('test/Contoso.ConsoleTestApp/appsettings.json', '{ "IdentityClients": { "Default": { "UserPassword": "1q2w3E*" } } }\n');
    const { target, report } = run();
    expect(read(target, 'test/Nova.ConsoleTestApp/appsettings.json')).toContain('"UserPassword": "1q2w3E*"');
    expect(report.configChanges.find((c) => c.location === 'IdentityClients:Default:UserPassword')?.kind).toBe('devDefault');
  });

  it('leaves content JSON and documentation alone', () => {
    put('angular/src/assets/design/tokens.json', '{ "heroes": [ { "token": "display-xl" } ], "apiKey": "demo-key-for-docs" }\n');
    put('docs/setup.md', 'Run the docs site on http://localhost:5173\n');
    put('angular/src/assets/i18n/en.json', '{ "Password": "Password" }\n');

    const { target, report } = run();
    expect(read(target, 'angular/src/assets/design/tokens.json')).toBe('{ "heroes": [ { "token": "display-xl" } ], "apiKey": "demo-key-for-docs" }\n');
    expect(read(target, 'docs/setup.md')).toContain('localhost:5173');
    expect(read(target, 'angular/src/assets/i18n/en.json')).toBe('{ "Password": "Password" }\n');
    expect(report.configChanges.some((c) => c.path.includes('assets'))).toBe(false);
  });

  it('reports the same config changes in a dry run', () => {
    const dry = run({ dryRun: true, reportDir: join(root, 'dry') });
    const real = run();
    const shape = (r: typeof dry.report) => r.configChanges.map((c) => [c.kind, c.path, c.location, c.before]);
    expect(shape(dry.report)).toEqual(shape(real.report));
  });
});
