# Changelog

All notable changes to **ProjectForge** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-14

### Added
- **Smart Casing & Naming Engine (`@forge/core`):** Single-pass renaming across `PascalCase`, `camelCase`, `kebab-case`, `snake_case`, `SCREAMING_SNAKE_CASE`, `UPPER_CASE`, dot, Title, and optional Arabic name pairs while preserving encodings, BOMs, and line endings byte-for-byte.
- **Whole-Word & Partial-Match Safety:** `--whole-word` option (and Desktop UI toggle), short-name advisory warnings, and look-alike/partial-match alias suggestions (`Car` vs `Cart`).
- **Logo-Based Auto-Rebranding:** SVG & raster logo ingestion, solid-background keying, perceptual OKLCH (50–950) palette ramps, WCAG/CVD validation, automatic logo/favicon/OG slot replacement, and `brand/` kit output (`tokens.css`, `_tokens.scss`, `tailwind-theme.css`, `palette.json`, `index.html`, plus `primeng-preset.ts` when PrimeNG is detected).
- **Config & Secret Hygiene:** Internal secret rotation, self-signed `.pfx` regeneration, credential clearing, remote database connection rewriting to `localhost`, and free local port remapping.
- **Dry-Run & Offline Verification Reports:** Generates `report.html`, `report.md`, and `report.json` under `<target>/.forge/`, plus masked hardcoded API key scanning, image audit, and optional stack-aware build verification (`--verify`).
- **Cross-Stack Support:** Manifest detection and build profiles across .NET, Node.js, React, Next.js, Angular, Vue, PHP/Laravel, Python, Go, Rust, and generic folders.
- **Desktop Wizard (`@forge/desktop`) & CLI (`@forge/cli`):** 8-step Electron + Fluent UI wizard (English LTR & Arabic RTL, light/dark themes) and headless CLI, packaged with Windows NSIS installer and portable `.exe` via GitHub Actions.
