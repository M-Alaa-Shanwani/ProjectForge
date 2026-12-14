/**
 * One page anyone can open: no network, no file next to it, Arabic and English. Every value that comes
 * from the project is escaped, and the page's own policy forbids any request.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import sharp from 'sharp';
import { decodeIco, rgbaToPng } from '../brand/logo.js';
import type { CheckResult } from '../verification/verify.js';
import { HTML_STRINGS, type HtmlKey } from './htmlStrings.js';
import { KEY_LABELS, type RunReport } from './report.js';

export type Thumbs = Map<string, string>;

const MAX_THUMBS = 60;
const THUMB_EDGE = 160;

export const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);

const t = (key: HtmlKey): string => `<span class="en" lang="en">${escapeHtml(HTML_STRINGS.en[key])}</span><span class="ar" lang="ar">${escapeHtml(HTML_STRINGS.ar[key])}</span>`;
/** A value of the project: kept in its own reading direction. */
const v = (value: unknown): string => `<bdi>${escapeHtml(value)}</bdi>`;
const path = (value: unknown): string => `<bdi class="path">${escapeHtml(value)}</bdi>`;

interface Todo {
  key: HtmlKey;
  bad: boolean;
  count: number;
  anchor: string;
}

/** Local clock time, the same in every language. */
function localTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function todos(r: RunReport): Todo[] {
  const list: Todo[] = [];
  const add = (key: HtmlKey, count: number, anchor: string, bad = false): void => {
    if (count) list.push({ key, count, anchor, bad });
  };
  const checks = r.verification?.checks ?? [];
  // A project covered by another one has nothing to run.
  const idle = (c: CheckResult): boolean => c.status === 'notRun' && !/nearer the root/.test(c.reason ?? '');
  add('todoBuild', checks.filter((c) => c.status === 'failed').length, 'builds', true);
  add('todoNotRun', checks.filter((c) => c.status === 'cancelled' || idle(c)).length, 'builds');
  add('todoLeft', r.totals.leftovers, 'leftovers', true);
  add('todoSkipped', r.skipped.length, 'notes', true);
  const flagged = r.brand?.imageAudit?.flagged ?? [];
  add('todoImages', flagged.filter((f) => f.level === 'likely').length, 'images');
  add('todoKeys', r.keys?.length ?? 0, 'keys');
  add('todoCreds', r.configChanges.filter((c) => c.kind === 'credential' && c.after === '(empty)').length, 'config');
  add('todoAlias', r.aliasSuggestions.length, 'leftovers');
  add('todoLook', flagged.filter((f) => f.level === 'byEye').length, 'images');
  return list;
}

