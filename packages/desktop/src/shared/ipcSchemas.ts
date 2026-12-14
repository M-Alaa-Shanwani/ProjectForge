/**
 * Zod schemas shared by main (validation) and tests. Keep free of Electron imports.
 */
import { z } from 'zod';

export const colorRoleMapSchema = z
  .object({
    primary: z.string().optional(),
    accent: z.string().optional(),
    neutral: z.string().optional(),
  })
  .strict();

export const cloneSettingsSchema = z
  .object({
    source: z.string().min(1),
    target: z.string().optional(),
    oldName: z.string().optional(),
    newName: z.string().optional(),
    oldArabicName: z.string().optional(),
    newArabicName: z.string().optional(),
    aliases: z.array(z.string()).optional(),
    exclude: z.array(z.string()).optional(),
    include: z.array(z.string()).optional(),
    wholeWord: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    git: z.boolean().optional(),
    overwrite: z.boolean().optional(),
    reportDir: z.string().optional(),
    config: z.boolean().optional(),
    keepSecrets: z.boolean().optional(),
    keepCredentials: z.boolean().optional(),
    keepPorts: z.boolean().optional(),
    ports: z.array(z.tuple([z.number().int(), z.number().int()])).optional(),
    domains: z.array(z.tuple([z.string(), z.string()])).optional(),
    dbServer: z.string().optional(),
    dbNames: z.array(z.tuple([z.string(), z.string()])).optional(),
    logo: z.string().optional(),
    mark: z.string().optional(),
    brandColors: colorRoleMapSchema.optional(),
    oldColors: colorRoleMapSchema.optional(),
    logoSlots: z.array(z.string()).optional(),
    keepImages: z.array(z.string()).optional(),
    keepColors: z.boolean().optional(),
    writeBrandKit: z.boolean().optional(),
    brandKitDir: z.string().optional(),
    skipBrand: z.boolean().optional(),
    verify: z.boolean().optional(),
    /** Seconds allowed per build command. */
    verifyTimeout: z.number().positive().optional(),
  })
  .strict();

export const pickFolderSchema = z.object({ title: z.string().optional() }).strict();
export const pickFileSchema = z
  .object({
    title: z.string().optional(),
    filters: z
      .array(z.object({ name: z.string(), extensions: z.array(z.string()) }))
      .optional(),
  })
  .strict();

export const pathOnlySchema = z.object({ path: z.string().min(1) }).strict();
export const openPathSchema = z.object({ path: z.string().min(1) }).strict();

export const saveProfileSchema = z
  .object({
    settings: cloneSettingsSchema,
    filePath: z.string().optional(),
  })
  .strict();

export const loadProfileSchema = z.object({ filePath: z.string().optional() }).strict();

export const runIdSchema = z.object({ runId: z.string().min(1) }).strict();

export const workerRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('quickStats'), source: z.string().min(1) }),
  z.object({ type: z.literal('detectNames'), source: z.string().min(1) }),
  z.object({
    type: z.literal('scan'),
    settings: cloneSettingsSchema.pick({
      source: true,
      oldName: true,
      oldArabicName: true,
      aliases: true,
      exclude: true,
      include: true,
    }),
  }),
  z.object({ type: z.literal('prepareBrand'), settings: cloneSettingsSchema, previewDir: z.string().min(1) }),
  z.object({ type: z.literal('dryRun'), settings: cloneSettingsSchema, previewDir: z.string().min(1) }),
  z.object({ type: z.literal('run'), settings: cloneSettingsSchema, previewDir: z.string().min(1) }),
  z.object({ type: z.literal('verify'), root: z.string().min(1), reportDir: z.string().min(1), timeoutMs: z.number().positive().optional() }),
  z.object({ type: z.literal('cancel') }),
]);

export type WorkerRequest = z.infer<typeof workerRequestSchema>;
export type CloneSettingsDto = z.infer<typeof cloneSettingsSchema>;
