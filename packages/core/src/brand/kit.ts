/**
 * Brand kit files: logo variants, favicon, touch icon, og image, palette.json,
 * CSS/SCSS/Tailwind tokens, optional framework preset, and a self-contained identity page.
 */
import sharp from 'sharp';
import { chooseChartPair } from './chart.js';
import { fromHex, toHex } from './color.js';
import { renderLogo, variantLogo, writeIco, type LoadedLogo } from './logo.js';
import { rampToHexMap, type Palette, type RoleName } from './ramp.js';
import { nearestPassingStep, type ValidationReport } from './validate.js';

export interface KitFile {
  /** Relative path under the kit directory (e.g. logo/wordmark-light.svg). */
  path: string;
  content: Buffer;
}

export interface KitOptions {
  wordmark: LoadedLogo;
  mark: LoadedLogo;
  palette: Palette;
  brandName?: string;
  includePrimeNg?: boolean;
}

export async function buildBrandKit(options: KitOptions): Promise<KitFile[]> {
  const { wordmark, mark, palette } = options;
  const files: KitFile[] = [];
  const name = options.brandName ?? 'Brand';

  const variants: Array<{ logo: LoadedLogo; kind: 'wordmark' | 'mark'; variant: 'light' | 'dark' }> = [
    { logo: variantLogo(wordmark, 'onLight'), kind: 'wordmark', variant: 'light' },
    { logo: variantLogo(wordmark, 'onDark'), kind: 'wordmark', variant: 'dark' },
    { logo: variantLogo(mark, 'onLight'), kind: 'mark', variant: 'light' },
    { logo: variantLogo(mark, 'onDark'), kind: 'mark', variant: 'dark' },
  ];

  for (const v of variants) {
    const base = `logo/${v.kind}-${v.variant}`;
    if (v.logo.svg) files.push({ path: `${base}.svg`, content: Buffer.from(v.logo.svg, 'utf8') });
    const png = await renderLogo(v.logo, {
      width: v.kind === 'mark' ? 512 : 800,
      height: v.kind === 'mark' ? 512 : 300,
      format: 'png',
    });
    files.push({ path: `${base}.png`, content: png });
  }

  const markLight = variantLogo(mark, 'onLight');
  const icoEntries = [];
  for (const s of [16, 32, 48, 64, 128, 256]) {
    icoEntries.push({
      width: s,
      height: s,
      png: await renderLogo(markLight, { width: s, height: s, format: 'png' }),
    });
  }
  files.push({ path: 'favicon.ico', content: writeIco(icoEntries) });
  files.push({
    path: 'apple-touch-icon.png',
    content: await renderLogo(markLight, { width: 180, height: 180, format: 'png' }),
  });

  const ogBg = palette.neutral.hex(50);
  const ogWordmark = await renderLogo(variantLogo(wordmark, 'onLight'), {
    width: 900,
    height: 280,
    format: 'png',
    background: 'transparent',
  });
  const og = await sharp({
    create: { width: 1200, height: 630, channels: 3, background: ogBg },
  })
    .composite([{ input: ogWordmark, gravity: 'centre' }])
    .png()
    .toBuffer();
  files.push({ path: 'og-image.png', content: og });

  const chart = chooseChartPair(palette);
  const textPrimary = nearestPassingStep(palette.primary, 700, {
    mode: 'light',
    surface: fromHex('#ffffff'),
    asText: true,
  });

  const paletteJson = {
    name,
    roles: {
      primary: { anchor: palette.primary.anchorHex, anchorStep: palette.primary.anchorStep, ramp: rampToHexMap(palette.primary) },
      accent: { anchor: palette.accent.anchorHex, anchorStep: palette.accent.anchorStep, ramp: rampToHexMap(palette.accent) },
      neutral: { anchor: palette.neutral.anchorHex, anchorStep: palette.neutral.anchorStep, ramp: rampToHexMap(palette.neutral) },
      success: rampToHexMap(palette.success),
      warning: rampToHexMap(palette.warning),
      error: rampToHexMap(palette.error),
      info: rampToHexMap(palette.info),
    },
    usage: {
      chart: chart.pair,
      text: toHex(textPrimary.color),
      surface: { light: '#ffffff', dark: palette.neutral.hex(950) },
    },
  };
  files.push({ path: 'palette.json', content: Buffer.from(JSON.stringify(paletteJson, null, 2), 'utf8') });
  files.push({ path: 'tokens.css', content: Buffer.from(renderCssTokens(palette, name), 'utf8') });
  files.push({ path: '_tokens.scss', content: Buffer.from(renderCssTokens(palette, name).replace(/^\/\*/, '//').replace(/\*\/\n/, '\n'), 'utf8') });
  files.push({ path: 'tailwind-theme.css', content: Buffer.from(renderTailwindTheme(palette, name), 'utf8') });
  if (options.includePrimeNg) {
    files.push({ path: 'primeng-preset.ts', content: Buffer.from(renderPrimeNgPreset(palette, name), 'utf8') });
  }

  files.push({
    path: 'index.html',
    content: Buffer.from(
      renderIdentityPage({
        name,
        palette,
        chart: chart.pair,
        text: toHex(textPrimary.color),
        light: chart.light,
        dark: chart.dark,
      }),
      'utf8',
    ),
  });

  return files;
}

