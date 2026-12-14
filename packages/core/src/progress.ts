/**
 * Structured progress for CLI and desktop. Backward compatible: callers may
 * ignore the second argument.
 */
export type ProgressStage = 'brand' | 'config' | 'planning' | 'writing' | 'verifying' | 'git' | 'checking';

export interface ProgressInfo {
  stage: ProgressStage;
  current?: number;
  total?: number;
}

export type ProgressCallback = (message: string, info?: ProgressInfo) => void;
