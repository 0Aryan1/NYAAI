# Deploying the pilot

How to put NYAAI online for the pilot, step by step. It takes about two hours the first time, mostly account setup.

## What runs where

```
browser ──► Cloudflare Pages (the website, apps/web/dist)
              └─ /api/* ──► Pages Function (apps/web/functions/api/[[path]].ts, adds the proxy secret)
                              └─► https://API_HOST ──► Caddy ──► server (API + worker, one process)   AWS EC2, Mumbai
                                                                    ├─► Neon Postgres
                                                                    ├─► Redis Cloud (queues, live events)
                                                                    └─► Cloudflare R2 (stored PDFs, exports)
```

| Part     | Service                                  | Plan                                  | Why this one                                                            |
| -------- | ---------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------- |
| Website  | Cloudflare Pages                         | Free                                  | Static files plus the Function that makes the API look same-site        |
| Server   | AWS EC2 `t4g.small`, ap-south-1 (Mumbai) | Paid from the new-account credits     | Never sleeps (builds don't stall); in India                             |
| Database | Neon Postgres (pgvector)                 | Free (0.5 GB; the library is ~170 MB) | Postgres with pgvector, no server to run                                |
| Queues   | Redis Cloud                              | Free (30 MB, 30 connections)          | BullMQ needs Redis; the server uses 20 connections, ~10 commands/s idle |
| Files    | Cloudflare R2                            | Free (10 GB)                          | S3-compatible; only settings change                                     |

The website and the API share one address (the Pages one), so the session cookie and the CSRF token work as they do
locally. Caddy answers only requests carrying the shared secret the Function adds, so nobody can use the server
around the website.

## Before you start

- Accounts: AWS, Neon, Redis Cloud, Cloudflare, Google Cloud (for the sign-in client), and GitHub access to the repo.
- Secrets: make each with `openssl rand -hex 32`. Use hex: Docker Compose reads `$` in the env file as a variable.
  You need six: `SESSION_SECRET`, `CSRF_SECRET`, `PROXY_SECRET`, and passwords for `nyaai_app`, `nyaai_worker`,
  `nyaai_library`.
- Keep every value in a password manager and in the env files below, never in git (CLAUDE.md: keys live only in
  `.env` files).

## 1. AWS: billing guard first

1. Sign in as the root user once and turn on MFA, then create an admin user (IAM Identity Center or IAM) and use it.
2. Billing → Budgets → create a monthly cost budget (for example US$5) with an email alert at 80%. The credits pay
   for the server, but the alert tells you when they run out or something unexpected starts costing money.
3. Billing → Credits: check the credits and their end date.

## 2. Neon: the database

1. Create a project in the region nearest Mumbai that Neon offers (Singapore, `aws-ap-southeast-1`, when this was
   written), Postgres 17.
2. Roles → New role → `nyaai_owner`. Copy its password.
3. Databases → New database → name `nyaai`, owner `nyaai_owner`.
4. Copy the **direct** connection string for `nyaai_owner` on `nyaai` (not the pooled `-pooler` one), with
   `?sslmode=require`. This is the pilot's `DATABASE_URL_MIGRATE`.
5. From your laptop, at the repo root, make the three app roles, then the schema:

   ```sh
   export DATABASE_URL_MIGRATE='postgres://nyaai_owner:…@ep-….ap-southeast-1.aws.neon.tech/nyaai?sslmode=require'
   NYAAI_APP_PASSWORD=… NYAAI_WORKER_PASSWORD=… NYAAI_LIBRARY_PASSWORD=… pnpm db:roles
   pnpm db:migrate
   unset DATABASE_URL_MIGRATE
   ```

   `db:roles` is safe to run again (it sets the passwords again when given). The roles must be named exactly so: the
   row-level security policies name them.

The app's connection strings are the same host with each role: `postgres://nyaai_app:<password>@<host>/nyaai?sslmode=require`,
and likewise for `nyaai_worker` and `nyaai_library`. The free plan's compute sleeps after a few idle minutes; the
first request after that takes a second or two longer.

## 3. Redis Cloud: the queues

1. Create a free (Essentials, 30 MB) database on AWS, in Mumbai (`ap-south-1`) if offered, otherwise the nearest.
2. Configuration → **Data eviction policy: `noeviction`**. BullMQ needs it: with eviction on, Redis may silently drop
   queued jobs when full.
3. Copy the public endpoint and the default user's password. `REDIS_URL` is
   `redis://default:<password>@<endpoint>:<port>`; use `rediss://` instead if the database's Security section offers
   TLS (the free plan may not).

The server opens 20 connections of the 30 allowed. Don't point a local worker at this database while the pilot runs.

## 4. Cloudflare R2: the files

1. R2 → Create bucket → `nyaai-pilot` (location hint: Asia-Pacific).
2. R2 → Manage API tokens → Create token: **Object Read & Write**, only this bucket. Copy the access key id and the
   secret.
3. Your account id is in the R2 overview. Settings: `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`,
   `S3_REGION=auto`, `S3_BUCKET=nyaai-pilot`. The bucket stays private (no public access).

## 5. Copy the library

The pilot starts with the library built on your laptop: Acts, judgments, topics, checks and stored PDFs. No teacher's
data is copied. Make an env file **outside the repo**, for example `~/nyaai-pilot.env`, `chmod 600`:

```sh
DATABASE_URL_MIGRATE=postgres://nyaai_owner:…@ep-….aws.neon.tech/nyaai?sslmode=require
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
S3_BUCKET=nyaai-pilot
S3_ACCESS_KEY_ID=…
S3_SECRET_ACCESS_KEY=…
```

With the local stack up (`pnpm db:up`):

```sh
pnpm library:copy --to-env ~/nyaai-pilot.env --dry   # counts only
pnpm library:copy --to-env ~/nyaai-pilot.env         # copies; run again later to add what is new
```

It stops if the two databases are not at the same migration. Rows and files already there are skipped.

## 6. Cloudflare Pages: the website

The website's address is needed for the server settings and the Google client, so make it before the server.

1. Workers & Pages → Create → Pages → Connect to Git → pick the repo.
2. Build settings:
   - Production branch: `main`
   - Root directory: `apps/web`
   - Build command: `cd ../.. && npx pnpm@12.21.0 install --frozen-lockfile && npx pnpm@12.21.0 --filter @nyaai/web build`
   - Build output directory: `dist`
   - Environment variable (build): `NODE_VERSION=22`
3. Deploy once. Note the address, for example `https://nyaai.pages.dev`: this is `WEB_ORIGIN`.
4. Settings → Variables and secrets (Production):
   - `API_ORIGIN` = `https://<API_HOST>` (from step 7; come back and set it then)
   - `PROXY_SECRET` = the proxy secret (type: Secret)

   Then redeploy (Deployments → … → Retry deployment) so the Function sees them.

Pages serves `index.html` for any path that is not a file, so deep links work. The Function lives in
`apps/web/functions/` and runs only for `/api/*`. Every push to `main` deploys the website again.

## 7. AWS EC2: the server

1. EC2 (region **Asia Pacific (Mumbai) ap-south-1**) → Launch instance:
   - Amazon Linux 2023, **64-bit (Arm)**; type **`t4g.small`** (2 vCPU, 2 GB).
   - A new key pair (download the `.pem`).
   - Security group: SSH (22) from **My IP** only; HTTP (80) and HTTPS (443) from anywhere (Caddy needs both for the
     certificate).
   - Storage: 20 GB gp3.
2. Elastic IPs → Allocate → Associate with the instance, so the address survives restarts.
3. `API_HOST`: your own domain with an A record to the Elastic IP (for example `api.example.org`), or with no domain
   `<elastic-ip-with-dashes>.sslip.io` (for example `13-234-56-78.sslip.io`).
4. If the repo is private: on the server, `ssh-keygen -t ed25519` and add `~/.ssh/id_ed25519.pub` to the repo as a
   read-only deploy key (GitHub → Settings → Deploy keys).
5. Connect and run the setup once:

   ```sh
   ssh -i nyaai.pem ec2-user@<elastic-ip>
   curl -fsSLO https://raw.githubusercontent.com/<owner>/<repo>/main/infra/aws/setup.sh   # or scp it over
   bash setup.sh git@github.com:<owner>/<repo>.git
   exit   # log in again so the docker group applies
   ```

6. Fill in `/opt/nyaai/.env` (`nano /opt/nyaai/.env`; the table below lists every line).
7. Deploy:

   ```sh
   bash /opt/nyaai/app/infra/aws/deploy.sh
   curl https://<API_HOST>/api/v1/health    # {"status":"ok","db":"ok","redis":"ok",…}
   ```

   The first build takes a few minutes. Caddy gets the certificate on the first request; if health fails, see
   Troubleshooting.

8. Go back to Pages step 4 and set `API_ORIGIN`.

### `/opt/nyaai/.env`

| Variable                                                                            | Value                                                                          |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `NODE_ENV`                                                                          | `production`                                                                   |
| `TRUST_PROXY`                                                                       | `2` (the Pages Function, then Caddy)                                           |
| `WEB_ORIGIN`                                                                        | the Pages address, e.g. `https://nyaai.pages.dev`                              |
| `API_HOST`                                                                          | e.g. `13-234-56-78.sslip.io` (read by Caddy)                                   |
| `PROXY_SECRET`                                                                      | the proxy secret, same as in Pages (read by Caddy)                             |
| `DATABASE_URL`, `DATABASE_URL_WORKER`, `DATABASE_URL_LIBRARY`                       | Neon, as `nyaai_app`, `nyaai_worker`, `nyaai_library`, `?sslmode=require`      |
| `DATABASE_URL_MIGRATE`                                                              | Neon as `nyaai_owner` (used only by the migration step; the app never gets it) |
| `REDIS_URL`                                                                         | Redis Cloud                                                                    |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | R2, as in step 4                                                               |
| `SESSION_SECRET`, `CSRF_SECRET`                                                     | `openssl rand -hex 32` each                                                    |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                                          | step 8                                                                         |
| `ALLOWED_EMAILS`                                                                    | who may sign in (teachers), comma-separated                                    |
| `LIBRARY_EDITOR_EMAILS`, `ADMIN_EMAILS`                                             | the library editor(s) and admin(s); they may sign in too                       |
| `PILOT_COLLEGE_NAME`                                                                | optional, default `NYAAI Pilot`                                                |
| `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`, `INDIAN_KANOON_TOKEN`                        | the provider keys (required in production)                                     |
| `RERANK_MIN_SCORE`, `MODEL_WRITER`, `MODEL_CHECKER`, …                              | optional; defaults as in `.env.example`                                        |

Leave out `DEV_LOGIN`, `GOOGLE_SKIP_HD_CHECK`, `E2E_FAKE_AI` and `ALLOWED_EMAIL_DOMAINS` (production refuses the first
three). `APP_ROLE` and `API_PORT` are set by the compose file.

## 8. Google sign-in

1. Google Cloud console → a new project → APIs & Services → OAuth consent screen: External; app name NYAAI; your
   email; scopes `openid`, `email`, `profile` only.
2. While the app is in **Testing**, only its test users can sign in: add every listed email there, or press
   **Publish app** (these basic scopes need no Google review). The `ALLOWED_EMAILS` lists still decide who gets in.
3. Credentials → Create OAuth client ID → Web application:
   - Authorized JavaScript origin: the Pages address.
   - Authorized redirect URI: `https://<pages-address>/api/v1/auth/google/callback`.
4. Put the client id and secret in `/opt/nyaai/.env`, then `NO_PULL=1 bash /opt/nyaai/app/infra/aws/deploy.sh`.

## 9. Check the pilot

1. `https://<API_HOST>/api/v1/health` answers ok; `https://<API_HOST>/api/v1/me` answers 404 (only the website may
   use the API).
2. Open the Pages address → Sign in with Google with a listed email: you get in. An unlisted Google account is told it
   is not on the list.
3. As the library editor: the library home shows the copied counts (judgments, law texts, topics).
4. As a teacher: Explore a topic; prepare a short lecture and watch the build page reach the Studio.

## Everyday work

- **Website:** push to `main`; Pages builds and publishes it.
- **Server:** `ssh` in and `bash /opt/nyaai/app/infra/aws/deploy.sh` (pulls, builds, migrates, restarts; about a
  minute of build, a few seconds of restart).
- **Add or remove a person:** edit the lists in `/opt/nyaai/.env`, then `NO_PULL=1 bash …/deploy.sh`. Roles follow the
  lists at the next sign-in, or within five minutes for someone signed in.
- **Logs:** `cd /opt/nyaai/app && docker compose --env-file /opt/nyaai/.env -f infra/aws/docker-compose.yml logs -f server`.
- **Library updates made on the laptop:** `pnpm library:copy --to-env ~/nyaai-pilot.env` again (adds only new rows
  and files).

## Troubleshooting

| Symptom                                              | Look at                                                                                                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Health times out or certificate errors               | Security group has 80 and 443 open; `API_HOST` points at the Elastic IP; `docker compose … logs caddy`         |
| The website says the API address is not set          | Pages variables `API_ORIGIN` and `PROXY_SECRET`, then redeploy the website                                     |
| Every API call is 404 from the website               | `PROXY_SECRET` differs between Pages and `/opt/nyaai/.env`                                                     |
| The server exits at start                            | `logs server`: the settings it names (production requires Google, the provider keys and a sign-in list)        |
| Google says `redirect_uri_mismatch`                  | The redirect URI in Google matches `WEB_ORIGIN` + `/api/v1/auth/google/callback` exactly                       |
| Builds never start                                   | Redis eviction policy is `noeviction`; `logs server` for Redis errors (connection limit: nothing else uses it) |
| The build page doesn't move but the lecture is built | The live stream was cut; the page also checks every 4 s, so it catches up                                      |

## When the credits run out

At list prices the server costs roughly US$15–20 a month (the `t4g.small`, its disk and the public IPv4 address). The
other services stay free within their limits. Before the credits end, either keep paying, move to a smaller
instance (`t4g.micro`, 1 GB: build the image on your laptop instead and copy it, since the build needs more memory),
or stop the instance when the pilot pauses (an Elastic IP left attached to a stopped instance is still charged).
