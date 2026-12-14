import { describe, expect, it } from 'vitest';
import {
  cloneSettingsSchema,
  pickFileSchema,
  pickFolderSchema,
  saveProfileSchema,
  workerRequestSchema,
} from '../src/shared/ipcSchemas.js';

describe('IPC zod schemas', () => {
  it('accepts a minimal CloneSettings', () => {
    const parsed = cloneSettingsSchema.safeParse({
      source: 'D:\\\\Acme',
      target: 'D:\\\\Nova',
      newName: 'Nova',
      oldName: 'Acme',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects unknown CloneSettings keys (strict)', () => {
    const parsed = cloneSettingsSchema.safeParse({
      source: 'D:\\\\Acme',
      evil: true,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects empty source', () => {
    const parsed = cloneSettingsSchema.safeParse({ source: '' });
    expect(parsed.success).toBe(false);
  });

  it('accepts brand colour maps and port tuples', () => {
    const parsed = cloneSettingsSchema.safeParse({
      source: 'D:\\\\x',
      brandColors: { primary: '#74142F', accent: '#C6A04B' },
      ports: [[5000, 5100]],
      domains: [['old.local', 'new.local']],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects invalid port tuples', () => {
    const parsed = cloneSettingsSchema.safeParse({
      source: 'D:\\\\x',
      ports: [['a', 'b']],
    });
    expect(parsed.success).toBe(false);
  });

  it('validates pickFolder / pickFile options', () => {
    expect(pickFolderSchema.safeParse({}).success).toBe(true);
    expect(pickFolderSchema.safeParse({ title: 'Source' }).success).toBe(true);
    expect(pickFolderSchema.safeParse({ title: 1 }).success).toBe(false);
    expect(
      pickFileSchema.safeParse({
        filters: [{ name: 'Logo', extensions: ['svg', 'png'] }],
      }).success,
    ).toBe(true);
  });

  it('validates saveProfile payload', () => {
    const ok = saveProfileSchema.safeParse({
      settings: { source: 'D:\\\\x', newName: 'Nova' },
    });
    expect(ok.success).toBe(true);
    const bad = saveProfileSchema.safeParse({ settings: { source: '' } });
    expect(bad.success).toBe(false);
  });

  it('discriminates worker requests', () => {
    expect(workerRequestSchema.safeParse({ type: 'cancel' }).success).toBe(true);
    expect(workerRequestSchema.safeParse({ type: 'quickStats', source: 'D:\\\\x' }).success).toBe(true);
    expect(
      workerRequestSchema.safeParse({
        type: 'dryRun',
        settings: { source: 'D:\\\\x', newName: 'Nova' },
        previewDir: 'D:\\\\tmp\\\\forge-preview\\\\1',
      }).success,
    ).toBe(true);
    expect(workerRequestSchema.safeParse({ type: 'dryRun', settings: { source: 'D:\\\\x' } }).success).toBe(
      false,
    );
    expect(workerRequestSchema.safeParse({ type: 'nope' }).success).toBe(false);
  });
});

describe('preview path helpers', () => {
  it('maps absolute preview files to forge-preview URLs and blocks traversal', async () => {
    const { toPreviewUrl, previewUrlFromRelative, resolvePreviewFile } = await import(
      '../src/shared/previewPaths.js'
    );
    const root = 'C:\\forge-preview\\run1';
    expect(toPreviewUrl(`${root}\\brand\\wordmark.png`, root)).toBe(
      'forge-preview://local/brand/wordmark.png',
    );
    expect(toPreviewUrl('C:\\other\\secret.png', root)).toBeUndefined();
    expect(previewUrlFromRelative('brand/wordmark.png')).toBe('forge-preview://local/brand/wordmark.png');
    expect(resolvePreviewFile(root, '/../secret.png')).toBeUndefined();
    expect(resolvePreviewFile(root, '/brand/wordmark.png')?.toLowerCase()).toBe(
      `${root}\\brand\\wordmark.png`.toLowerCase(),
    );
  });
});
