# ProjectForge

**Clone, smart-rename, sanitize, and auto-rebrand any codebase in seconds — zero leftovers, fresh secrets, matching brand kit.**

![ProjectForge Demo](assets/demo.gif)

ProjectForge turns any existing codebase into a clean starting point for a new project or white-label release. Pick a source folder (never modified), choose a new name and drop in a logo: ProjectForge handles case-aware renaming, secret & config sanitization, OKLCH palette extraction, logo slot replacement, and leftover verification across **any tech stack**.

> 🌐 **Website:** https://m-alaa-shanwani.github.io/ProjectForge/ · 📦 **Latest Release:** [v1.0.0](https://github.com/m-alaa-shanwani/ProjectForge/releases/latest) · 💬 **[Discussions](https://github.com/m-alaa-shanwani/ProjectForge/discussions)**

---

## Key Features

- **Smart Casing & Partial-Match Safety**
  - Renames files, folders, and contents across every casing convention simultaneously (`PascalCase`, `camelCase`, `kebab-case`, `snake_case`, `SCREAMING_SNAKE_CASE`, `UPPER_CASE`, dot, and Title Case) plus optional bilingual (e.g., Arabic) name pairs.
  - Preserves file encodings, BOMs, and line endings byte-for-byte.
  - Surfaces look-alike spellings and partial-word matches (e.g., `Car` vs `Cart`) with `--whole-word` protection so unrelated identifiers are never altered without your approval.
- **Logo-Based Auto-Rebranding & Live Preview**
  - Drop an SVG (preferred) or PNG/JPG logo and optional square mark; rasters on solid backgrounds are automatically keyed to transparent assets.
  - Extracts dominant brand hues into perceptual **OKLCH (50–950)** ramps, validates text and chart contrast (including color-vision deficiency checks), and replaces hard-coded brand colors in CSS, SCSS, Tailwind, JS/TS, and templates.
  - Detects and replaces existing logo, favicon, Apple touch icon, and Open Graph image slots at their original dimensions and formats, and outputs a ready-to-use `brand/` kit (`tokens.css`, `_tokens.scss`, `tailwind-theme.css`, `palette.json`, logo variants, and `index.html`).
- **Config, Secrets & Connection Hygiene**
  - Regenerates internal secrets, token signing keys, and development `.pfx` certificates.
  - Clears third-party API keys and client credentials from config files (`.env`, JSON settings, etc.) and flags them in a checklist.
  - Rewrites remote database connection strings (SQL Server, PostgreSQL, MySQL, MongoDB, Redis, AMQP) to `localhost` without old credentials so a clone never touches production data.
  - Remaps local dev ports to free ports across config and environment files while leaving standard service ports (`1433`, `5432`, `6379`, etc.) alone.
- **Dry-Run Mode & Verification Reports**
  - Every run produces a self-contained offline `report.html`, `report.md`, and `report.json` under `<target>/.forge/` (excluded from git) detailing replacements, leftover scans, masked hardcoded keys, flagged images, and optional build verification.
- **100% Stack-Agnostic**
  - Works out of the box on **.NET**, **Node.js / TypeScript**, **React / Next.js**, **Angular**, **Vue / Nuxt**, **PHP / Laravel**, **Python**, **Go**, **Rust**, or any generic folder—automatically skipping build or preset steps that don't apply to your project.

---

## Download

