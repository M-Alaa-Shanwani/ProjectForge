# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in ProjectForge (such as path traversal, unsafe command execution, or accidental secret exposure in reports), please **do not** open a public issue.

Instead, report it privately via GitHub Security Advisories on this repository so it can be investigated and patched before public disclosure.

Please include:
- A description of the vulnerability and potential impact.
- Steps to reproduce or a minimal proof of concept.
- The version or commit SHA affected.

## Security Model Notes

- **Source folder is read-only:** ProjectForge never writes inside the source directory.
- **Verification builds (`--verify`):** Enabling build verification executes the target project's own package manager and build scripts (`dotnet`, `npm`, `yarn`, `pnpm`, `go`, `cargo`). Only enable `--verify` on repositories you trust.
- **Secrets in reports:** Newly generated secrets are never written to `report.html`, `report.md`, or `report.json`; discovered old secrets and hardcoded API keys are always masked.