function table(heads: HtmlKey[], rows: string[][], max = 200): string {
  if (!rows.length) return '';
  const body = rows.slice(0, max).map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  const more = rows.length > max ? `<p class="soft">+${rows.length - max} ${t('more')}</p>` : '';
  return `<div class="scroll"><table><thead><tr>${heads.map((h) => `<th>${t(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>${more}`;
}

const section = (id: string, key: HtmlKey, inner: string, count?: number): string =>
  `<section id="${id}"><h2>${t(key)}${count ? ` <span class="count">${count}</span>` : ''}</h2>${inner}</section>`;

const details = (summary: string, count: number, inner: string): string =>
  `<details><summary>${summary} <span class="count">${count}</span></summary>${inner}</details>`;

function builds(r: RunReport): string {
  const ver = r.verification;
  if (!ver) return r.mode === 'clone' ? section('builds', 'builds', `<p>${t('noBuilds')}</p>`) : '';
  const rows = ver.checks.map((c) => [
    path(c.project),
    `<code dir="ltr">${escapeHtml(c.command)}</code>${c.reason || c.note ? `<br><span class="soft" dir="auto">${v([c.reason, c.note].filter(Boolean).join(' '))}</span>` : ''}`,
    `<span class="state ${c.status}">${t(c.status)}</span>`,
    `<bdi>${(c.durationMs / 1000).toFixed(1)} s</bdi>`,
  ]);
  const failed = ver.checks
    .filter((c) => c.status === 'failed')
    .map((c) => `<h3>${path(c.project)}</h3><pre dir="ltr">${escapeHtml((c.errors?.length ? c.errors : (c.tail ?? [])).join('\n'))}</pre>${c.log ? `<p class="soft">${t('log')}: ${path(c.log)}</p>` : ''}`)
    .join('');
  const changed = ver.changedFiles?.length
    ? details(t('changed'), ver.changedFiles.length, `<ul>${ver.changedFiles.slice(0, 100).map((f) => `<li>${path(f)}</li>`).join('')}</ul>`)
    : '';
  const notes = ver.notes.map((n) => `<p class="soft">${v(n)}</p>`).join('');
  return section('builds', 'builds', table(['project', 'checkCol', 'result', 'time'], rows) + failed + changed + notes);
}

function leftovers(r: RunReport): string {
  const alias = r.aliasSuggestions.length
    ? `<h3>${t('todoAlias')}</h3>${table(['match', 'file'], r.aliasSuggestions.slice(0, 20).map((a) => [`${v(a.word)} <span class="count">${a.occurrences}</span>`, path(a.exampleFile)]))}`
    : '';
  if (r.mode === 'verify') return section('leftovers', 'leftovers', `<p>${t('notChecked')}</p>`);
  const list = r.leftovers.length
    ? table(['file', 'line', 'match'], r.leftovers.map((l) => [path(l.path), String(l.line || '—'), `${v(l.match)} <span class="soft">${v(l.context)}</span>`]))
    : `<p>${t('noLeftovers')}</p>`;
  return section('leftovers', 'leftovers', list + alias, r.totals.leftovers);
}

const picture = (thumbs: Thumbs, key: string): string =>
  thumbs.has(key) ? `<img src="${thumbs.get(key)!}" alt="" loading="lazy">` : '<span class="soft">—</span>';

function images(r: RunReport, thumbs: Thumbs): string {
  const audit = r.brand?.imageAudit;
  if (!audit) return '';
  const cards = audit.flagged
    .map(
      (f) =>
        `<li><div class="pic">${picture(thumbs, 'flag:' + f.path)}</div><span class="state ${f.level === 'likely' ? 'failed' : 'notRun'}">${t(f.level)}</span><span class="soft">${t(f.reason)}${f.copies?.length ? ` · ${f.copies.length} ${t('copies')}` : ''}</span>${path(f.target ?? f.path)}</li>`,
    )
    .join('');
  return section('images', 'images', cards ? `<p class="soft">${t('imagesLead')}</p><ul class="cards">${cards}</ul>` : `<p>${t('noImages')}</p>`, audit.flagged.length);
}

function brand(r: RunReport, thumbs: Thumbs): string {
  const b = r.brand;
  if (!b) return '';
  const hex = (value: string): string => (/^#[0-9a-f]{6}$/i.test(value) ? value : '#888888');
  const swatch = (key: HtmlKey, value: string): string =>
    `<li><i style="background:${hex(value)}"></i><span>${t(key)}</span><code dir="ltr">${escapeHtml(value)}</code></li>`;
  const logos = b.slotsReplaced
    .filter((s) => thumbs.has('after:' + s.path))
    .map(
      (s) =>
        `<li><div class="pair"><div class="pic">${picture(thumbs, 'before:' + s.path)}</div><div class="pic">${picture(thumbs, 'after:' + s.path)}</div></div>${path(s.path)}</li>`,
    )
    .join('');
  const colours = table(['before', 'after'], b.colourMappings.slice(0, 200).map((m) => [m.oldHex, m.newHex].map((c) => `<span class="dot" style="background:${hex(c)}"></span><code dir="ltr">${escapeHtml(c)}</code>`)));
  return section(
    'brand',
    'brand',
    `<ul class="swatches">${swatch('primary', b.palette.primary)}${swatch('accent', b.palette.accent)}${swatch('neutral', b.palette.neutral)}</ul>` +
      (logos ? `<h3>${t('logos')}</h3><ul class="cards wide">${logos}</ul>` : '') +
      (b.colourMappings.length ? details(t('colours'), b.colourMappings.length, colours) : ''),
  );
}

function config(r: RunReport): string {
  const kinds = ['credential', 'secret', 'connectionString', 'port', 'domain', 'certificate', 'devDefault'] as const;
  const blocks = kinds
    .map((kind) => {
      const items = r.configChanges.filter((c) => c.kind === kind);
      if (!items.length) return '';
      const rows = items.map((c) => [path(c.path), path(c.location), v(c.before), v(c.after), v(c.note ?? '')]);
      return details(t(kind), items.length, table(['file', 'where', 'before', 'after', 'note'], rows));
    })
    .join('');
  return blocks ? section('config', 'config', `<p class="soft">${t('configLead')}</p>${blocks}`) : '';
}

export function renderHtml(r: RunReport, thumbs: Thumbs = new Map()): string {
  const list = todos(r);
  const state = r.mode === 'dry-run' || r.mode === 'scan' ? 'preview' : list.some((x) => x.bad) || r.exitCode !== 0 ? 'bad' : list.length ? 'check' : 'clean';
  const name = r.names.newName ? `${v(r.names.oldName)} <span class="arrow"></span> ${v(r.names.newName)}` : v(r.names.oldName);
  const arabic = r.names.newArabicName ? `<p class="arabic">${v(r.names.oldArabicName)} <span class="arrow"></span> ${v(r.names.newArabicName)}</p>` : '';
  const stat = (key: HtmlKey, value: number | string): string => `<li><b dir="ltr">${escapeHtml(typeof value === 'number' ? value.toLocaleString('en-US') : value)}</b>${t(key)}</li>`;
  const stats =
    r.mode === 'verify'
      ? ''
      : `<ul class="stats">${stat('files', r.totals.filesKept)}${stat('replacements', r.totals.replacements)}${stat('paths', r.totals.pathsRenamed)}${stat('leftoversStat', r.totals.leftovers)}${stat('duration', `${(r.durationMs / 1000).toFixed(1)} s`)}</ul>`;
  const keyRows = (r.keys ?? []).map((k) => [path(k.path), String(k.line), v(KEY_LABELS[k.kind] ?? k.kind), `<code dir="ltr">${escapeHtml(k.masked)}</code>`]);
  const notes = [...r.skipped.map((s) => `${s.path}: ${s.reason}`), ...r.warnings];

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(r.names.newName ?? r.names.oldName)}</title>
<style>${STYLE}</style>
</head>
<body>
<header>
<div class="bar"><span>ProjectForge · ${t('title')}</span><button type="button" id="lang">${t('other')}</button></div>
<h1>${name}</h1>${arabic}
<p class="verdict ${state}">${t(state)}</p>
<dl><div><dt>${t('from')}</dt><dd>${path(r.source)}</dd></div>${r.target ? `<div><dt>${t('to')}</dt><dd>${path(r.target)}</dd></div>` : ''}<div><dt>${t('date')}</dt><dd><bdi>${escapeHtml(localTime(r.startedAt))}</bdi></dd></div></dl>
</header>
<main>
${stats}
${list.length ? `<section id="todo"><h2>${t('todo')}</h2><ol class="todo">${list.map((x) => `<li class="${x.bad ? 'bad' : ''}"><a href="#${x.anchor}">${t(x.key)}</a> <span class="count">${x.count}</span></li>`).join('')}</ol></section>` : ''}
${builds(r)}
${leftovers(r)}
${r.keys ? section('keys', 'keys', keyRows.length ? `<p class="soft">${t('keysLead')}</p>${table(['file', 'line', 'kind', 'value'], keyRows)}` : `<p>${t('noKeys')}</p>`, keyRows.length) : ''}
${images(r, thumbs)}
${brand(r, thumbs)}
${config(r)}
${notes.length ? section('notes', 'warnings', `<ul>${notes.slice(0, 100).map((n) => `<li>${v(n)}</li>`).join('')}</ul>`) : ''}
</main>
<footer>${escapeHtml(r.tool)}</footer>
<script>document.getElementById('lang').onclick=function(){var h=document.documentElement,en=h.lang==='ar';h.lang=en?'en':'ar';h.dir=en?'ltr':'rtl'}</script>
</body>
</html>
`;
}

const STYLE = `
:root{--frame:#0c343c;--ink:#10272c;--soft:#51686d;--page:#fff;--panel:#edf4f5;--line:#d5e2e4;--brand:#0b6b7a;--good:#17694a;--good-bg:#dcf3e8;--warn:#8a5200;--warn-bg:#fff0d6;--bad:#a52a1b;--bad-bg:#fde4df}
@media (prefers-color-scheme:dark){:root{--ink:#e6f0f1;--soft:#9db4b8;--page:#0a1b20;--panel:#112a30;--line:#23424a;--brand:#7cc4d0;--good:#7fdcae;--good-bg:#12392a;--warn:#ffc978;--warn-bg:#3d2c0c;--bad:#ff9f8f;--bad-bg:#43190f}}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--page);color:var(--ink);font:15px/1.6 'Segoe UI',Tahoma,system-ui,sans-serif}
html[lang=ar] .en,html[lang=en] .ar{display:none}
header{background:var(--frame);color:#fff;padding:22px max(24px,calc(50vw - 480px)) 26px}
.bar{display:flex;justify-content:space-between;align-items:center;font-size:14px;color:#b9d2d6}
button{font:inherit;color:#fff;background:none;border:1px solid #4a757d;border-radius:99px;padding:4px 14px;cursor:pointer}
button:hover{background:#15474f}
:focus-visible{outline:2px solid #ff7a59;outline-offset:2px}
h1{font-size:34px;line-height:1.25;margin:18px 0 0;font-weight:600;overflow-wrap:anywhere}
.arabic{font-size:20px;margin:2px 0 0;color:#b9d2d6}
.arrow::before{content:'→';color:#ff7a59}
[dir=rtl] .arrow::before{content:'←'}
.verdict{display:inline-block;margin:16px 0;padding:8px 18px;border-radius:12px;font-size:19px;font-weight:600}
.verdict.clean{background:#dcf3e8;color:#17694a}.verdict.check,.verdict.preview{background:#fff0d6;color:#7a4800}.verdict.bad{background:#fde4df;color:#a52a1b}
dl{display:flex;flex-wrap:wrap;gap:6px 28px;margin:0;font-size:14px}
dl div{display:flex;gap:8px;min-width:0}dt{color:#b9d2d6}dd{margin:0;overflow-wrap:anywhere}
main{max-width:1008px;margin:0 auto;padding:24px}
ul{padding-inline-start:20px}
.stats{list-style:none;padding:0;margin:0 0 8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}
.stats li{background:var(--panel);border-radius:14px;padding:14px 16px;color:var(--soft);font-size:14px}
.stats b{display:block;font-size:24px;line-height:1.2;color:var(--ink)}
[dir=rtl] .stats b{text-align:right}
section{margin-top:34px;scroll-margin-top:12px}
h2{font-size:20px;margin:0 0 10px;font-weight:600}h3{font-size:16px;margin:18px 0 8px;font-weight:600}
.count{display:inline-block;align-self:center;flex:none;min-width:24px;padding:0 8px;border-radius:99px;background:var(--panel);color:var(--soft);font-size:13px;text-align:center;font-weight:400}
.todo{margin:0;padding:0;list-style:none;display:grid;gap:6px}
.todo li{display:flex;justify-content:space-between;gap:12px;padding:10px 16px;border-radius:12px;background:var(--warn-bg)}
.todo li.bad{background:var(--bad-bg)}
.todo .count{background:var(--page)}
a{color:inherit}
.soft{color:var(--soft);font-size:14px}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:12px}
table{border-collapse:collapse;width:100%;font-size:14px}
th{text-align:start;font-weight:600;background:var(--panel);padding:8px 14px;white-space:nowrap}
td{padding:8px 14px;border-top:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}
.path,code{font-family:Consolas,'Courier New',monospace;font-size:13px;overflow-wrap:anywhere}
.state{display:inline-block;padding:1px 10px;border-radius:99px;font-size:13px;white-space:nowrap;background:var(--panel)}
.state.passed{background:var(--good-bg);color:var(--good)}.state.failed{background:var(--bad-bg);color:var(--bad)}.state.notRun,.state.cancelled{background:var(--warn-bg);color:var(--warn)}
pre{background:var(--panel);padding:14px;border-radius:12px;overflow:auto;max-height:340px;font-size:13px;margin:0;white-space:pre-wrap}
details{margin-top:8px;border:1px solid var(--line);border-radius:12px;padding:10px 14px}
summary{cursor:pointer;font-weight:600}details .scroll{margin-top:10px}
.cards{list-style:none;padding:0;margin:12px 0 0;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:14px}
.cards.wide{grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.cards li{display:grid;gap:6px;justify-items:start;align-content:start;padding:12px;border-radius:14px;background:var(--panel);min-width:0}
.cards li>*{max-width:100%}
.pic{width:100%;height:110px;border-radius:10px;display:grid;place-items:center;overflow:hidden;background:repeating-conic-gradient(#8b999d 0 25%,#9aa7ab 0 50%) 0 0/14px 14px}
.pic img{max-width:90%;max-height:96px;object-fit:contain}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%}
.swatches{list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:12px}
.swatches li{display:grid;gap:2px}.swatches i{width:120px;height:56px;border-radius:12px;border:1px solid var(--line)}
.dot{display:inline-block;width:14px;height:14px;border-radius:4px;vertical-align:-2px;margin-inline-end:8px;border:1px solid var(--line)}
footer{padding:26px;text-align:center;color:var(--soft);font-size:13px}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
.scroll table{min-width:640px}
@media print{header{background:none;color:#000;padding:0}.bar button{display:none}.bar,dt,.arabic{color:#444}section,.cards li,tr{break-inside:avoid}main{padding:0;max-width:none}pre{max-height:none}}
`;

async function thumb(file: string): Promise<string | undefined> {
  try {
    let bytes: Buffer = readFileSync(file);
    const ext = extname(file).toLowerCase();
    if (ext === '.ico') {
      const largest = (await decodeIco(bytes)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!largest) return undefined;
      bytes = await rgbaToPng(largest);
    }
    const png = await sharp(bytes).resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside', withoutEnlargement: true }).png({ palette: true }).toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return undefined;
  }
}

/** Small pictures for the report: flagged images first, then replaced logos. */
export async function reportThumbs(r: RunReport): Promise<Thumbs> {
  const thumbs: Thumbs = new Map();
  const wanted: Array<[string, string]> = [];
  for (const f of r.brand?.imageAudit?.flagged ?? []) wanted.push(['flag:' + f.path, join(r.source, f.path)]);
  if (r.mode === 'clone' && r.target) {
    const targets = new Map([...r.renamedPaths.map((p) => [p.from, p.to] as const)]);
    for (const s of r.brand?.slotsReplaced ?? []) {
      wanted.push(['after:' + s.path, join(r.target, targets.get(s.path) ?? s.path)], ['before:' + s.path, join(r.source, s.path)]);
    }
  }
  for (const [key, file] of wanted.slice(0, MAX_THUMBS)) {
    const data = await thumb(file);
    if (data) thumbs.set(key, data);
  }
  return thumbs;
}

export async function writeHtmlReport(report: RunReport, directory: string): Promise<string> {
  const file = join(directory, 'report.html');
  writeFileSync(file, renderHtml(report, await reportThumbs(report)), 'utf8');
  return file;
}
