import { spawnSync } from 'node:child_process';

const HOST_PORT = /\b(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):(\d{2,5})\b/g;
const JSON_PORT = /("(?:port|sslPort|httpPort|httpsPort)"\s*:\s*)(\d{2,5})\b/g;

/** Local development ports referenced in a text (host:port URLs and JSON port settings). */
export function collectPorts(text: string): number[] {
  const ports = new Set<number>();
  for (const m of text.matchAll(HOST_PORT)) ports.add(Number(m[2]));
  for (const m of text.matchAll(JSON_PORT)) ports.add(Number(m[2]));
  return [...ports].filter((p) => p >= 1024 && p <= 65535);
}

/** Ports something is listening on right now (empty on failure or unsupported platforms). */
export function listeningPorts(): Set<number> {
  const ports = new Set<number>();
  if (process.platform === 'win32') {
    const result = spawnSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0 || !result.stdout) return ports;
    for (const line of result.stdout.split('\n')) {
      const m = /^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING/i.exec(line);
      if (m) ports.add(Number(m[1]));
    }
    return ports;
  }
  const result = spawnSync('ss', ['-lnt'], { encoding: 'utf8' });
  if (result.status === 0 && result.stdout) {
    for (const line of result.stdout.split('\n')) {
      const m = /\bLISTEN\b.*?[:.](\d+)\s/i.exec(line);
      if (m) ports.add(Number(m[1]));
    }
  }
  return ports;
}

/**
 * Old port → new port: the smallest port above each old one that nothing listens on, the source does
 * not use and no other old port was given. Ephemeral ports (49152+) are only used when the old one was.
 */
export function choosePorts(oldPorts: readonly number[], busy: ReadonlySet<number>, overrides: ReadonlyMap<number, number> = new Map()): Map<number, number> {
  const taken = new Set<number>([...busy, ...oldPorts, ...overrides.values()]);
  const map = new Map<number, number>();
  for (const port of [...oldPorts].sort((a, b) => a - b)) {
    const forced = overrides.get(port);
    if (forced !== undefined) {
      map.set(port, forced);
      continue;
    }
    const ceiling = port >= 49152 ? 65535 : 49151;
    let candidate = port + 1;
    while (candidate <= ceiling && taken.has(candidate)) candidate++;
    if (candidate > ceiling) continue; // nothing free above; leave as is
    map.set(port, candidate);
    taken.add(candidate);
  }
  return map;
}

/** Applies a port map to host:port URLs and JSON port settings. */
export function applyPorts(text: string, map: ReadonlyMap<number, number>): { text: string; count: number } {
  if (map.size === 0) return { text, count: 0 };
  let count = 0;
  const swap = (whole: string, prefix: string, port: string): string => {
    const next = map.get(Number(port));
    if (next === undefined) return whole;
    count++;
    return `${prefix}${next}`;
  };
  let result = text.replace(HOST_PORT, (whole, host: string, port: string) => swap(whole, `${host}:`, port));
  result = result.replace(JSON_PORT, (whole, prefix: string, port: string) => swap(whole, prefix, port));
  return { text: result, count };
}
