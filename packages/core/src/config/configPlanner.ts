import { basename, extname } from 'node:path';
import { toLatin1View } from '../naming/nameMap.js';
import { createSelfSignedPfx } from './certificates.js';
import { looksLikeConnectionString, rewriteConnectionString } from './dbConnections.js';
import { isEnvFile, listEnvEntries, setEnvValue } from './envConfig.js';
import { listJsonLeaves, setJsonValue } from './jsonConfig.js';
import { applyPorts, choosePorts, collectPorts, listeningPorts } from './ports.js';
import { classifySecret, generateLike, isKnownDevDefault, isReplaceableEverywhere, mask } from './secretRules.js';

export type ConfigChangeKind = 'secret' | 'credential' | 'devDefault' | 'connectionString' | 'port' | 'domain' | 'certificate';

export interface ConfigChange {
  path: string;
  /** Key path, line or "everywhere". */
  location: string;
  kind: ConfigChangeKind;
  before: string;
  after: string;
  note?: string;
}

export interface ConfigOptions {
  newName: string;
  keepSecrets?: boolean;
  keepCredentials?: boolean;
  keepPorts?: boolean;
  portOverrides?: ReadonlyMap<number, number>;
  /** old domain → new domain */
  domains?: ReadonlyArray<readonly [string, string]>;
  dbServer?: string;
  /** connection-string key (e.g. "Default") → database name */
  dbNames?: ReadonlyMap<string, string>;
  /** Ports in use on this machine; defaults to netstat. Injected by tests. */
  busyPorts?: ReadonlySet<number>;
}

export interface TransformResult {
  text: string;
  count: number;
}

/** Service ports that belong to databases/brokers, not to the project: never moved. */
const SERVICE_PORTS = new Set([1433, 1434, 1521, 3306, 5432, 6379, 6380, 27017, 5672, 15672, 9200, 9300, 11211, 2181, 9092, 8500, 1025, 8025]);

/** Application configuration files by name: the only JSON files searched for secrets and credentials. */
const APP_CONFIG_JSON = /^(appsettings[^/\\]*|[^/\\]*settings[^/\\]*|[^/\\]*config[^/\\]*|secrets?[^/\\]*|dynamic-env[^/\\]*|environment[^/\\]*|local\.settings)\.json$/i;
const NOT_CONFIG_JSON = /^(package(-lock)?|tsconfig[^/\\]*|jsconfig|[^/\\]*\.min)\.json$/i;
/** Folders whose JSON is content (assets, translations, design data, tooling), never configuration. */
const CONTENT_FOLDERS = /(^|[\\/])(assets|i18n|locales?|localization|translations|fixtures|\.agents|\.claude|\.github|docs?)([\\/]|$)/i;
/** Files where local development ports are defined (ports are applied everywhere, but only discovered here). */
const PORT_SOURCES = /(appsettings[^/\\]*\.json|launchsettings\.json|angular\.json|dynamic-env[^/\\]*\.json|environment[^/\\]*\.ts|(vite|webpack|vue|next|nuxt)\.config\.[cm]?[jt]s|docker-compose[^/\\]*\.ya?ml|\.env(\.[^/\\]+)?)$/i;

const fromLatin1 = (text: string, isLatin1View: boolean): string => (isLatin1View ? Buffer.from(text, 'latin1').toString('utf8') : text);
const toView = (text: string, isLatin1View: boolean): string => (isLatin1View ? toLatin1View(text) : text);
const isValidUtf8 = (latin1View: string): boolean => {
  const bytes = Buffer.from(latin1View, 'latin1');
  return Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes);
};
const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The config stage of a clone. Pass 1 calls `observe` for every renamed text file; `decide` builds the
 * secret, port and domain maps; pass 2 calls `transform` / `transformBinary`, which return the final
 * content. `changes` lists everything for the report (values masked).
 */
export class ConfigStage {
  readonly changes: ConfigChange[] = [];
  readonly secretMap = new Map<string, string>();
  portMap = new Map<number, number>();

