import type { StackSecretRules } from './secretRules.js';

export type ProfileId = 'abp' | 'dotnet' | 'angular' | 'node' | 'go' | 'rust';
export type PackageManager = 'npm' | 'yarn' | 'pnpm';

/** One buildable part of a project. */
export interface StackProject {
  profile: ProfileId;
  /** Folder relative to the root, '' for the root itself; forward slashes. */
  dir: string;
  /** Solution, project or package file relative to the root. */
  file: string;
  packageManager?: PackageManager;
  /** package.json declares a build script. */
  hasBuildScript?: boolean;
  hasLock?: boolean;
  /** Other package managers with a lock file here. */
  otherManagers?: PackageManager[];
  /** Found, but another project covers it: reported, never built. */
  skip?: string;
}

/** A fixed command. Nothing in it is read from the project except the path of its own file. */
export interface CheckCommand {
  kind: 'install' | 'build';
  tool: string;
  args: string[];
  /** Tried in order when the command fails; the report says which one worked. */
  fallbacks?: Array<{ tool: string; args: string[]; note: string }>;
}

export interface StackProfile {
  id: ProfileId;
  extends?: ProfileId;
  checks(project: StackProject): CheckCommand[];
  secretRules?: StackSecretRules;
}
