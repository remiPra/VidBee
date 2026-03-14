# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

VidBee is a video downloader supporting 1000+ sites via yt-dlp. It ships as an Electron desktop app, a Docker-ready web+API stack, a browser extension, and a docs site — all in one pnpm monorepo.

## Common Commands

```bash
# Install dependencies
pnpm install

# Development
pnpm run dev:desktop          # Electron desktop app (hot reload)
pnpm run dev:api              # API server only (port 3100)
pnpm run dev:web              # Web frontend only (proxies /rpc, /events, /images to API)
pnpm run start:web            # API + Web together (recommended for web dev)
pnpm run dev:docs             # Documentation site
pnpm run dev:extension        # Browser extension

# Code quality
pnpm run check                # Biome lint+format check (desktop)
pnpm run check:api            # Biome check for API
pnpm run check:web            # Biome check for web
pnpm run typecheck            # TypeScript type checking
pnpm run check:i18n           # Validate i18n key completeness
pnpm dlx ultracite fix        # Auto-fix formatting/lint issues (run before committing)

# Building
pnpm run build                # Production build (desktop)
pnpm run build:win / build:mac / build:linux  # Platform-specific desktop builds
pnpm run build:web            # Web production build
docker compose up -d --build  # Docker deployment (API + Web)

# Testing
pnpm --filter ./apps/web run test   # Web app tests (Vitest)

# Database
pnpm run db:generate          # Generate Drizzle migrations
pnpm run db:migrate           # Run migrations
```

## Architecture

### Monorepo Layout

| Path | What | Stack |
|------|------|-------|
| `apps/desktop` | Electron desktop app | Electron 38, React 19, electron-vite, Jotai, electron-ipc-decorator |
| `apps/api` | REST + RPC backend | Fastify 5, oRPC, Better-SQLite3, Drizzle ORM |
| `apps/web` | Web frontend | TanStack Start, React 19, oRPC client, Tailwind CSS 4 |
| `apps/docs` | Documentation site | Next.js, Fumadocs |
| `apps/extension` | Browser extension | WXT, React |
| `packages/downloader-core` | Shared download logic, types, oRPC contract | yt-dlp-wrap-plus, Zod |
| `packages/db` | Database schema (Drizzle) | drizzle-orm, better-sqlite3 |
| `packages/i18n` | i18n config and locale files | i18next, react-i18next |
| `packages/ui` | Shared component library | Radix UI, Tailwind, lucide-react |

### oRPC Contract System

The API-Web communication is type-safe via oRPC:
1. **Contract** defined in `packages/downloader-core/src/contract.ts` (shared types + route shapes)
2. **Server** implements it in `apps/api/src/lib/rpc-router.ts` (Fastify handler at `/rpc/*`)
3. **Client** consumes it in `apps/web/src/lib/orpc-client.ts` (fetch-based RPC link)

Real-time updates flow through SSE at `/events` (task progress, queue changes). The `SseHub` class in the API manages connections with 15s heartbeats.

### Desktop vs Web Architecture

Both platforms share `packages/downloader-core` for download logic, but differ in plumbing:
- **Desktop**: IPC services in `apps/desktop/src/main/ipc/services/` expose functionality to the renderer via `electron-ipc-decorator`. Downloads run via direct yt-dlp process spawning.
- **Web**: oRPC client calls the Fastify API server, which runs yt-dlp server-side. The web app proxies `/rpc`, `/events`, `/images` to the API in dev mode.

### Download Flow

`DownloaderCore` (in `packages/downloader-core`) manages the download queue and lifecycle:
- Status progression: `pending → downloading → processing → completed | error | cancelled`
- Download types: `video`, `audio`, `transcript`
- Events emitted: `task-updated`, `queue-updated`

yt-dlp arguments are built in `packages/downloader-core/src/yt-dlp-args.ts`. Format preferences live in `packages/downloader-core/src/format-preferences.ts`.

## Code Style

- **Linter/Formatter**: Ultracite (Biome under the hood) — single quotes, no semicolons, 2-space indent
- Run `pnpm dlx ultracite fix` before committing
- Config: `biome.json` at repo root

## i18n

- Locale files in `packages/i18n/src/locales/` (en.json, fr.json)
- Only edit `en.json` for new strings; maintainers handle other locales
- Validate with `pnpm run check:i18n`

## Environment Variables

### API (`apps/api`)
- `VIDBEE_API_HOST` (default: `0.0.0.0`)
- `VIDBEE_API_PORT` (default: `3100`)
- `VIDBEE_DOWNLOAD_DIR` (default: cwd)
- `VIDBEE_MAX_CONCURRENT` (default: unlimited)
- `VIDBEE_HISTORY_STORE_PATH` (default: `.vidbee/vidbee.db`)

### Web (`apps/web`)
- `VITE_API_URL` (default: `window.location.origin`)

## Conventions

- Commit messages follow conventional commits: `type(scope): subject`
- Node.js 18+, pnpm 8+
- Use React 19 patterns (ref as prop, not `forwardRef`)
- Desktop uses `vidbee://` protocol for deep linking
