export interface DbRewriteOptions {
  /** Server for connection strings that point at a remote server (default "localhost"). */
  server?: string;
  /** Database name override for this connection string. */
  database?: string;
}

export interface DbRewrite {
  value: string;
  changed: boolean;
  reason?: string;
}

const LOCAL_HOSTS = new Set(['.', '(local)', 'localhost', '127.0.0.1', '::1', '[::1]', 'host.docker.internal']);
const SERVER_KEYS = ['server', 'data source', 'host', 'address', 'addr', 'network address'];
const DATABASE_KEYS = ['database', 'initial catalog'];
const CREDENTIAL_KEYS = ['user id', 'uid', 'user', 'username', 'password', 'pwd'];
const INTEGRATED_KEYS = ['trusted_connection', 'integrated security'];
const URI = /^(mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|rediss|amqp):\/\/(?:([^@/]*)@)?([^/?#]+)(.*)$/i;

/** True for ".", "(local)", "localhost", "127.0.0.1", "(localdb)\X", ".\SQL2022", "localhost,1433" … */
export function isLocalServer(server: string): boolean {
  const s = server.trim().replace(/^tcp:/i, '').toLowerCase();
  if (s.startsWith('(localdb)')) return true;
  const host = s.split(/[\\,]/)[0]!.split(':')[0]!;
  return LOCAL_HOSTS.has(host) || host === '';
}

export const looksLikeConnectionString = (value: string): boolean =>
  URI.test(value.trim()) || (/(server|data source|host)\s*=/i.test(value) && /(database|initial catalog)\s*=/i.test(value));

/**
 * Keeps connection strings to local servers (only applying a database override); points remote ones at
 * a local/given server and drops their credentials, so the new project can never reach the old client's data.
 */
export function rewriteConnectionString(value: string, options: DbRewriteOptions = {}): DbRewrite {
  const uri = URI.exec(value.trim());
  if (uri) return rewriteUri(value, uri, options);

  const parts = value.split(';').map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? { raw: p } : { raw: p, key: p.slice(0, i).trim().toLowerCase(), name: p.slice(0, i), val: p.slice(i + 1) };
  });
  const server = parts.find((p) => p.key && SERVER_KEYS.includes(p.key));
  const remote = server !== undefined && !isLocalServer(server.val!);
  const reasons: string[] = [];

  let out = parts.filter((p) => !(remote && p.key && CREDENTIAL_KEYS.includes(p.key)));
  out = out.map((p) => {
    if (remote && p === server) return { ...p, raw: `${p.name}=${options.server ?? 'localhost'}` };
    if (options.database && p.key && DATABASE_KEYS.includes(p.key)) return { ...p, raw: `${p.name}=${options.database}` };
    return p;
  });
  if (remote) {
    reasons.push(`remote server ${server!.val!.trim()} → ${options.server ?? 'localhost'}, credentials removed`);
    const isNonMssql = /\b(port|sslmode|charset)\s*=/i.test(value);
    if (!isNonMssql && !out.some((p) => p.key && INTEGRATED_KEYS.includes(p.key))) {
      const trailing = out.length > 0 && out[out.length - 1]!.raw.trim() === '' ? out.pop() : undefined;
      out.push({ raw: 'Trusted_Connection=True' });
      if (trailing) out.push(trailing);
    }
  } else if (options.server && server && server.val!.trim() !== options.server) {
    out = out.map((p) => (p === server ? { ...p, raw: `${p.name}=${options.server}` } : p));
    reasons.push(`server ${server.val!.trim()} → ${options.server}`);
  }
  if (options.database) reasons.push(`database → ${options.database}`);

  const result = out.map((p) => p.raw).join(';');
  return { value: result, changed: result !== value, reason: reasons.join('; ') || undefined };
}

function rewriteUri(value: string, m: RegExpExecArray, options: DbRewriteOptions): DbRewrite {
  const [, scheme, credentials, hosts, rest] = m;
  const firstHost = hosts!.split(',')[0]!;
  const remote = !isLocalServer(firstHost.replace(/:\d+$/, ''));
  let path = rest ?? '';
  if (options.database) path = path.replace(/^\/[^?#]*/, `/${options.database}`) || `/${options.database}`;
  if (!remote && path === rest) return { value, changed: false };

  const host = remote ? (options.server ?? 'localhost') : hosts!;
  const auth = remote ? '' : credentials ? `${credentials}@` : '';
  const result = `${scheme}://${auth}${host}${path}`;
  return {
    value: result,
    changed: result !== value,
    reason: remote ? `remote host ${firstHost} → ${host}, credentials removed` : `database → ${options.database}`,
  };
}
