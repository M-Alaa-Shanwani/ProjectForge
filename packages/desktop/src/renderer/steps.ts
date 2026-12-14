export const STEP_IDS = [
  'source',
  'names',
  'brand',
  'config',
  'target',
  'preview',
  'run',
  'result',
] as const;

export type StepId = (typeof STEP_IDS)[number];

export type StepState = 'todo' | 'current' | 'done' | 'error';
