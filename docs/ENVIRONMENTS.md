# Environments and the release pipeline

Headway has four environments. Code moves through them in one direction, and only when the tests for the
stage it is entering pass. Nobody promotes by hand.

| Environment | Branch | Purpose | Checks before this branch moves |
|---|---|---|---|
| **dev** | `dev` | Integration. Everything lands here first. | No real data committed, type check, unit tests, build |
| **sit** | `sit` | System integration: does the packaged app behave? | Docker image builds and passes a smoke test (health, headers, caching, 404s, correct environment label, `noindex`) |
| **uat** | `uat` | Acceptance: do the journeys work in a real browser? | End-to-end tests (search, plan a trip, offline) plus the Docker smoke test |
| **prod** | `main` | The live app. | Production build is clean and indexable, end-to-end tests again, Docker smoke test |

("uat" is user acceptance testing. If you meant a different name for the third environment, rename the branch and the `uat` stage in `.github/workflows/pipeline.yml`.)

## How a change travels

1. Work on a `feature/...` branch and open a pull request into `dev`. The **verify** job must pass before merging.
2. When the pull request merges, the `pipeline` workflow runs automatically on `dev`:
   `verify` → `sit` → `uat` → `prod`.
3. Each stage runs its checks. If they pass, the stage fast-forwards the next branch to the exact commit it tested
   (`sit`, then `uat`, then `main`) and publishes that environment's container image. If anything fails, the chain
   stops there and nothing further moves.
4. Vercel deploys every branch on push, so `sit`, `uat` and `main` only get a new deploy after their checks pass.
   Each non-production deploy shows a coloured environment chip in the header, adds the environment to the installed
   app's name, and is `noindex`. Production shows none of that.

The branch for an environment is never edited directly. If `sit` has a commit that `dev` does not, the promotion
fails loudly rather than overwriting it.

## What each environment knows about itself

The environment name is chosen at build time: `VITE_APP_ENV`, else the branch (`dev`, `sit`, `uat`, `main` = prod),
else `preview` for other branches and `local` for `npm run dev`. Every build also publishes `/version.json`
with its environment and commit, which the pipeline uses to confirm that a deploy is really live.

## Running an environment on your own machine

```bash
docker compose --profile dev up           # hot-reloading dev server  http://localhost:5173
docker compose --profile sit up --build   # SIT image                 http://localhost:8082
docker compose --profile uat up --build   # UAT image                 http://localhost:8083
docker compose --profile prod up --build  # production image          http://localhost:8084
scripts/smoke-docker.sh sit               # build and check an image the way the pipeline does
npm run verify                            # the dev gate: data guard, type check, tests, build
npm run e2e                               # browser tests (after npm run build)
```

Images are static nginx running as a non-root user. They are the same files the pipeline publishes to
`ghcr.io/<owner>/headway:<env>` and `:<env>-<commit>`, so the app can be hosted on any Indian cloud that runs containers.
Each image has its environment baked in, so promotion rebuilds from the same commit rather than moving one image along.

## One-time setup (needs the repository owner)

- Create the branches from `main`: `dev`, `sit`, `uat`. Set `dev` as the default branch and protect it: require the
  **verify** check on pull requests.
- Protect `main`, `sit` and `uat`: block direct pushes by people, and allow the pipeline to push (the GitHub Actions
  bot, or a bypass for the token below). Without this the promotion step cannot move the branch.
- **Workflow changes need a token.** GitHub refuses to let the built-in token push a commit that edits
  `.github/workflows/`. When a change touches the pipeline itself, add a fine-grained token with *Contents* and
  *Workflows* write access as the repository secret `PROMOTE_TOKEN`. The pipeline uses it automatically when it exists.
- Optional: in **Settings → Environments**, open `production` and add yourself as a required reviewer. The pipeline then
  pauses before main moves and waits for one click.
- Optional: set the repository variables `URL_SIT`, `URL_UAT` and `URL_PROD` to each environment's address. The
  pipeline then also waits until that address serves the new commit before starting the next stage. Vercel protects
  preview deployments with a sign-in by default, which blocks this check, so only set a URL that is reachable without signing in.
- Real transit data stays out of every environment until its licence is recorded. `npm run check:data` fails the
  pipeline if any real data file is committed, and the Docker build excludes `public/data/`.
