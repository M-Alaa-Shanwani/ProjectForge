# Contributing to ProjectForge

Thank you for your interest in contributing to ProjectForge!

## Development Setup

1. Ensure you have **Node.js 22+** and **Git** installed.
2. Fork and clone the repository:
   ```bash
   git clone https://github.com/m-alaa-shanwani/ProjectForge.git
   cd ProjectForge
   npm install
   ```
3. Build and run the test suite:
   ```bash
   npm run build
   npm test
   npm run typecheck
   ```

## Workspace Structure

- `packages/core` (`@forge/core`) — Core planning, renaming, config sanitization, brand extraction, and verification engine (no UI dependencies).
- `packages/cli` (`@forge/cli`) — Command-line wrapper around `@forge/core`.
- `packages/desktop` (`@forge/desktop`) — Electron + React + Fluent UI desktop wizard driving `@forge/core` in a utility worker process.

## Guidelines

- Keep core engine behavior **framework-agnostic** and avoid hardcoding assumptions tied to a single stack or local machine path.
- Never write or modify the source folder during planning or cloning; `planClone` must remain side-effect-free.
- Add or update Vitest tests in `packages/core/test/` or `packages/desktop/test/` for any bug fix or feature.
- Ensure `npm test`, `npm run typecheck`, and `npm run build` all pass before opening a pull request.