  private readonly discoveredSecrets: Array<{ path: string; keyPath: string; value: string }> = [];
  private readonly ports = new Set<number>();
  private readonly connectionPorts = new Set<number>();
  private certificatePassphrase?: string;
  private decided = false;

  constructor(private readonly options: ConfigOptions) {}

  // ---------- pass 1 ----------

  observe(path: string, text: string, isLatin1View: boolean): void {
    if (PORT_SOURCES.test(basename(path))) for (const port of collectPorts(text)) this.ports.add(port);
    if (!this.isStructured(path) || (isLatin1View && !isValidUtf8(text))) return;

    for (const entry of this.entries(path, fromLatin1(text, isLatin1View))) {
      if (typeof entry.value !== 'string' || !entry.value) continue;
      if (looksLikeConnectionString(entry.value)) {
        for (const m of entry.value.matchAll(/[,:](\d{4,5})\b/g)) this.connectionPorts.add(Number(m[1]));
        continue;
      }
      if (classifySecret(entry.keyPath) === 'internal') {
        this.discoveredSecrets.push({ path, keyPath: entry.keyPath, value: entry.value });
        if (/certificatepassphrase$/i.test(entry.keyPath)) this.certificatePassphrase ??= entry.value;
      }
    }
  }

  decide(): void {
    if (!this.options.keepSecrets) {
      for (const s of this.discoveredSecrets) {
        if (!this.secretMap.has(s.value)) this.secretMap.set(s.value, generateLike(s.value));
        this.changes.push({ path: s.path, location: s.keyPath, kind: 'secret', before: mask(s.value), after: mask(this.secretMap.get(s.value)!), note: isReplaceableEverywhere(s.value) ? 'replaced everywhere it appears' : 'replaced in this key only' });
      }
    }

    if (!this.options.keepPorts) {
      const candidates = [...this.ports].filter((p) => !SERVICE_PORTS.has(p) && !this.connectionPorts.has(p));
      this.portMap = choosePorts(candidates, this.options.busyPorts ?? listeningPorts(), this.options.portOverrides ?? new Map());
      for (const [from, to] of this.portMap) this.changes.push({ path: '(all files)', location: 'everywhere', kind: 'port', before: String(from), after: String(to) });
    }
    for (const [from, to] of this.options.domains ?? []) {
      this.changes.push({ path: '(all files)', location: 'everywhere', kind: 'domain', before: from, after: to });
    }
    this.decided = true;
  }

  // ---------- pass 2 ----------

  transform(path: string, text: string, isLatin1View: boolean): TransformResult | undefined {
    if (!this.decided) throw new Error('ConfigStage.decide() must run before transform().');
    let count = 0;
    let result = text;

    // Literal maps (all ASCII values except possibly old secrets): safe on the latin1 view.
    for (const [oldValue, newValue] of this.secretMap) {
      if (!isReplaceableEverywhere(oldValue)) continue;
      const parts = result.split(toView(oldValue, isLatin1View));
      if (parts.length > 1) {
        count += parts.length - 1;
        result = parts.join(toView(newValue, isLatin1View));
      }
    }
    for (const [from, to] of this.options.domains ?? []) {
      result = result.replace(new RegExp(escapeRegex(from), 'gi'), () => {
        count++;
        return to;
      });
    }
    const ports = applyPorts(result, this.portMap);
    result = ports.text;
    count += ports.count;

    // Structural edits on config files.
    if (this.isStructured(path) && (!isLatin1View || isValidUtf8(result))) {
      const structured = this.editStructured(path, fromLatin1(result, isLatin1View));
      if (structured) {
        result = toView(structured.text, isLatin1View);
        count += structured.count;
      }
    }

    return count > 0 ? { text: result, count } : undefined;
  }

