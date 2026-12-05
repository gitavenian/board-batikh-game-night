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
The server always reads `apps/server/.env`, whichever folder you start it from.

## Databases and data sets
Three separate questions, each answered by its own setting:

| Question | Setting | Values |
|---|---|---|
| Whose data? | `DATA_SET` | `synthetic` (default) or `real` |
| How does the code behave? | `NODE_ENV` | `development` or `production` |
| Where does it run? | `NIGHT_MODE` | `laptop` or `cloud` |

| Data | Database |
|---|---|
| Synthetic (made-up) development data | `board_batikh_dev` |
| Real players, avatars, content and game-night history | `board_batikh` |
| Automated tests | temporary `board_batikh_test_*` databases, deleted afterwards |

- `MONGODB_URI` holds only the MongoDB **server address**, either local or Atlas. The database comes from `DATA_SET`.
- Any other database name is rejected, and so are conflicting names.
- Keep `DATA_SET=synthetic` in `.env`. Use the `:real` commands below when you want real data.
- The start-up log and `/health` (`"dataSet"`) always show which data is active.

## Start
```
pnpm dev               # server + web, SYNTHETIC data (stop with Ctrl + C)
pnpm dev:real          # server + web, REAL data (board_batikh)
pnpm dev:server        # backend only
pnpm dev:web           # frontend only
pnpm build             # production build (needed before start)
pnpm start             # built server + web, SYNTHETIC data
pnpm start:real        # built server + web, REAL data (game night)
```

## Local URLs
| URL | What it is |
|---|---|
| http://localhost:3000/ | Links page |
| http://localhost:3000/host | Projector screen (placeholder for now) |
| http://localhost:3000/play | Phone screen (placeholder for now) |
| http://localhost:3000/admin | Content editor (placeholder for now) |
| http://127.0.0.1:4000/health | Server status, active data set and database state |

The server only listens on this laptop (`127.0.0.1`), so phones can't reach it yet.

## Test and check
```
pnpm test               # all automated tests (temporary board_batikh_test_* databases only)
pnpm lint               # code rules
pnpm typecheck          # type checks
pnpm check              # lint + typecheck + test + build
pnpm db:check           # is MongoDB reachable? (synthetic database)
pnpm db:indexes         # create missing required indexes in board_batikh_dev (never deletes)
pnpm db:indexes:real    # same for board_batikh, run before the first real start in production mode
pnpm seed:synthetic     # load made-up test data into board_batikh_dev (refuses real data)
```
