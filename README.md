# Board Batikh

A party game for one laptop, which is mirrored to a projector, and the players' phones.
This is a private, local project.

- `apps/server`: NestJS, Socket.IO and MongoDB
- `apps/web`: Next.js, with `/host` (projector), `/play` (phones) and `/admin` (content)
- `packages/shared`: public types and event names, used by both apps

## Requirements
- Node.js 22.12 or newer
- pnpm 10.34.9, installed through Corepack (`corepack enable pnpm`)
- MongoDB running locally on `mongodb://127.0.0.1:27017`

## Install
```
pnpm install
```
Settings are optional. To change them, copy `apps/server/.env.example` to `apps/server/.env`, and `apps/web/.env.example` to `apps/web/.env.local`. Never commit real `.env` files.

## Start
```
pnpm dev          # server + web together (stop with Ctrl + C)
pnpm dev:server   # backend only
pnpm dev:web      # frontend only
```

## Local URLs
| URL | What it is |
|---|---|
| http://localhost:3000/ | Links page |
| http://localhost:3000/host | Projector screen (placeholder for now) |
| http://localhost:3000/play | Phone screen (placeholder for now) |
| http://localhost:3000/admin | Content editor (placeholder for now) |
| http://127.0.0.1:4000/health | Server and database status |

The server only listens on this laptop (`127.0.0.1`), so phones can't reach it yet.

## Test and check
```
pnpm test             # all automated tests (database tests use a temporary database)
pnpm lint             # code rules
pnpm typecheck        # type checks
pnpm build            # production build
pnpm check            # lint + typecheck + test + build
pnpm db:check         # is MongoDB reachable?
pnpm db:indexes       # create missing required indexes (never deletes); run before NODE_ENV=production
pnpm seed:synthetic   # load made-up test data into the dev database
```
