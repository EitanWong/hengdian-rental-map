# Hengdian Living Map

Map-first rental decision platform for Hengdian listings. The app is optimized for a mobile bottom-sheet workflow:

- full-screen map
- interpreted rental cards
- local preference learning
- offline CSV ingestion into generated JSON artifacts

## Stack

- Next.js App Router
- TypeScript
- Tailwind CSS v4
- Zustand
- Framer Motion
- AMap JS API

## Local Setup

1. Install dependencies:

```bash
pnpm install
```

2. Configure environment:

```bash
cp .env.example .env.local
```

3. Generate the normalized dataset:

```bash
pnpm ingest
```

4. Start the app:

```bash
pnpm dev
```

## Data Pipeline

`pnpm ingest` performs:

1. CSV parsing with BOM handling
2. normalization of regions, floor data, decoration, payment terms
3. address geocoding with manual overrides and cache reuse
4. deterministic scoring and risk tagging
5. AI interpretation with rule-based fallback
6. artifact output to `data/generated/`

If `AMAP_SERVER_KEY` is missing, the pipeline falls back to deterministic synthetic coordinates so the application still runs locally. Production deployments should provide both `NEXT_PUBLIC_AMAP_KEY` and `AMAP_SERVER_KEY`.

## Commands

- `pnpm dev`
- `pnpm build`
- `pnpm lint`
- `pnpm ingest`
- `pnpm test`
- `pnpm test:e2e`

## Repository Workflow

- `main` is the protected production branch
- `develop` is the protected integration branch
- new work should use `feature/*`, `fix/*`, `hotfix/*`, or `chore/*` branches
- pull requests should target `develop` by default

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full branching and PR process.

## Planning Docs

- [docs/README.md](./docs/README.md)
- [docs/architecture/ai-decision-engine.md](./docs/architecture/ai-decision-engine.md)
- [docs/planning/ai-roadmap.md](./docs/planning/ai-roadmap.md)