function renderCssTokens(palette: Palette, name: string): string {
  const lines = [`/* ${name} brand tokens */`, ':root {'];
  for (const role of ['primary', 'accent', 'neutral', 'success', 'warning', 'error', 'info'] as RoleName[]) {
    const ramp = palette[role];
    for (const step of ramp.steps) lines.push(`  --${role}-${step}: ${ramp.hex(step)};`);
  }
  lines.push(`  --brand-primary: ${palette.primary.anchorHex};`);
  lines.push(`  --brand-accent: ${palette.accent.anchorHex};`);
  lines.push('}');
  return lines.join('\n') + '\n';
}

function renderTailwindTheme(palette: Palette, name: string): string {
  const lines = [`/* ${name} Tailwind CSS v4 theme tokens */`, '@theme {'];
  for (const role of ['primary', 'accent', 'neutral', 'success', 'warning', 'error', 'info'] as RoleName[]) {
    const ramp = palette[role];
    for (const step of ramp.steps) lines.push(`  --color-${role}-${step}: ${ramp.hex(step)};`);
  }
  lines.push(`  --color-brand-primary: ${palette.primary.anchorHex};`);
  lines.push(`  --color-brand-accent: ${palette.accent.anchorHex};`);
  lines.push('}');
  return lines.join('\n') + '\n';
}

function renderPrimeNgPreset(palette: Palette, name: string): string {
  const primary: Record<string, string> = {};
  for (const step of palette.primary.steps) primary[String(step)] = palette.primary.hex(step);
  primary['500'] = palette.primary.anchorHex;
  const surface: Record<string, string> = {};
  for (const step of palette.neutral.steps) surface[String(step)] = palette.neutral.hex(step);
  const id = name.replace(/[^A-Za-z0-9]/g, '') || 'Brand';

  return `/** ${name} PrimeNG preset (Aura). */
import { definePreset } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';

export const ${id}Preset = definePreset(Aura, {
  semantic: {
    primary: ${JSON.stringify(primary, null, 2)},
    colorScheme: {
      light: { surface: ${JSON.stringify(surface, null, 2)} },
      dark: { surface: ${JSON.stringify(surface, null, 2)} },
    },
  },
});
`;
}

function renderIdentityPage(opts: {
  name: string;
  palette: Palette;
  chart: [string, string];
  text: string;
  light: ValidationReport;
  dark: ValidationReport;
}): string {
  const rampRow = (role: RoleName) => {
    const ramp = opts.palette[role];
    return `<div class="ramp"><h3>${role}</h3><div class="swatches">${ramp.steps
      .map(
        (s) =>
          `<div class="swatch" style="background:${ramp.hex(s)}" title="${s}${s === ramp.anchorStep ? ' anchor' : ''}"><span>${s}</span></div>`,
      )
      .join('')}</div></div>`;
  };
  const checks = (report: ValidationReport) =>
    `<ul>${report.checks.map((c) => `<li class="${c.state}">[${c.state}] ${c.name}: ${escapeHtml(c.detail)}</li>`).join('')}</ul>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(opts.name)} identity</title>
<style>
  body{font-family:Segoe UI,system-ui,sans-serif;margin:2rem;background:#fafafa;color:#1a1a1a}
  h1{font-size:2rem;margin:0 0 1rem}
  .logos{display:flex;gap:2rem;flex-wrap:wrap;margin:1.5rem 0}
  .logos figure{margin:0;padding:1.5rem;border-radius:8px}
  .logos .light{background:#fff;border:1px solid #ddd}
  .logos .dark{background:#1a1a1a;color:#fff}
  .logos img{max-height:64px;max-width:240px}
  .ramp{margin:1rem 0}.swatches{display:flex;gap:2px}
  .swatch{width:56px;height:56px;display:flex;align-items:flex-end;justify-content:center;font-size:10px;color:#fff;text-shadow:0 0 2px #000}
  .pass{color:#2e7d32}.fail{color:#c62828}.warn{color:#ed6c02}
  .roles{display:flex;gap:1rem;margin:1rem 0;flex-wrap:wrap}
  .role{width:120px;height:80px;border-radius:8px;display:flex;align-items:end;padding:8px;color:#fff;font-weight:600}
</style>
</head>
<body>
  <h1>${escapeHtml(opts.name)}</h1>
  <p>Brand kit — open this file in a browser. Logos, ramps and validation.</p>
  <div class="logos">
    <figure class="light"><img src="logo/wordmark-light.png" alt="wordmark light"/><figcaption>Wordmark · light</figcaption></figure>
    <figure class="dark"><img src="logo/wordmark-dark.png" alt="wordmark dark"/><figcaption>Wordmark · dark</figcaption></figure>
    <figure class="light"><img src="logo/mark-light.png" alt="mark light"/><figcaption>Mark · light</figcaption></figure>
    <figure class="dark"><img src="logo/mark-dark.png" alt="mark dark"/><figcaption>Mark · dark</figcaption></figure>
  </div>
  <div class="roles">
    <div class="role" style="background:${opts.palette.primary.anchorHex}">primary</div>
    <div class="role" style="background:${opts.palette.accent.anchorHex}">accent</div>
    <div class="role" style="background:${opts.chart[0]}">chart 1</div>
    <div class="role" style="background:${opts.chart[1]}">chart 2</div>
    <div class="role" style="background:${opts.text}">text</div>
  </div>
  ${rampRow('primary')}
  ${rampRow('accent')}
  ${rampRow('neutral')}
  <h2>Validation · light</h2>
  ${checks(opts.light)}
  <h2>Validation · dark</h2>
  ${checks(opts.dark)}
</body>
</html>
`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
