import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { extname, join } from 'node:path';
import { FileContent } from '../files/fileContent.js';
import { PathFilter } from '../files/pathFilter.js';
import { AliasDetector } from '../naming/aliasDetector.js';
import type { NameMap } from '../naming/nameMap.js';
import { findConnectionStrings, isConfigFile } from '../verification/connectionStrings.js';
import { scanKeys } from '../verification/keyScanner.js';
import { LeftoverScanner } from '../verification/leftoverScanner.js';
import type { ClonePlan, PlannedFile } from './types.js';
import type { ConfigStage } from '../config/configPlanner.js';
import type { PreparedBrand } from '../brand/brandStage.js';
import type { ProgressCallback } from '../progress.js';

export interface BrandHook {
  transformText(path: string, text: string, isLatin1View: boolean): { text: string; count: number } | undefined;
  replaceBinary(sourcePath: string): Buffer | undefined;
  extraPlannedFiles(): PlannedFile[];
}

export interface PlanOptions {
  sourceRoot: string;
  map: NameMap;
  filter: PathFilter;
  /** Config stage: 'observe' collects facts (pass 1), 'transform' applies its decisions (pass 2). */
  config?: { stage: ConfigStage; mode: 'observe' | 'transform' };
  /** Brand stage hook (feature 003); runs after config on text, replaces binary logo slots. */
  brand?: BrandHook | PreparedBrand;
  onProgress?: ProgressCallback;
}

const LARGE_FILE_BYTES = 50 * 1024 * 1024;
const KNOWN_BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.avif',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.exe', '.dll', '.so', '.dylib', '.node', '.wasm', '.pdb', '.lib', '.a', '.o', '.obj',
  '.zip', '.tar', '.gz', '.bz2', '.xz', '.7z', '.rar',
  '.pdf', '.pfx', '.p12', '.mp3', '.mp4', '.mov', '.avi', '.webm',
]);

/**
 * Walks the source and decides what happens to every entry, without writing anything.
 * Text is transformed in memory so leftovers are found on the exact output a real run would write.
 */
