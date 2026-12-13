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
pnpm start:real        # built server + web, REAL data — laptop only (127.0.0.1)
```

### Game night (phones on the home Wi-Fi)
Phones can only connect through the LAN launcher; `pnpm start` / `start:real` listen on the laptop only.
```
pnpm check:lan --ssid "<approved Wi-Fi name>" --ip <laptop-wifi-ip>                              # read-only diagnostic, changes nothing
pnpm start:lan --ip <laptop-wifi-ip> --ssid "<approved Wi-Fi name>" --data real --real-approved   # PRODUCTION
pnpm dev:lan   --ip <laptop-wifi-ip> --ssid "<approved Wi-Fi name>" --data synthetic                # development, for testing
pnpm start:lan --ip <ip> --ssid "<name>" --data synthetic --print-plan                                   # show what it would run, start nothing
pnpm test:lan                                                                                            # unit tests of the launcher
```
- `start:lan` builds everything first (about 1–3 minutes) into `apps/web/.next-lan`, so phones find the server at the laptop's Wi-Fi address. A normal `pnpm build` uses the localhost address from `apps/web/.env.local` and would not work on phones.
- Nothing listens on 0.0.0.0: the web app and server bind to 127.0.0.1; phones reach them through two gates on the approved address (web gate in the launcher, server gate inside the server so the server still sees the phone's real address).
- Both commands refuse unless the laptop is connected right now to exactly that Wi-Fi name, on one adapter, with exactly that private address (`--adapter "<name>"` to choose the adapter).
- Network doubt → the gates close at once and the game pauses. The same Wi-Fi + adapter + address back within `--grace` seconds (default 15; `0` = stop at once; `dev:lan` always 0) → the gates reopen and the game **stays paused until someone taps Resume on a phone**. Otherwise everything stops (exit code 3) and the restart command is printed.
- Real data needs `--real-approved`.
- Firewall (admin PowerShell): `scripts/lan-firewall.ps1 -Ip <ip>` (adapter detected from the address; `-InterfaceAlias` to choose) before, and `scripts/lan-firewall.ps1 -Remove` after.
- Phones open `http://<ip>:3000/play` (or scan the QR on the projector). The laptop opens `http://localhost:3000/host`. `/host` and `/admin` answer 404 from phones.
- Stop with Ctrl + C. After a restart, sign in again on the laptop; a running game comes back paused.
- Full night procedure: `docs/GAME_NIGHT_GUIDE.md` (private docs folder).

## Local URLs
| URL | What it is |
|---|---|
| http://localhost:3000/ | Links page |
| http://localhost:3000/host | Projector screen (laptop only) |
| http://localhost:3000/play | Phone screen (phones: `http://<laptop-wifi-ip>:3000/play` in LAN mode) |
| http://localhost:3000/admin | Admin dashboard (laptop only) |
| http://127.0.0.1:4000/health | Server status, active data set and database state |

Outside LAN mode the server only listens on this laptop (`127.0.0.1`).

## Test and check
```
pnpm test               # all automated tests (temporary board_batikh_test_* databases only)
pnpm lint               # code rules
pnpm typecheck          # type checks
pnpm check              # lint + typecheck + test + build
pnpm db:check           # is MongoDB reachable? (synthetic database)
pnpm db:indexes         # create missing required indexes in board_batikh_dev (never deletes)
pnpm db:indexes:real    # same for board_batikh, run before the first real start in production mode
pnpm db:restore <backup>/<db> --target board_batikh_restore_<name>   # verify a backup by restoring into a NEW empty database (never the real one)
pnpm seed:synthetic     # load made-up test data into board_batikh_dev (refuses real data)
```
