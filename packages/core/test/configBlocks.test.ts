import { describe, expect, it } from 'vitest';
import { createSelfSignedPfx, pfxOpensWith } from '../src/config/certificates.js';
import { isLocalServer, rewriteConnectionString } from '../src/config/dbConnections.js';
import { listEnvEntries, setEnvValue } from '../src/config/envConfig.js';
import { listJsonLeaves, setJsonValue } from '../src/config/jsonConfig.js';
import { applyPorts, choosePorts, collectPorts } from '../src/config/ports.js';
import { classifySecret, generateLike, isReplaceableEverywhere, mask } from '../src/config/secretRules.js';

describe('secretRules', () => {
  it.each([
    ['AuthServer:CertificatePassPhrase', 'internal'],
    ['StringEncryption:DefaultPassPhrase', 'internal'],
    ['GuestCheckout:TrackingTokenSecret', 'internal'],
    ['OpenIddict:Applications:Acme_Swagger:ClientSecret', 'internal'],
    ['Jwt:SigningKey', 'internal'],
    ['Settings:Abp.Mailing.Smtp.Password', 'credential'],
    ['GuestCheckout:TurnstileSecretKey', 'credential'],
    ['Payment:ApiKey', 'credential'],
    ['Sadad:MerchantId', 'credential'],
    ['Firebase:PrivateKey', 'credential'],
    ['IdentityDataSeed:AdminPassword', 'devDefault'],
    ['ConnectionStrings:Default', undefined],
    ['App:SelfUrl', undefined],
    ['Bot:ApiToken', 'credential'],
    ['Abp:Identity:Password:RequiredLength', undefined],
    ['AuthServer:AccessTokenLifetime', undefined],
    // A bare "token" key is a credential by name; content JSON is protected by the file filter instead.
    ['Telegram:Token', 'credential'],
    ['Api:ApiKeyHeaderName', undefined],
    ['App:SwaggerClientId', undefined],
  ])('%s → %s', (key, kind) => expect(classifySecret(key)).toBe(kind));

  it('generates values of the same shape', () => {
    const guid = generateLike('47bba040-9450-43d7-88bb-678aa15b61e6');
    expect(guid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(guid).not.toBe('47bba040-9450-43d7-88bb-678aa15b61e6');
    expect(generateLike('GDbT2BzwGwId4IHe')).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(generateLike('short')).toHaveLength(16);
  });

  it('only replaces distinctive values everywhere', () => {
    expect(isReplaceableEverywhere('GDbT2BzwGwId4IHe')).toBe(true);
    expect(isReplaceableEverywhere('1q2w3E*')).toBe(false);
    expect(isReplaceableEverywhere('12345678')).toBe(false);
    expect(isReplaceableEverywhere('true')).toBe(false);
  });

  it('masks values', () => {
    expect(mask('47bba040-9450-43d7-88bb-678aa15b61e6')).toBe('47bb…61e6');
    expect(mask('abc')).toBe('***');
    expect(mask('')).toBe('(empty)');
  });
});

describe('jsonConfig', () => {
  const appsettings = `{
  "ConnectionStrings": {
     "Default": "Server=.;Database=A"
     //"Default": "Server=old"
  },
  "AuthServer": { "CertificatePassPhrase": "47bba040-9450-43d7-88bb-678aa15b61e6", },
  "List": [ "a", 2 ]
}
//dotnet dev-certs https -p 47bba040-9450-43d7-88bb-678aa15b61e6
`;

  it('lists leaves with ASP.NET-style key paths despite comments and trailing commas', () => {
    const leaves = listJsonLeaves(appsettings)!;
    expect(leaves.map((l) => l.keyPath)).toEqual(['ConnectionStrings:Default', 'AuthServer:CertificatePassPhrase', 'List:0', 'List:1']);
  });

  it('edits one value and leaves every other byte alone', () => {
    const edited = setJsonValue(appsettings, ['AuthServer', 'CertificatePassPhrase'], 'NEW');
    expect(edited).toBe(appsettings.replace('"47bba040-9450-43d7-88bb-678aa15b61e6", }', '"NEW", }'));
  });

  it('returns undefined for invalid JSON', () => expect(listJsonLeaves('{ "a": ')).toBeUndefined());
});

describe('envConfig', () => {
  it('reads and edits .env values keeping quotes', () => {
    const text = '# comment\nSMTP_PASSWORD="x1"\r\nexport API_KEY=live_123\nNAME=app\n';
    expect(listEnvEntries(text).map((e) => [e.key, e.value])).toEqual([['SMTP_PASSWORD', 'x1'], ['API_KEY', 'live_123'], ['NAME', 'app']]);
    expect(setEnvValue(setEnvValue(text, 'SMTP_PASSWORD', ''), 'API_KEY', '')).toBe('# comment\nSMTP_PASSWORD=""\r\nexport API_KEY=\nNAME=app\n');
  });
});

describe('dbConnections', () => {
  it.each(['.', '.\\SQL2022', '(local)', 'localhost,1433', '127.0.0.1', '(localdb)\\MSSQLLocalDB', 'tcp:localhost'])('%s is local', (s) =>
    expect(isLocalServer(s)).toBe(true));
  it.each(['135.181.184.147,50255', 'DC,50250', 'db.client.com'])('%s is remote', (s) => expect(isLocalServer(s)).toBe(false));

  it('keeps local connection strings', () => {
    const value = 'Server=.\\SQL2022;Database=Novadb;Trusted_Connection=True;TrustServerCertificate=true';
    expect(rewriteConnectionString(value)).toEqual({ value, changed: false, reason: undefined });
  });

  it('points remote servers at localhost and drops credentials', () => {
    const r = rewriteConnectionString('Server=198.51.100.42,50255;Database=Novadb;User Id=Acmesvc;Password=DummyPass1!;TrustServerCertificate=True');
    expect(r.value).toBe('Server=localhost;Database=Novadb;TrustServerCertificate=True;Trusted_Connection=True');
    expect(r.changed).toBe(true);
    expect(r.reason).toContain('198.51.100.42');
  });

  it('applies server and database overrides', () => {
    const r = rewriteConnectionString('Server=.;Database=Novadb;Trusted_Connection=True;', { server: '.\\SQL2022', database: 'NovaMain' });
    expect(r.value).toBe('Server=.\\SQL2022;Database=NovaMain;Trusted_Connection=True;');
  });

  it('rewrites remote URI connection strings', () => {
    expect(rewriteConnectionString('mongodb://user:pw@cluster0.mongodb.net/shop?retryWrites=true').value).toBe('mongodb://localhost/shop?retryWrites=true');
    expect(rewriteConnectionString('redis://localhost:6379').changed).toBe(false);
  });

  it('does not append Trusted_Connection=True to Postgres/MySQL key-value strings', () => {
    const r = rewriteConnectionString('Host=db.prod.example.com;Port=5432;Database=app;Username=admin;Password=secret;');
    expect(r.value).toBe('Host=localhost;Port=5432;Database=app;');
    expect(r.value).not.toContain('Trusted_Connection');
  });
});

describe('ports', () => {
  const text = '"applicationUrl": "https://localhost:44372", "sslPort": 44372, "port": 4221, url: http://localhost:4221/, x:44372';

  it('collects host:port URLs and port settings', () => expect(collectPorts(text).sort()).toEqual([4221, 44372]));

  it('chooses free ports above the old ones', () => {
    const map = choosePorts([44372, 4221], new Set([44373, 4222]));
    expect(map.get(44372)).toBe(44374);
    expect(map.get(4221)).toBe(4223);
  });

  it('honours overrides', () => expect(choosePorts([4221], new Set(), new Map([[4221, 5000]])).get(4221)).toBe(5000));

  it('applies the map to URLs and settings only', () => {
    const result = applyPorts(text, new Map([[44372, 44380], [4221, 4230]]));
    expect(result.text).toBe('"applicationUrl": "https://localhost:44380", "sslPort": 44380, "port": 4230, url: http://localhost:4230/, x:44372');
    expect(result.count).toBe(4);
  });
});

describe('certificates', () => {
  it('creates a pfx that opens only with its passphrase', () => {
    const pfx = createSelfSignedPfx('Nova', 'new-pass-123');
    expect(pfxOpensWith(pfx, 'new-pass-123')).toBe(true);
    expect(pfxOpensWith(pfx, 'wrong')).toBe(false);
  }, 30_000);
});