Pre-built Windows desktop installers (`ProjectForge-Setup-<version>.exe`) and portable executables (`ProjectForge.exe`) are published on the [GitHub Releases](https://github.com/m-alaa-shanwani/ProjectForge/releases) page.

> **Note on Windows SmartScreen:** Unsigned open-source builds may trigger a one-time SmartScreen prompt. Click **More info → Run anyway**, or build directly from source below.

---

## Build from Source

If you prefer to audit and build ProjectForge yourself (or run the CLI on Windows, macOS, or Linux):

### Prerequisites

- **Node.js 22+**
- **Git** (optional — if missing, cloning still works and only fresh-repo initialization is skipped)

### Setup & CLI Usage

```bash
git clone https://github.com/m-alaa-shanwani/ProjectForge.git
cd ProjectForge
npm install
npm run build
```

Run a non-destructive scan on a project:

```bash
npm run forge -- scan ./path/to/AcmeApp
```

Preview a clone with `--dry-run`, then execute:

```bash
npm run forge -- clone ./path/to/AcmeApp --new-name NovaApp --logo ./nova.svg --dry-run
npm run forge -- clone ./path/to/AcmeApp ./path/to/NovaApp --new-name NovaApp --logo ./nova.svg
```

Generate only a brand kit without cloning a repository:

```bash
npm run forge -- brand --logo ./nova.svg --name NovaApp --out ./brand-kit
```

Verify an existing cloned folder:

```bash
npm run forge -- verify ./path/to/NovaApp
```

### Desktop App (Electron Wizard)

Launch the desktop wizard in development mode:

```bash
npm run desktop
```

Build the Windows NSIS installer and portable `.exe` locally (`packages/desktop/release/`):

```bash
npm run desktop:dist
```

Run tests and typechecks:

```bash
npm test
npm run typecheck
```

---

## CLI Options Reference

| Flag | Description |
|---|---|
| `--new-name <name>` | New English project name (e.g., `NovaApp`) |
| `--old-name <name>` | Current project name (auto-detected from project manifests when omitted) |
| `--old-name-ar` / `--new-name-ar` | Optional Arabic name pair (provide both or neither) |
| `--alias <name>` | Additional spelling or typo of the old name (repeatable) |
| `--whole-word` | Replace only whole-word matches (recommended for short names like `Car` or `App`) |
| `--exclude` / `--include <glob>` | Extra ignore or force-keep path globs (repeatable) |
| `--dry-run` | Run full planning and generate a preview report without writing target files |
| `--no-git` | Skip initializing a fresh git repository in the target |
| `--overwrite` | Allow writing into a non-empty target directory |
| `--db-server <host>` | Target server for rewritten remote connection strings (default: `localhost`) |
| `--db-name <Key=Name>` | Override database name per connection string key (repeatable) |
| `--domain <old=new>` | Map domains across source files (repeatable) |
| `--port <old=new>` | Explicit port mapping override (repeatable) |
| `--keep-ports` / `--keep-secrets` / `--keep-credentials` | Opt out of specific config sanitization rules |
| `--no-config` | Skip the configuration sanitization stage |
| `--logo` / `--mark <file>` | New primary logo (SVG preferred) and optional square mark |
| `--brand-color <role=#hex>` | Override `primary`, `accent`, or `neutral` palette color |
| `--old-color <role=#hex>` | Hint old brand colors when automatic detection is weak |
| `--logo-slot` / `--keep-image <glob>` | Force-replace or exclude specific image paths |
| `--keep-colors` | Skip mapping old brand colors in code/stylesheets |
| `--no-brand-kit` / `--brand-kit-dir <dir>` | Skip generating the `brand/` kit or customize its folder name |
| `--verify` | Run auto-detected stack install/build checks after cloning (trusted projects only) |
| `--settings <file.json>` | Load options from a saved JSON profile |

---

## FAQ & Comparison

### ProjectForge vs. template generators (`dotnet new` / Yeoman / Cookiecutter)
Template generators require maintaining a separate tokenized template repository (with `{{ProjectName}}` placeholders) and syncing upstream bug fixes manually. **ProjectForge works directly on any live, finished repository**—so your reference app stays normal, runnable code while every clone gets smart case-aware renaming, fresh secrets, safe local database strings, and a new brand kit automatically.

### How does it avoid breaking words like `Car` vs `Cart`?
For short or common names, enable **Match whole words only** (`--whole-word` in CLI or the toggle in the **Names** step). ProjectForge also surfaces look-alike spellings and partial-word matches (like `Car` vs `Cart`) for explicit review—nothing gets silently corrupted inside unrelated identifiers without your approval.

### Does ProjectForge modify my source project?
No. Planning (`--dry-run`) and cloning treat the source directory as strictly read-only. All outputs are written to the new target folder along with an offline verification report (`<target>/.forge/report.html`).

### How are secrets, API keys, and databases handled?
- **Internal secrets & dev `.pfx` certs** are regenerated with new random values.
- **Third-party API credentials** in config files (`.env`, JSON settings) are cleared and flagged in a checklist.
- **Remote database connection strings** (SQL Server, PostgreSQL, MySQL, MongoDB, Redis, AMQP) are rewritten to `localhost` without old credentials so clones never touch production data.
- **Hardcoded keys in source code** are detected and listed masked in the report without breaking builds.

---

## Suggested GitHub Topics

`white-label` `project-cloner` `code-renamer` `rebranding` `developer-tools` `scaffolding` `boilerplate` `electron` `cli` `automation` `dotnet` `react` `angular` `tailwindcss` `open-source` `rename-tool` `design-tokens` `branding` `typescript` `cross-stack`

---

## Contributing, Changelog & Security

- Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md).
- Release history lives in [CHANGELOG.md](CHANGELOG.md).
- Found a security issue? Please check [SECURITY.md](SECURITY.md) before opening a public issue.
- Questions or ideas? Join [GitHub Discussions](https://github.com/m-alaa-shanwani/ProjectForge/discussions).
- Licensed under the [MIT License](LICENSE).
