# Contributing

## Branch Strategy

- `main`: production-ready branch. Only merge reviewed pull requests.
- `develop`: integration branch for ongoing work that is ready for team validation.
- `feature/<scope>`: new product work.
- `fix/<scope>`: non-urgent bug fixes.
- `hotfix/<scope>`: urgent production fixes that should branch from `main`.
- `chore/<scope>`: tooling, maintenance, repository hygiene.
- `release/<version>`: optional release hardening branch when batching multiple changes.

## Recommended Flow

1. Branch from `develop` for normal work.
2. Keep branches focused on one deliverable.
3. Rebase or merge from `develop` before opening a pull request.
4. Open a pull request into `develop`.
5. Merge `develop` into `main` only for release-ready changes.
6. For urgent production issues, branch from `main` using `hotfix/*`, then merge back into both `main` and `develop`.

## Commit Guidance

- Prefer small, intentional commits.
- Use conventional-style prefixes where practical:
  - `feat:`
  - `fix:`
  - `chore:`
  - `docs:`
  - `test:`
  - `refactor:`

Examples:

- `feat: add smoother map camera focus`
- `fix: stop map reinitializing on viewport updates`
- `chore: add repository CI workflow`

## Pull Request Expectations

- Explain the user-facing change clearly.
- Link the related issue when one exists.
- Include verification notes:
  - `pnpm lint`
  - `pnpm test`
  - `pnpm build`
- Add screenshots or screen recordings for UI changes.
- Call out config, migration, or data implications.

## Branch Protection Recommendations

Apply these in GitHub repository settings after pushing the repo:

- Protect `main` and `develop`
- Require pull requests before merge
- Require at least 1 approval
- Require status checks to pass
- Block force pushes
- Restrict direct pushes to protected branches

## Local Setup

```bash
pnpm install
cp .env.example .env.local
pnpm ingest
pnpm dev
```
