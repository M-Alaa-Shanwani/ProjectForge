import type { KeyFinding } from '../verification/keyScanner.js';

export type FileAction =
  /** Text file without old names: copied byte-for-byte. */
  | 'copy'
  /** Text file with old names: written with replacements. */
  | 'rewrite'
  /** Binary file: copied byte-for-byte (may still contain an old name). */
  | 'copyBinary'
  /** Symbolic link: recreated as a link, not followed. */
  | 'copyLink'
  /** Unreadable, or its target path collides with another file. */
  | 'skip';

export interface PlannedFile {
  source: string;
  target: string;
  action: FileAction;
  size: number;
  replacements: number;
  binaryContainsOldName?: boolean;
  linkTarget?: string;
  skipReason?: string;
  /** Final bytes when a later stage (config) changed the file; the executor writes these as is. */
  content?: Buffer;
}

export interface Leftover {
  path: string;
  /** 0 = the path itself. */
  line: number;
  match: string;
  context: string;
}

export interface AliasSuggestion {
  word: string;
  occurrences: number;
  exampleFile: string;
}

export interface ConnectionStringFinding {
  path: string;
  line: number;
  masked: string;
}

export interface ClonePlan {
  sourceRoot: string;
  files: PlannedFile[];
  /** Kept folders as [sourceRelative, targetRelative], parents before children. */
  directories: Array<[string, string]>;
  excluded: string[];
  leftovers: Leftover[];
  aliasSuggestions: AliasSuggestion[];
  connectionStrings: ConnectionStringFinding[];
  keys: KeyFinding[];
  /** Occurrences per matched spelling, e.g. { "Acme": 6985, "acme": 748 }. */
  formCounts: Record<string, number>;
  warnings: string[];
}
