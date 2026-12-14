/**
 * Async brand preparation: logo → palette → old colours → slots → kit.
 * The result plugs into the synchronous plan/execute pipeline.
 */
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, normalize } from 'node:path';
import { PathFilter } from '../files/pathFilter.js';
import { toLatin1View } from '../naming/nameMap.js';
import type { PlannedFile } from '../planning/types.js';
import {
  buildColorMap,
  transformColorsInText,
  type AmbiguousColor,
  type ColorMapping,
  type ColorMapResult,
  type DuplicateToken,
} from './colorMap.js';
import { chooseChartPair } from './chart.js';
import { fromHex, toHex, type OklchColor } from './color.js';
import { extractRoles } from './extract.js';
import { buildBrandKit, type KitFile } from './kit.js';
import { loadLogo, type LoadedLogo } from './logo.js';
import { detectOldPalette, scanColorOccurrences, type OldPalette } from './oldPalette.js';
import { buildPalette, type Palette } from './ramp.js';
import { detectOldNames } from '../naming/oldNameDetector.js';
import { collectOldLogoInks } from './oldLogo.js';
import {

  findLogoSlots,
  prepareSlotReplacements,
  type LogoSlot,
} from './slots.js';
import { auditImages, type ImageAudit } from './imageAudit.js';
import { nearestPassingStep, type ValidationReport } from './validate.js';
import type { ProgressCallback } from '../progress.js';

export interface BrandPrepareOptions {
  sourceRoot: string;
  /** New wordmark (or only logo). */
  logo?: string;
  /** Optional square mark; defaults to the wordmark. */
  mark?: string;
  /** role → hex overrides for the new palette. */
  brandColors?: Partial<Record<'primary' | 'accent' | 'neutral', string>>;
  /** role → hex overrides for the detected old palette. */
  oldColors?: Partial<Record<'primary' | 'accent' | 'neutral', string>>;
  logoSlots?: string[];
  keepImages?: string[];
  /** Default true when a logo or brand colour is given. */
  replaceColors?: boolean;
  writeKit?: boolean;
  brandKitDir?: string;
  /** Look for the old brand in pictures that stay (default true when the source is scanned). */
  auditImages?: boolean;
  oldName?: string;
  aliases?: string[];
  newName?: string;
  exclude?: string[];
  include?: string[];
  /** False when only a kit is wanted: the source is not read. Default true. */
  scanSource?: boolean;
  onProgress?: ProgressCallback;
}

export interface BrandReportSection {
  palette: {
    primary: string;
    accent: string;
    neutral: string;
    primaryAnchorStep: number;
    accentAnchorStep: number;
  };
  validation: {
    light: ValidationReport;
    dark: ValidationReport;
    chart: [string, string];
    text: string;
  };
  slotsReplaced: Array<{ path: string; size: string; format: string; variant: string; kind: string }>;
  slotsSkipped: Array<{ path: string; reason: string }>;
  colourMappings: ColorMapping[];
  ambiguousColours: AmbiguousColor[];
  duplicateTokens: DuplicateToken[];
  kitFiles: string[];
  /** Pictures that stay and may show the old brand. */
  imageAudit?: ImageAudit;
  warnings: string[];
}

export interface PreparedBrand {
  palette: Palette;
  wordmark?: LoadedLogo;
  mark?: LoadedLogo;
  oldPalette: OldPalette;
  colorMap: ColorMapResult;
  slots: LogoSlot[];
  kitFiles: KitFile[];
  kitDir: string;
  report: BrandReportSection;
  transformText(path: string, text: string, isLatin1View: boolean): { text: string; count: number } | undefined;
  replaceBinary(sourcePath: string): Buffer | undefined;
  extraPlannedFiles(): PlannedFile[];
}

const fromLatin1 = (text: string, isLatin1View: boolean): string =>
  isLatin1View ? Buffer.from(text, 'latin1').toString('utf8') : text;
const toView = (text: string, isLatin1View: boolean): string => (isLatin1View ? toLatin1View(text) : text);

