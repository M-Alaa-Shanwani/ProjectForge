/**
 * Serialisable clone settings shared by the CLI (`--settings`) and the desktop
 * app (save/load profile). Validation returns error codes for i18n.
 */
import { isAbsolute, relative, resolve } from 'node:path';
import { isIdentifier } from './naming/nameForms.js';
import type { CloneOptions } from './engine.js';
import type { PreparedBrand } from './brand/brandStage.js';

export type ColorRole = 'primary' | 'accent' | 'neutral';

/** JSON-friendly clone inputs (no functions, brand as file paths). */
export interface CloneSettings {
  source: string;
  target?: string;
  oldName?: string;
  newName?: string;
  oldArabicName?: string;
  newArabicName?: string;
  aliases?: string[];
  exclude?: string[];
  include?: string[];
  wholeWord?: boolean;
  dryRun?: boolean;
  git?: boolean;
  overwrite?: boolean;
  reportDir?: string;
  config?: boolean;
  keepSecrets?: boolean;
  keepCredentials?: boolean;
  keepPorts?: boolean;
  ports?: Array<[number, number]>;
  domains?: Array<[string, string]>;
  dbServer?: string;
  dbNames?: Array<[string, string]>;
  /** Brand inputs (paths / maps). prepareBrand is called separately. */
  logo?: string;
  mark?: string;
  brandColors?: Partial<Record<ColorRole, string>>;
  oldColors?: Partial<Record<ColorRole, string>>;
  logoSlots?: string[];
  keepImages?: string[];
  keepColors?: boolean;
  writeBrandKit?: boolean;
  brandKitDir?: string;
  skipBrand?: boolean;
  /** Build the new project after the run (runs the project's own scripts). */
  verify?: boolean;
  /** Seconds per build command. */
  verifyTimeout?: number;
}

export interface SettingsIssue {
  field: string;
  code: string;
  params?: Record<string, string | number>;
}

export function parsePair(value: string): [string, string] | undefined {
  const i = value.indexOf('=');
  if (i <= 0 || i === value.length - 1) return undefined;
  return [value.slice(0, i).trim(), value.slice(i + 1).trim()];
}

export function parsePairs(values: string[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const v of values) {
    const p = parsePair(v);
    if (p) out.push(p);
  }
  return out;
}

export function parsePort(value: string): number | undefined {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined;
  return port;
}

export function parseRoleColorMap(values: string[]): { map: Partial<Record<ColorRole, string>>; errors: SettingsIssue[] } {
  const map: Partial<Record<ColorRole, string>> = {};
  const errors: SettingsIssue[] = [];
  for (const v of values) {
    const p = parsePair(v);
    if (!p) {
      errors.push({ field: 'brandColors', code: 'invalid_role_color', params: { value: v } });
      continue;
    }
    const role = p[0].toLowerCase();
    if (role !== 'primary' && role !== 'accent' && role !== 'neutral') {
      errors.push({ field: 'brandColors', code: 'unknown_color_role', params: { role: p[0] } });
      continue;
    }
    map[role] = p[1];
  }
  return { map, errors };
}

export function validateSettings(s: CloneSettings): SettingsIssue[] {
  const issues: SettingsIssue[] = [];
  if (!s.source?.trim()) issues.push({ field: 'source', code: 'source_required' });
  if (!s.dryRun && !s.target?.trim()) issues.push({ field: 'target', code: 'target_required' });
  if (!s.newName?.trim()) issues.push({ field: 'newName', code: 'new_name_required' });
  else if (!isIdentifier(s.newName)) {
    issues.push({ field: 'newName', code: 'new_name_not_identifier', params: { value: s.newName } });
  }
  if (!!s.oldArabicName !== !!s.newArabicName) {
    issues.push({ field: 'newArabicName', code: 'arabic_pair_required' });
  }
  if (s.source && s.target) {
    const norm = (p: string) => {
      const r = resolve(p.replace(/[/\\]+$/, ''));
      return process.platform === 'win32' ? r.toLowerCase() : r;
    };
    const src = norm(s.source);
    const tgt = norm(s.target);
    const tgtRel = relative(src, tgt);
    if (!tgtRel.startsWith('..') && !isAbsolute(tgtRel)) {
      issues.push({ field: 'target', code: 'target_inside_source' });
    }
    const srcRel = relative(tgt, src);
    if (srcRel !== '' && !srcRel.startsWith('..') && !isAbsolute(srcRel)) {
      issues.push({ field: 'target', code: 'source_inside_target' });
    }
  }
  if (s.brandKitDir) {
    const kit = s.brandKitDir.trim();
    if (isAbsolute(kit) || kit.split(/[/\\]/).includes('..')) {
      issues.push({ field: 'brandKitDir', code: 'invalid_brand_kit_dir', params: { value: s.brandKitDir } });
    }
  }
  for (const [field, map] of [['brandColors', s.brandColors], ['oldColors', s.oldColors]] as const) {
    for (const value of Object.values(map ?? {})) {
      if (value && !/^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) issues.push({ field, code: 'invalid_color', params: { value } });
    }
  }
  if (s.ports) {
    for (const [a, b] of s.ports) {
      if (parsePort(String(a)) === undefined || parsePort(String(b)) === undefined) {
        issues.push({ field: 'ports', code: 'invalid_port', params: { value: `${a}=${b}` } });
      }
    }
  }
  return issues;
}

/**
 * Convert settings to CloneOptions. Brand preparation is not done here —
 * pass `brand` when prepareBrand has already run.
 */
export function settingsToCloneOptions(
  s: CloneSettings,
  extras: { brand?: PreparedBrand; busyPorts?: number[]; onProgress?: CloneOptions['onProgress'] } = {},
): CloneOptions {
  if (!s.newName) throw new Error('newName is required');
  return {
    source: s.source,
    target: s.target,
    oldName: s.oldName,
    newName: s.newName,
    oldArabicName: s.oldArabicName,
    newArabicName: s.newArabicName,
    aliases: s.aliases,
    exclude: s.exclude,
    include: s.include,
    wholeWord: s.wholeWord,
    dryRun: s.dryRun,
    git: s.git ?? true,
    overwrite: s.overwrite,
    reportDir: s.reportDir,
    config: s.config ?? true,
    keepSecrets: s.keepSecrets,
    keepCredentials: s.keepCredentials,
    keepPorts: s.keepPorts,
    ports: s.ports,
    domains: s.domains,
    dbServer: s.dbServer,
    dbNames: s.dbNames,
    busyPorts: extras.busyPorts,
    brand: extras.brand,
    onProgress: extras.onProgress,
  };
}

/** True when settings ask for a brand stage (unless skipBrand). */
export function wantsBrand(s: CloneSettings): boolean {
  if (s.skipBrand) return false;
  return !!(s.logo || s.brandColors?.primary);
}

/** Merge a partial settings file with CLI/UI overrides (overrides win). */
export function mergeSettings(base: Partial<CloneSettings>, override: Partial<CloneSettings>): CloneSettings {
  return {
    ...base,
    ...override,
    aliases: override.aliases ?? base.aliases,
    exclude: override.exclude ?? base.exclude,
    include: override.include ?? base.include,
    ports: override.ports ?? base.ports,
    domains: override.domains ?? base.domains,
    dbNames: override.dbNames ?? base.dbNames,
    brandColors: override.brandColors ?? base.brandColors,
    oldColors: override.oldColors ?? base.oldColors,
    logoSlots: override.logoSlots ?? base.logoSlots,
    keepImages: override.keepImages ?? base.keepImages,
    source: (override.source ?? base.source) || '',
  };
}
