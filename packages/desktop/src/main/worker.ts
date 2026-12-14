/**
 * Utility-process entry: runs @forge/core off the UI thread.
 * Speaks JSON messages on process.parentPort.
 * Cancel is implemented by main killing this process (FR-008).
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  addVerification,
  clone,
  detectOldNames,
  prepareBrand,
  quickStats,
  readReport,
  scan,
  settingsToCloneOptions,
  todos,
  validateSettings,
  verify,
  wantsBrand,
  writeBrandPreviews,
  writeHtmlReport,
  type CloneSettings,
  type ProgressInfo,
} from '@forge/core';
import { workerRequestSchema, type WorkerRequest } from '../shared/ipcSchemas.js';

type ParentPort = {
  postMessage: (msg: unknown) => void;
  on: (event: 'message', cb: (e: { data: unknown }) => void) => void;
};

const parent: ParentPort =
  (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort ??
  ({
    postMessage: (msg) => {
      if (typeof process.send === 'function') process.send(msg);
    },
    on: (_event, cb) => {
      process.on('message', (data) => cb({ data }));
    },
  } as ParentPort);

function send(msg: unknown): void {
  parent.postMessage(msg);
}

function progress(message: string, info?: ProgressInfo): void {
  send({ type: 'progress', message, stage: info?.stage, current: info?.current, total: info?.total });
}

async function prepareFromSettings(settings: CloneSettings, auditImages = true) {
  if (!wantsBrand(settings)) return undefined;
  return prepareBrand({
    sourceRoot: settings.source,
    logo: settings.logo,
    mark: settings.mark,
    brandColors: settings.brandColors,
    oldColors: settings.oldColors,
    logoSlots: settings.logoSlots,
    keepImages: settings.keepImages,
    replaceColors: settings.keepColors ? false : true,
    writeKit: settings.writeBrandKit !== false,
    brandKitDir: settings.brandKitDir ?? 'brand',
    oldName: settings.oldName,
    aliases: settings.aliases,
    newName: settings.newName,
    exclude: settings.exclude,
    include: settings.include,
    auditImages,
    onProgress: progress,
  });
}

async function handle(req: WorkerRequest): Promise<void> {
  switch (req.type) {
    case 'cancel':
      // Main kills the process; this branch exists for schema completeness.
      send({ type: 'result', cancelled: true });
      return;

    case 'quickStats':
      send({ type: 'result', stats: quickStats(req.source) });
      return;

    case 'detectNames':
      send({ type: 'result', names: detectOldNames(req.source) });
      return;

    case 'scan': {
      const result = scan({
        source: req.settings.source,
        oldName: req.settings.oldName,
        oldArabicName: req.settings.oldArabicName,
        aliases: req.settings.aliases,
        exclude: req.settings.exclude,
        include: req.settings.include,
        onProgress: progress,
      });
      send({ type: 'result', report: result.report });
      return;
    }

    case 'prepareBrand': {
      const settings = req.settings as CloneSettings;
      mkdirSync(req.previewDir, { recursive: true });
      // The preview of the logos and colours does not show the audit.
      const brand = await prepareFromSettings(settings, false);
      if (!brand) {
        send({ type: 'result', brand: null, previews: null });
        return;
      }
      const previews = await writeBrandPreviews(brand, join(req.previewDir, 'brand'), settings.source);
      send({
        type: 'result',
        brand: brand.report,
        previews,
        palette: {
          primary: brand.report.palette.primary,
          accent: brand.report.palette.accent,
          neutral: brand.report.palette.neutral,
        },
      });
      return;
    }

    case 'dryRun':
    case 'run': {
      const settings = { ...(req.settings as CloneSettings), dryRun: req.type === 'dryRun' };
      const issues = validateSettings(settings);
      if (issues.length) {
        send({ type: 'error', code: 'validation', message: issues.map((i) => i.code).join(', '), issues });
        return;
      }

      mkdirSync(req.previewDir, { recursive: true });
      const brand = await prepareFromSettings(settings);

      const options = settingsToCloneOptions(
        // A real run keeps its report with the project (<target>/.forge), like the CLI.
        req.type === 'dryRun' ? { ...settings, reportDir: join(req.previewDir, 'report') } : settings,
        { brand, onProgress: progress },
      );
      const result = clone(options);
      let previews;
      if (brand) {
        previews = await writeBrandPreviews(brand, join(req.previewDir, 'brand'), settings.source);
      }
      const { reportFiles } = result;
      const html = req.type === 'run' && reportFiles ? await writeHtmlReport(result.report, dirname(reportFiles.json)) : undefined;
      send({
        type: 'result',
        report: { ...result.report, todo: todos(result.report) },
        reportFiles: reportFiles && { ...reportFiles, html },
        previews,
        brand: brand?.report ?? null,
      });
      return;
    }

    // Its own request: cancelling the builds keeps the finished project.
    case 'verify': {
      const report = readReport(req.reportDir);
      if (!report) throw new Error(`No report in ${req.reportDir}`);
      const section = await verify({
        root: req.root,
        timeoutMs: req.timeoutMs,
        // Set for this process only (see main); a build must not resolve modules from this app.
        env: { NODE_PATH: undefined },
        onProgress: progress,
      });
      const reportFiles = addVerification(report, section, req.reportDir);
      const html = await writeHtmlReport(report, req.reportDir);
      send({ type: 'result', report: { ...report, todo: todos(report) }, reportFiles: { ...reportFiles, html } });
      return;
    }
  }
}

parent.on('message', (event) => {
  const parsed = workerRequestSchema.safeParse(event.data);
  if (!parsed.success) {
    send({ type: 'error', code: 'bad_request', message: parsed.error.message });
    return;
  }
  void handle(parsed.data).catch((error: Error) => {
    send({ type: 'error', code: 'worker', message: error.message, stack: error.stack });
  });
});

send({ type: 'ready' });