export async function prepareBrand(options: BrandPrepareOptions): Promise<PreparedBrand | undefined> {
  // Without a logo or a new primary there is no new brand to apply (old colours alone are not one).
  if (!options.logo && !options.brandColors?.primary) return undefined;

  const filter = new PathFilter({ exclude: options.exclude, include: options.include });
  const warnings: string[] = [];
  const progress = options.onProgress ?? (() => undefined);

  progress('Loading logo…', { stage: 'brand' });
  let wordmark: LoadedLogo | undefined;
  let mark: LoadedLogo | undefined;

  if (options.logo) {
    wordmark = await loadLogo(options.logo);
    if (wordmark.rasterWarned) {
      warnings.push('Raster logo keying is imperfect — prefer an SVG for clean edges and exact colours.');
    }
  }
  if (options.mark) {
    mark = await loadLogo(options.mark);
  } else if (wordmark) {
    mark = wordmark;
    warnings.push('No --mark given; square slots use the wordmark fitted with padding.');
  }

  progress('Building palette…', { stage: 'brand' });
  let primary: OklchColor;
  let accent: OklchColor;
  let neutral: OklchColor | undefined;

  if (wordmark) {
    const roles = await extractRoles(wordmark);
    primary = roles.primary;
    accent = roles.accent;
    neutral = roles.neutral;
  } else {
    primary = fromHex(options.brandColors!.primary!);
    accent = primary;
    if (!options.brandColors?.accent) warnings.push('No accent colour given; the primary is used for both roles.');
  }
  if (options.brandColors?.primary) primary = fromHex(options.brandColors.primary);
  if (options.brandColors?.accent) accent = fromHex(options.brandColors.accent);
  if (options.brandColors?.neutral) neutral = fromHex(options.brandColors.neutral);

  const palette = buildPalette({ primary, accent, neutral });

  const chart = chooseChartPair(palette);
  const { light: lightVal, dark: darkVal } = chart;
  const textPrimary = nearestPassingStep(palette.primary, 700, {
    mode: 'light',
    surface: fromHex('#ffffff'),
    asText: true,
  });
  if (chart.derived) {
    warnings.push(`The brand has one colour, so the second chart colour ${chart.pair[1]} is computed; pass an accent colour to choose it.`);
  }
  if (!lightVal.ok) warnings.push('Chart pair failed a light-mode data-viz check; see the brand report.');
  if (!darkVal.ok) warnings.push('Chart pair failed a dark-mode data-viz check; see the brand report.');

  progress('Detecting old palette…', { stage: 'brand' });
  const scanSource = options.scanSource ?? true;
  const oldName = options.oldName?.trim() || (scanSource ? detectOldNames(options.sourceRoot)[0]?.name : undefined);
  const occurrences = scanSource ? scanColorOccurrences(options.sourceRoot, filter) : [];
  const oldLogoInks = scanSource
    ? await collectOldLogoInks({ sourceRoot: options.sourceRoot, filter, oldName, aliases: options.aliases })
    : [];
  const oldPalette = detectOldPalette(occurrences, {
    oldLogoInks,
    overrides: options.oldColors,
  });
  if (!oldPalette.empty && !oldPalette.accent && (options.replaceColors ?? true)) {
    warnings.push('No second brand colour found in the old logo; pass --old-color accent=#hex if there is one.');
  }
  if (oldPalette.empty && (options.replaceColors ?? true)) {
    warnings.push('Could not detect the old palette; pass --old-color role=#hex or colours will not be mapped.');
  }

  progress('Mapping colours…', { stage: 'brand' });
  const replaceColors = (options.replaceColors ?? true) && !oldPalette.empty;
  const filesForMap = replaceColors
    ? occurrences.reduce<Array<{ path: string; text: string }>>((acc, o) => {
        if (!acc.some((f) => f.path === o.path)) {
          try {
            acc.push({ path: o.path, text: readFileSync(join(options.sourceRoot, o.path), 'utf8') });
          } catch {
            /* skip */
          }
        }
        return acc;
      }, [])
    : [];

  const colorMap = replaceColors
    ? buildColorMap(filesForMap, oldPalette, palette)
    : {
        mappings: [],
        ambiguous: [],
        duplicates: [],
        byPath: new Map(),
        totalReplacements: 0,
      };

  progress('Finding logo slots…', { stage: 'brand' });
  let slots: LogoSlot[] = [];
  if (wordmark && mark && scanSource) {
    slots = await findLogoSlots({
      sourceRoot: options.sourceRoot,
      filter,
      oldName,
      aliases: options.aliases,
      oldPalette,
      forceSlots: options.logoSlots,
      keepImages: options.keepImages,
    });

    const mapBackground = (c: OklchColor): OklchColor => {
      if (!replaceColors) return c;
      const { text } = transformColorsInText(
        'bg.scss',
        `color: ${toHex(c)};`,
        oldPalette,
        palette,
      );
      const m = /#([0-9a-fA-F]{6})/.exec(text);
      return m ? fromHex('#' + m[1]) : c;
    };

    slots = await prepareSlotReplacements(slots, {
      wordmark,
      mark,
      mapBackground,
      darkSurface: oldPalette.primary && replaceColors ? mapBackground(oldPalette.primary.center) : undefined,
    });
  } else if (!wordmark) {
    warnings.push('No logo given; logo slots were not replaced.');
  }

  const writeKit = options.writeKit ?? true;
  const rawKitDir = (options.brandKitDir ?? 'brand').trim() || 'brand';
  const kitDir = normalize(rawKitDir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || 'brand';
  if (isAbsolute(rawKitDir) || kitDir.split('/').includes('..')) {
    throw new Error(`Unsafe brandKitDir (must be a relative folder inside target): ${options.brandKitDir}`);
  }
  let kitFiles: KitFile[] = [];
  if (writeKit && wordmark && mark) {
    progress('Building brand kit…', { stage: 'brand' });
    const includePrimeNg = scanSource && usesPrimeNg(options.sourceRoot);
    kitFiles = await buildBrandKit({
      wordmark,
      mark,
      palette,
      brandName: options.newName,
      includePrimeNg,
    });
  }

  let imageAudit: ImageAudit | undefined;
  if (scanSource && !oldPalette.empty && (options.auditImages ?? true)) {
    progress('Checking pictures…', { stage: 'brand' });
    const search = { sourceRoot: options.sourceRoot, filter, oldName, aliases: options.aliases, oldPalette, keepImages: options.keepImages };
    // Without a new logo every old one stays, so they are looked for here.
    imageAudit = await auditImages({ ...search, slots: wordmark ? slots : await findLogoSlots({ ...search, forceSlots: options.logoSlots }) });
  }

  const report: BrandReportSection = {
    palette: {
      primary: palette.primary.anchorHex,
      accent: palette.accent.anchorHex,
      neutral: palette.neutral.anchorHex,
      primaryAnchorStep: palette.primary.anchorStep,
      accentAnchorStep: palette.accent.anchorStep,
    },
    validation: {
      light: lightVal,
      dark: darkVal,
      chart: chart.pair,
      text: toHex(textPrimary.color),
    },
    slotsReplaced: slots
      .filter((s) => s.decision === 'replace' && s.content)
      .map((s) => ({
        path: s.sourcePath,
        size: `${s.width}×${s.height}`,
        format: s.format,
        variant: s.variant,
        kind: s.kind,
      })),
    slotsSkipped: slots
      .filter((s) => s.decision === 'skip')
      .map((s) => ({ path: s.sourcePath, reason: s.reason })),
    colourMappings: colorMap.mappings,
    ambiguousColours: colorMap.ambiguous,
    duplicateTokens: colorMap.duplicates,
    kitFiles: kitFiles.map((f) => join(kitDir, f.path)),
    imageAudit,
    warnings,
  };

  const slotBySource = new Map(slots.filter((s) => s.content).map((s) => [s.sourcePath.replace(/\\/g, '/').toLowerCase(), s]));

  return {
    palette,
    wordmark,
    mark,
    oldPalette,
    colorMap,
    slots,
    kitFiles,
    kitDir,
    report,
    transformText(path, text, isLatin1View) {
      if (!replaceColors) return undefined;
      const unicode = fromLatin1(text, isLatin1View);
      const live = transformColorsInText(path, unicode, oldPalette, palette);
      if (!live.count) return undefined;
      return { text: toView(live.text, isLatin1View), count: live.count };
    },
    replaceBinary(sourcePath) {
      const key = sourcePath.replace(/\\/g, '/').toLowerCase();
      return slotBySource.get(key)?.content;
    },
    extraPlannedFiles() {
      return kitFiles.map((f) => ({
        source: `(brand-kit)/${f.path}`,
        target: join(kitDir, f.path).replace(/\\/g, '/'),
        action: 'rewrite' as const,
        size: f.content.length,
        replacements: 0,
        content: f.content,
      }));
    },
  };
}

function usesPrimeNg(sourceRoot: string): boolean {
  for (const rel of ['package.json', 'angular/package.json', 'client/package.json', 'frontend/package.json']) {
    const pkg = join(sourceRoot, rel);
    if (!existsSync(pkg)) continue;
    try {
      const text = readFileSync(pkg, 'utf8');
      if (/"(?:primeng|@primeuix\/themes)"/i.test(text)) return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}