  /** New content for binary files the config stage owns (certificates), or undefined. */
  transformBinary(path: string): Buffer | undefined {
    if (extname(path).toLowerCase() !== '.pfx' || this.options.keepSecrets) return undefined;
    const passphrase = this.certificatePassphrase ? this.secretMap.get(this.certificatePassphrase) : undefined;
    if (!passphrase) {
      this.changes.push({ path, location: 'file', kind: 'certificate', before: 'old certificate', after: 'kept', note: 'no CertificatePassPhrase found; replace this certificate manually' });
      return undefined;
    }
    this.changes.push({ path, location: 'file', kind: 'certificate', before: 'old certificate', after: `new self-signed CN=${this.options.newName}`, note: 'opens with the new CertificatePassPhrase; use a CA certificate in production' });
    return createSelfSignedPfx(this.options.newName, passphrase);
  }

  /** Application configuration (secrets, credentials and connection strings are only looked for here). */
  private isStructured(path: string): boolean {
    if (CONTENT_FOLDERS.test(path)) return false;
    const name = basename(path);
    if (isEnvFile(path)) return true;
    return APP_CONFIG_JSON.test(name) && !NOT_CONFIG_JSON.test(name);
  }

  private entries(path: string, text: string): Array<{ keyPath: string; value: unknown; jsonPath?: Array<string | number>; envKey?: string }> {
    if (isEnvFile(path)) return listEnvEntries(text).map((e) => ({ keyPath: e.key.replace(/__/g, ':'), value: e.value, envKey: e.key }));
    return (listJsonLeaves(text) ?? []).map((l) => ({ keyPath: l.keyPath, value: l.value, jsonPath: l.path }));
  }

  private editStructured(path: string, text: string): TransformResult | undefined {
    let result = text;
    let count = 0;
    const set = (entry: { jsonPath?: Array<string | number>; envKey?: string }, value: string): void => {
      result = entry.envKey ? setEnvValue(result, entry.envKey, value) : setJsonValue(result, entry.jsonPath!, value);
      count++;
    };

    for (const entry of this.entries(path, text)) {
      if (typeof entry.value !== 'string') continue;
      const value = entry.value;

      if (/^connectionstrings:/i.test(entry.keyPath) || (looksLikeConnectionString(value) && !classifySecret(entry.keyPath))) {
        if (!looksLikeConnectionString(value)) continue;
        const key = entry.keyPath.split(':').pop()!;
        const rewrite = rewriteConnectionString(value, { server: this.options.dbServer, database: this.options.dbNames?.get(key) });
        if (rewrite.changed) {
          set(entry, rewrite.value);
          this.changes.push({ path, location: entry.keyPath, kind: 'connectionString', before: maskConnection(value), after: maskConnection(rewrite.value), note: rewrite.reason });
        }
        continue;
      }

      const classified = classifySecret(entry.keyPath);
      const kind = classified === 'credential' && isKnownDevDefault(value) ? 'devDefault' : classified;
      if (kind === 'internal' && value && !this.options.keepSecrets && !isReplaceableEverywhere(value) && !this.secretMap.has(value)) {
        // Short/common internal secret: changed in this key only.
        const fresh = generateLike(value);
        set(entry, fresh);
      } else if (kind === 'credential' && value) {
        if (this.options.keepCredentials) {
          this.changes.push({ path, location: entry.keyPath, kind: 'credential', before: mask(value), after: mask(value), note: 'kept (--keep-credentials): this is the old client\'s credential' });
        } else {
          set(entry, '');
          this.changes.push({ path, location: entry.keyPath, kind: 'credential', before: mask(value), after: '(empty)', note: 'needs a value for the new project' });
        }
      } else if (kind === 'devDefault' && value) {
        this.changes.push({ path, location: entry.keyPath, kind: 'devDefault', before: mask(value), after: mask(value), note: 'development default, left as is' });
      }
    }
    return count > 0 ? { text: result, count } : undefined;
  }
}

/** Connection strings in reports: passwords hidden, the rest readable. */
export function maskConnection(value: string): string {
  return value.replace(/(Password|Pwd)\s*=\s*[^;]*/gi, '$1=***').replace(/(:\/\/[^:/@\s]+):[^@/\s]+@/g, '$1:***@');
}