export function planClone({ sourceRoot, map, filter, config, brand, onProgress }: PlanOptions): ClonePlan {
  const plan: ClonePlan = {
    sourceRoot,
    files: [],
    directories: [],
    excluded: [],
    leftovers: [],
    aliasSuggestions: [],
    connectionStrings: [],
    keys: [],
    formCounts: {},
    warnings: [],
  };
  const scanner = new LeftoverScanner(map);
  const aliases = new AliasDetector(map);
  const targets = new Map<string, string>(); // lower-cased target → source (Windows is case-insensitive)
  map.matchCounts.clear();
  map.partialMatches.clear();

  const claim = (source: string, target: string): string | undefined => {
    const key = target.toLowerCase();
    const owner = targets.get(key);
    if (owner !== undefined) return owner;
    targets.set(key, source);
    return undefined;
  };

  const walk = (sourceRel: string, targetRel: string): void => {
    const abs = join(sourceRoot, sourceRel);
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
      plan.warnings.push(`Cannot read folder ${sourceRel || '.'}: ${(error as Error).message}`);
      return;
    }

    for (const entry of entries) {
      const src = sourceRel ? join(sourceRel, entry.name) : entry.name;
      const mappedName = map.mapPath(entry.name).text;
      const tgt = targetRel ? join(targetRel, mappedName) : mappedName;

      if (entry.isSymbolicLink()) {
        if (filter.isExcluded(src, false)) {
          plan.excluded.push(src);
          continue;
        }
        plan.files.push({ source: src, target: tgt, action: 'copyLink', size: 0, replacements: 0, linkTarget: readlinkSync(join(sourceRoot, src)) });
        continue;
      }

      if (entry.isDirectory()) {
        if (filter.isExcluded(src, true)) {
          plan.excluded.push(src + '/');
          continue;
        }
        const owner = claim(src, tgt);
        if (owner !== undefined && owner !== src) {
          plan.warnings.push(`Folder ${src} maps to ${tgt}, which is also produced by ${owner}; their contents are merged.`);
        }
        plan.directories.push([src, tgt]);
        if (scanner.pathHasLeftover(tgt)) plan.leftovers.push({ path: tgt, line: 0, match: tgt, context: 'folder name' });
        walk(src, tgt);
        continue;
      }

      if (!entry.isFile()) continue;
      if (filter.isExcluded(src, false)) {
        plan.excluded.push(src);
        continue;
      }
      if (plan.files.length % 500 === 0) {
        onProgress?.(`Planning… ${plan.files.length} files`, { stage: 'planning', current: plan.files.length });
      }
      plan.files.push(planFile(src, tgt));
    }
  };

  const planFile = (src: string, tgt: string): PlannedFile => {
    const owner = claim(src, tgt);
    if (owner !== undefined) {
      return { source: src, target: tgt, action: 'skip', size: 0, replacements: 0, skipReason: `target path conflicts with ${owner}` };
    }

    let bytes: Buffer;
    try {
      bytes = readFileSync(join(sourceRoot, src));
    } catch (error) {
      return { source: src, target: tgt, action: 'skip', size: 0, replacements: 0, skipReason: (error as Error).message };
    }
    if (bytes.length > LARGE_FILE_BYTES) plan.warnings.push(`Large file processed: ${src} (${Math.round(bytes.length / 1048576)} MB)`);
    if (scanner.pathHasLeftover(tgt)) plan.leftovers.push({ path: tgt, line: 0, match: tgt, context: 'file name' });

    const content = FileContent.fromBytes(bytes);
    if (content.isBinary || KNOWN_BINARY_EXTENSIONS.has(extname(src).toLowerCase())) {
      const hasName = scanner.bytesHaveLeftover(bytes.toString('latin1'));
      const configReplaced = config?.mode === 'transform' ? config.stage.transformBinary(tgt) : undefined;
      const brandReplaced = brand && (config?.mode !== 'observe') ? brand.replaceBinary(src) : undefined;
      const replaced = brandReplaced ?? configReplaced;
      return {
        source: src,
        target: tgt,
        action: replaced ? 'copyBinary' : 'copyBinary',
        size: bytes.length,
        replacements: 0,
        binaryContainsOldName: hasName && !replaced,
        content: replaced,
      };
    }

    aliases.observe(src, content.text);
    const renamed = content.isLatin1View ? map.replaceInLatin1View(content.text) : map.replace(content.text);
    let finalText = renamed.text;
    let replacements = renamed.count;
    let finalBytes: Buffer | undefined;
    let changed = replacements > 0;

    if (config?.mode === 'observe') config.stage.observe(tgt, finalText, content.isLatin1View);
    if (config?.mode === 'transform') {
      const configured = config.stage.transform(tgt, finalText, content.isLatin1View);
      if (configured) {
        finalText = configured.text;
        replacements += configured.count;
        changed = true;
      }
    }

    // Brand colour map runs after config (and during observe-less / transform passes, not observe-only).
    if (brand && config?.mode !== 'observe') {
      // SVG logo slots: replace whole file with new SVG bytes when binary replace applies to .svg
      const svgSlot = brand.replaceBinary(src);
      if (svgSlot && /\.svg$/i.test(src)) {
        return {
          source: src,
          target: tgt,
          action: 'rewrite',
          size: bytes.length,
          replacements: Math.max(1, replacements),
          content: svgSlot,
        };
      }
      const branded = brand.transformText(tgt, finalText, content.isLatin1View);
      if (branded) {
        finalText = branded.text;
        replacements += branded.count;
        changed = true;
      }
    }

    if (changed) finalBytes = content.encode(finalText);

    plan.leftovers.push(...scanner.scan(tgt, finalText, content.isLatin1View));
    if (config?.mode !== 'observe') plan.keys.push(...scanKeys(tgt, finalText));
    if (isConfigFile(tgt)) {
      const text = content.isLatin1View ? Buffer.from(finalText, 'latin1').toString('utf8') : finalText;
      plan.connectionStrings.push(...findConnectionStrings(tgt, text));
    }
    return { source: src, target: tgt, action: replacements > 0 || changed ? 'rewrite' : 'copy', size: bytes.length, replacements, content: finalBytes };
  };

  walk('', '');
  if (brand && config?.mode !== 'observe') {
    plan.files.push(...brand.extraPlannedFiles());
  }
  if (!map.wholeWord && map.partialMatches.size > 0 && config?.mode !== 'observe') {
    const sample = [...map.partialMatches.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([word]) => word)
      .join(', ');
    plan.warnings.push(
      `Matched "${map.oldName}" inside larger words (${sample}). Enable whole-word matching (--whole-word) if those should stay unchanged.`,
    );
  }
  plan.aliasSuggestions = aliases.suggestions;
  plan.formCounts = Object.fromEntries([...map.matchCounts.entries()].sort((a, b) => b[1] - a[1]));
  return plan;
}
