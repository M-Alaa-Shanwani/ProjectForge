import type { WizardSettings } from '../state/types';

const IDENTIFIER = /^[\p{L}_][\p{L}\p{N}_]*$/u;

export function isIdentifier(name: string): boolean {
  return IDENTIFIER.test(name.trim());
}

export function targetInsideSource(source: string, target: string): boolean {
  if (!source || !target) return false;
  const src = source.replace(/[/\\]+$/, '').toLowerCase();
  const tgt = target.replace(/[/\\]+$/, '').toLowerCase();
  return tgt === src || tgt.startsWith(src + '\\') || tgt.startsWith(src + '/');
}

export type StepGate = { ok: boolean; codes: string[] };

export function canLeaveSource(s: WizardSettings): StepGate {
  const codes: string[] = [];
  if (!s.source.trim()) codes.push('source_required');
  return { ok: codes.length === 0, codes };
}

export function canLeaveNames(s: WizardSettings): StepGate {
  const codes: string[] = [];
  if (!s.oldName.trim()) codes.push('old_name_required');
  if (!s.newName.trim()) codes.push('new_name_required');
  else if (!isIdentifier(s.newName)) codes.push('new_name_not_identifier');
  if (!!s.oldArabicName !== !!s.newArabicName) codes.push('arabic_pair_required');
  return { ok: codes.length === 0, codes };
}

export function canLeaveTarget(s: WizardSettings): StepGate {
  const codes: string[] = [];
  if (!s.target.trim()) codes.push('target_required');
  if (targetInsideSource(s.source, s.target)) codes.push('target_inside_source');
  if (targetInsideSource(s.target, s.source) && !codes.includes('target_inside_source')) codes.push('source_inside_target');
  return { ok: codes.length === 0, codes };
}

export function canLeaveBrand(s: WizardSettings): StepGate {
  const colours = s.skipBrand ? [] : [...Object.values(s.brandColors), ...Object.values(s.oldColors)];
  const bad = colours.some((c) => c && !/^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(c));
  return { ok: !bad, codes: bad ? ['invalid_color'] : [] };
}

export function canLeavePreview(opts: { stale: boolean; hasReport: boolean }): StepGate {
  if (opts.stale || !opts.hasReport) return { ok: false, codes: ['preview_stale'] };
  return { ok: true, codes: [] };
}

/** Simple case-form preview for the Names step (display only). */
export function previewNameForms(name: string): Array<{ kind: string; value: string }> {
  const trimmed = name.trim();
  if (!trimmed) return [];
  const parts = trimmed
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return [];
  const lower = parts.map((p) => p.toLowerCase());
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  return [
    { kind: 'PascalCase', value: parts.map(cap).join('') },
    { kind: 'camelCase', value: lower[0]! + parts.slice(1).map(cap).join('') },
    { kind: 'kebab-case', value: lower.join('-') },
    { kind: 'snake_case', value: lower.join('_') },
    { kind: 'UPPER', value: lower.join('').toUpperCase() },
  ];
}

const HEX = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export const isHex = (value: string): boolean => HEX.test(value);
export const toHash = (value: string): string => (value.startsWith('#') ? value : `#${value}`);

export const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? '';

/** A folder next to the source, named after the new project. */
export function suggestTarget(source: string, newName: string): string {
  const trimmed = source.replace(/[\\/]+$/, '');
  const usesSlash = trimmed.includes('/') && !trimmed.includes('\\');
  const parts = trimmed.split(/[\\/]/);
  if (parts.length < 2 || !newName.trim()) return '';
  return [...parts.slice(0, -1), newName.trim()].join(usesSlash ? '/' : '\\');
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
