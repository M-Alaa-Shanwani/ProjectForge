import { randomBytes, randomUUID } from 'node:crypto';
import { STACK_SECRET_RULES } from '../profiles/secretRules.js';

export type SecretKind =
  /** Used only inside the project (encryption/certificate passphrases, token secrets): regenerate. */
  | 'internal'
  /** Access to an external service of the old client (SMTP, payments, captcha, APIs): clear. */
  | 'credential'
  /** Development default (seeded admin password): report only. */
  | 'devDefault';

const INTERNAL: RegExp[] = [
  /tokensecret$/i,
  /signingkey$/i,
  /encryptionkey$/i,
  /(^|:)jwt:.*key$/i,
  ...STACK_SECRET_RULES.flatMap((r) => r.internal),
];
const DEV_DEFAULT_KEYS = STACK_SECRET_RULES.flatMap((r) => r.devDefaultKeys);
/**
 * Matched against the last key segment and anchored at its end, so "TokenLifetime" or
 * "PasswordRequiredLength" are settings, while "ApiToken", "SecretKey", "Smtp.Password" are credentials.
 */
const CREDENTIAL: RegExp[] = [
  /(password|passwd|pwd)$/i,
  /secret/i,
  /(api|access|private|account|auth|site|subscription|master|license|signing)[-_.]?key$/i,
  /(^|[-_.]|[a-z])token$/i,
  /merchant[-_.]?(id|key)$/i,
];
const NOT_CREDENTIAL = /(required|length|lifetime|expir|timeout|enabled|policy|format|attempts|usage|header|name|url|uri|endpoint)/i;

/** Values that must never be replaced across the whole project because they are too common. */
const COMMON_VALUES = new Set(['true', 'false', 'null', 'undefined', 'changeme', 'change_me', 'password', 'secret', '1q2w3e*', '123456', 'admin']);

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Classifies a colon-joined config key path, e.g. "AuthServer:CertificatePassPhrase". */
export function classifySecret(keyPath: string): SecretKind | undefined {
  if (/^connectionstrings(:|$)/i.test(keyPath)) return undefined; // handled by dbConnections
  if (DEV_DEFAULT_KEYS.some((r) => r.test(keyPath))) return 'devDefault';
  if (INTERNAL.some((r) => r.test(keyPath))) return 'internal';
  const leaf = keyPath.split(':').pop() ?? keyPath;
  if (/^\d+$/.test(leaf) || NOT_CREDENTIAL.test(leaf.replace(/secret|password|token|key/gi, ''))) return undefined;
  if (CREDENTIAL.some((r) => r.test(leaf))) return 'credential';
  return undefined;
}

/** Framework/template defaults (those of a stack live in its profile): not a client's credential. */
const KNOWN_DEV_DEFAULTS = new Set([...STACK_SECRET_RULES.flatMap((r) => r.devDefaultValues), '1q2w3e', '1q2w3e4r', 'admin', 'password', '123456', 'changeme', 'change_me', 'sa', 'postgres', 'guest']);

export const isKnownDevDefault = (value: string): boolean => KNOWN_DEV_DEFAULTS.has(value.toLowerCase());

/** True when an old secret value is distinctive enough to be replaced everywhere in the project. */
export function isReplaceableEverywhere(value: string): boolean {
  return value.length >= 8 && !COMMON_VALUES.has(value.toLowerCase()) && !/^\d+$/.test(value);
}

/** A new random value with the same shape: GUIDs stay GUIDs, other strings keep their length (min 16). */
export function generateLike(oldValue: string): string {
  if (GUID.test(oldValue)) {
    const guid = randomUUID();
    return oldValue === oldValue.toUpperCase() ? guid.toUpperCase() : guid;
  }
  const length = Math.max(16, oldValue.length);
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHANUMERIC[bytes[i]! % ALPHANUMERIC.length];
  return out;
}

/** "47bba040-9450-43d7-88bb-678aa15b61e6" → "47bb…61e6"; short values become "***". */
export function mask(value: string): string {
  if (!value) return '(empty)';
  return value.length <= 8 ? '***' : `${value.slice(0, 4)}…${value.slice(-4)}`;
}
