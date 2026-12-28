# Deploying the pilot

How to put NYAAI online for the pilot, step by step. It takes about two hours the first time, mostly account setup.

## What runs where

```
browser ──► Cloudflare Pages (the website, apps/web/dist)
              └─ /api/* ──► Pages Function (apps/web/functions/api/[[path]].ts, adds the proxy secret)
                              └─► https://API_HOST ──► Caddy ──► server (API + worker, one process)   AWS EC2, Sydney
                                                                    ├─► Neon Postgres
                                                                    ├─► Redis Cloud (queues, live events)
                                                                    └─► AWS S3, Sydney (stored PDFs, exports)
```

| Part     | Service                             | Plan                                                              | Why this one                                                             |
| -------- | ----------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Website  | Cloudflare Pages                    | Free                                                              | Static files plus the Function that makes the API look same-site         |
| Server   | AWS EC2 `t4g.small`, ap-southeast-2 | Paid from the new-account credits                                 | Never sleeps (builds don't stall)                                        |
| Database | Neon Postgres (pgvector)            | Free (0.5 GB, ~100 compute-hours a month; the library is ~190 MB) | Postgres with pgvector, no server to run; it sleeps after 5 idle minutes |
| Queues   | Redis Cloud                         | Free (30 MB, 30 connections)                                      | BullMQ needs Redis; the server uses 20 connections, ~10 commands/s idle  |
| Files    | AWS S3, ap-southeast-2              | Paid from the credits (cents a month)                             | Next to the server (no transfer charge); production's choice already     |

**Region.** The pilot runs in **Sydney (`ap-southeast-2`)**: an AWS account on the Free plan can use only its
project's home region, and this one's is Sydney. Neon and Redis Cloud sit in Sydney too, so the server's many small
database and queue calls stay short; only the browser's requests cross from India (~150 ms each). To move to Mumbai,
upgrade the account to the Paid plan (the remaining credits carry over), then set this up again in `ap-south-1` and
copy the data across.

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

1. Create a project in the server's region (AWS Sydney, `aws-ap-southeast-2`), Postgres 17.
2. Roles → New role → `nyaai_owner`. Copy its password.
3. Databases → New database → name `nyaai`, owner `nyaai_owner`.
4. Copy the **direct** connection string for `nyaai_owner` on `nyaai`. Neon's "Connect" box shows the pooled one by
   default: turn **Connection pooling** off, or remove `-pooler` from the host by hand. Replace its
   `?sslmode=require&channel_binding=require` with `?sslmode=verify-full` (the pg driver warns that `require` will
   mean less from its next major version). This is the pilot's `DATABASE_URL_MIGRATE`.
5. From your laptop, at the repo root, make the three app roles, then the schema:

   ```sh
   export DATABASE_URL_MIGRATE='postgres://nyaai_owner:…@ep-….ap-southeast-2.aws.neon.tech/nyaai?sslmode=verify-full'
   NYAAI_APP_PASSWORD=… NYAAI_WORKER_PASSWORD=… NYAAI_LIBRARY_PASSWORD=… pnpm db:roles
   pnpm db:migrate
   unset DATABASE_URL_MIGRATE
   ```

   Values set in the shell win over the repo `.env`, so these reach Neon, not the local database. Use single quotes:
   a password may hold characters the shell reads (`&`, `$`); for the same reason don't `source` an env file that
   holds one.

   `db:roles` is safe to run again (it sets the passwords again when given). The roles must be named exactly so: the
   row-level security policies name them.

The app's connection strings are the same host with each role: `postgres://nyaai_app:<password>@<host>/nyaai?sslmode=verify-full`,
and likewise for `nyaai_worker` and `nyaai_library`. The free plan's compute sleeps after a few idle minutes; the
first request after that takes a second or two longer.

## 3. Redis Cloud: the queues

1. Create a free (Essentials, 30 MB) database on AWS, in Sydney (`ap-southeast-2`) if offered, otherwise the
   nearest.
2. Configuration → **Data eviction policy: `noeviction`**. BullMQ needs it: with eviction on, Redis may silently drop
   queued jobs when full.
3. Copy the public endpoint and the default user's password: the database's **Connect → Redis CLI** shows
   `redis-cli -u redis://default:<password>@<endpoint>:<port>`; `REDIS_URL` is that address without `redis-cli -u`.
   The free plan has no TLS, so it is `redis://`, not `rediss://`.
   The free plan has neither TLS nor the CIDR allow list (both need a paid Essentials plan; saving an allow list on a
   free database fails with "A general error occurred"). The long random password is the lock; the traffic stays inside
   AWS Sydney, and Redis holds only queues, progress and caches. A paid plan adds both if that ever matters.

The free plan allows one free database, so to move it (another region) delete the old one first.

The server opens 20 connections of the 30 allowed. Don't point a local worker at this database while the pilot runs.

## 4. AWS S3: the files

Region **Asia Pacific (Sydney) ap-southeast-2**, the server's own.

1. S3 → Create bucket (the bucket list spans every region and has no region picker; open
   `https://ap-southeast-2.console.aws.amazon.com/s3/bucket/create?region=ap-southeast-2` and check the form's
   **AWS Region** line): General purpose, **Global namespace**, a name no one else has used (bucket names are global),
   e.g. `nyaai-pilot-files-<6 random letters>`. Skip "Copy settings from existing bucket". Keep **ACLs disabled**, **Block all public access** on, versioning off,
   default encryption SSE-S3. The bucket stays private: the server reads and writes it, browsers never do.
2. IAM → Policies → Create policy → JSON, with your bucket name; name it `nyaai-pilot-files`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::<bucket>" },
       {
         "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::<bucket>/*"
       }
     ]
   }
   ```

   (`s3:ListBucket` also makes a missing file answer "not found" rather than "forbidden", which the server relies on.)

3. IAM → Users → Create user `nyaai-pilot-server`, no console access → Attach policies directly →
   `nyaai-pilot-files`. Then the user → Security credentials → Create access key → **Other** → copy the access key id
   and the secret (shown once). On the Free plan the user page shows "Sign-in duration: Unexpected error"
   (`iam:GetLoginProfile` denied by the plan's guardrails): harmless, the user has no console sign-in.
4. Settings: `S3_ENDPOINT` **empty** (empty means AWS itself), `S3_REGION=ap-southeast-2`, `S3_BUCKET=<bucket>`, and the two
   keys.

## 5. Copy the library

The pilot starts with the library built on your laptop: Acts, judgments, topics, checks and stored PDFs. No teacher's
data is copied. Make an env file **outside the repo**, for example `~/nyaai-pilot.env`, `chmod 600`:

```sh
DATABASE_URL_MIGRATE=postgres://nyaai_owner:…@ep-….aws.neon.tech/nyaai?sslmode=require
S3_ENDPOINT=
S3_REGION=ap-southeast-2
S3_BUCKET=<bucket>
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

1. Workers & Pages → Create application. Cloudflare opens on **Workers** ("Configure your Worker project", a
   `wrangler deploy` command): that is the wrong flow, since only Pages runs `apps/web/functions/`. Use the link under
   the box, "Need to use the legacy Pages workflow? **Continue to Pages**" → Import an existing Git repository → pick
   the repo. The right screen is "Set up builds and deployments", with a Framework preset (None).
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

   Then redeploy (Deployments → … → Retry deployment) so the Function sees them. Check the names have no spaces
   around them. Until both are set, `/api/*` answers 503 "The API address is not set."

   A brand-new `*.pages.dev` address can answer Cloudflare's 522 now and then for its first few minutes.

Pages serves `index.html` for any path that is not a file, so deep links work. The Function lives in
`apps/web/functions/` and runs only for `/api/*`. Every push to `main` deploys the website again.

## 7. AWS EC2: the server

1. EC2 (region **Asia Pacific (Sydney) ap-southeast-2**) → Launch instance:
   - Amazon Linux 2023, **64-bit (Arm)**; type **`t4g.small`** (2 vCPU, 2 GB).
   - A new key pair (download the `.pem`).
   - Security group: SSH (22) from **My IP** only; HTTP (80) and HTTPS (443) from anywhere (Caddy needs both for the
     certificate).
   - Storage: 20 GB gp3 (the default 8 GB fills up with the image builds); encrypted if offered.
   - Advanced: credit specification **Unlimited** (builds run at full speed; extra CPU is charged only when busy
     most of a day), termination protection on.
2. Elastic IPs → Allocate → Associate with the instance, so the address survives restarts.
3. `API_HOST`: your own domain with an A record to the Elastic IP (for example `api.example.org`), or with no domain
   `<elastic-ip-with-dashes>.sslip.io` (for example `13-234-56-78.sslip.io`).
4. If the repo is private: on the server, `ssh-keygen -t ed25519` and add `~/.ssh/id_ed25519.pub` to the repo as a
   read-only deploy key (GitHub → Settings → Deploy keys). A public repo clones over `https://github.com/…` with no
   key.
5. Keep the `.pem` with the other pilot files (outside the repo), `chmod 400`: ssh refuses a key others can read.
   "SSH from My IP" is your address at launch; if your network changes it, edit the security group's port 22 rule.
6. Connect and run the setup once:

   ```sh
   ssh -i nyaai.pem ec2-user@<elastic-ip>
   curl -fsSLO https://raw.githubusercontent.com/<owner>/<repo>/main/infra/aws/setup.sh   # or scp it over
   bash setup.sh git@github.com:<owner>/<repo>.git
   exit   # log in again so the docker group applies
   ```

7. Fill in `/opt/nyaai/.env` (`nano /opt/nyaai/.env`, or `scp` the file you prepared and `chmod 600` it; the table
   below lists every line).
8. Deploy:

   ```sh
   bash /opt/nyaai/app/infra/aws/deploy.sh   # ends with the full check: "it reaches the database and Redis"
   curl https://<API_HOST>/api/v1/health    # {"status":"ok","db":"ok","redis":"ok",…}
   ```

   The first build takes a few minutes. Caddy gets the certificate on the first request; if health fails, see
   Troubleshooting.

9. Go back to Pages step 4 and set `API_ORIGIN`.

### `/opt/nyaai/.env`

| Variable                                                                            | Value                                                                                                                                                                        |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                          | `production`                                                                                                                                                                 |
| `TRUST_PROXY`                                                                       | `2` (the Pages Function, then Caddy)                                                                                                                                         |
| `WEB_ORIGIN`                                                                        | the Pages address, e.g. `https://nyaai.pages.dev`                                                                                                                            |
| `API_HOST`                                                                          | e.g. `13-234-56-78.sslip.io` (read by Caddy)                                                                                                                                 |
| `PROXY_SECRET`                                                                      | the proxy secret, same as in Pages (read by Caddy)                                                                                                                           |
| `DATABASE_URL`, `DATABASE_URL_WORKER`, `DATABASE_URL_LIBRARY`                       | Neon, as `nyaai_app`, `nyaai_worker`, `nyaai_library`, `?sslmode=verify-full`                                                                                                |
| `DATABASE_URL_MIGRATE`                                                              | Neon as `nyaai_owner` (used only by the migration step; the app never gets it)                                                                                               |
| `REDIS_URL`                                                                         | Redis Cloud                                                                                                                                                                  |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | AWS S3, as in step 4 (`S3_ENDPOINT` empty)                                                                                                                                   |
| `SESSION_SECRET`, `CSRF_SECRET`                                                     | `openssl rand -hex 32` each                                                                                                                                                  |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                                          | step 8                                                                                                                                                                       |
| `ALLOWED_EMAILS`                                                                    | who may sign in (teachers), comma-separated                                                                                                                                  |
| `LIBRARY_EDITOR_EMAILS`, `ADMIN_EMAILS`                                             | the library editor(s) and admin(s); they may sign in too. One role per email: admin beats editor beats teacher, and an admin sees only Prepare until the admin screens exist |
| `PILOT_COLLEGE_NAME`                                                                | optional, default `NYAAI Pilot`                                                                                                                                              |
| `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`, `INDIAN_KANOON_TOKEN`                        | the provider keys (required in production)                                                                                                                                   |
| `RERANK_MIN_SCORE`, `MODEL_WRITER`, `MODEL_CHECKER`, …                              | optional; defaults as in `.env.example`                                                                                                                                      |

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
- **A terminal on the server without the `.pem`:** EC2 → Instances → the instance → Connect → EC2 Instance Connect
  (user `ec2-user`). It needs an inbound SSH rule from the prefix list
  `com.amazonaws.ap-southeast-2.ec2-instance-connect` (the IPv4 one, not `.ipv6.`), since the "My IP" rule does not
  cover AWS's addresses; without it Connect says "Failed to connect". The server's port 4000 is open only inside
  Docker, so check health there through Caddy (`curl https://<API_HOST>/api/v1/health`), not `localhost:4000`.
- **A custom domain for the website** (e.g. `nyaai.example.org`): Pages → Custom domains → add it. If the domain's
  DNS is in another Cloudflare account or elsewhere, choose "My DNS provider" and add a `CNAME` from the name to the
  `<project>.pages.dev` address there. Once Active, set `WEB_ORIGIN` to it (server and laptop copy) and restart
  `server`, then in the Google client replace the origin and redirect URI with the new address (add the domain under
  Branding → Authorized domains if Google asks). Use one address only: sign-in returns to `WEB_ORIGIN`.
- **Add or remove a person:** while the Google app is in Testing, add them under Audience → Test users as well (or
  Google shows "Access blocked" before NYAAI is reached). Edit the lists in `/opt/nyaai/.env` (and in your laptop
  copy), then
  `cd /opt/nyaai/app && docker compose --env-file /opt/nyaai/.env -f infra/aws/docker-compose.yml up -d --force-recreate server`
  (a few seconds; no rebuild). Roles follow the lists at the next sign-in, or within five minutes for someone signed
  in.
- **New proxy secret:** set it in Pages (then Retry deployment) and in `/opt/nyaai/.env`, then the same command with
  `caddy` in place of `server`. Requests fail with 404 for the minute in between.
- **Two health checks.** `/api/v1/health/live` says only that the server runs; Docker checks it every 30 s and an
  uptime monitor should use it too. `/api/v1/health` also asks the database and Redis: use it by hand or once in a
  while, never on a short timer. Neon puts the database to sleep after 5 idle minutes and the free plan has about 100
  compute-hours a month; a check that asks the database every few minutes keeps it awake around the clock (about 6
  compute-hours a day), and Neon pauses the project when the month's hours run out (it happened on 2026-12-20).
- **Logs:** `cd /opt/nyaai/app && docker compose --env-file /opt/nyaai/.env -f infra/aws/docker-compose.yml logs -f server`.
- **Library updates made on the laptop:** `pnpm library:copy --to-env ~/nyaai-pilot/copy.env` again (adds only new rows
  and files).

## Troubleshooting

| Symptom                                                               | Look at                                                                                                                                                                                                      |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Health times out or certificate errors                                | Security group has 80 and 443 open; `API_HOST` points at the Elastic IP; `docker compose … logs caddy`                                                                                                       |
| The website says the API address is not set                           | Pages variables `API_ORIGIN` and `PROXY_SECRET`, then redeploy the website                                                                                                                                   |
| Every API call is 404 from the website                                | `PROXY_SECRET` differs between Pages and `/opt/nyaai/.env`                                                                                                                                                   |
| The server exits at start                                             | `logs server`: the settings it names (production requires Google, the provider keys and a sign-in list)                                                                                                      |
| Google says `redirect_uri_mismatch`                                   | The redirect URI in Google matches `WEB_ORIGIN` + `/api/v1/auth/google/callback` exactly                                                                                                                     |
| After Google, the browser cannot find the site                        | `WEB_ORIGIN` is not the address the website is on (it sets where Google returns); fix it and restart `server`                                                                                                |
| Google says "Access blocked" / app not verified                       | The Google app is in Testing and the email is not under Audience → Test users                                                                                                                                |
| Builds never start                                                    | Redis eviction policy is `noeviction`; `logs server` for Redis errors (connection limit: nothing else uses it)                                                                                               |
| The build page doesn't move but the lecture is built                  | The live stream was cut; the page also checks every 4 s, so it catches up                                                                                                                                    |
| Sign-in gives "Something went wrong" (500); health says `"db":"down"` | Neon console: a "paused after reaching its monthly free plan limit" banner means the compute-hours ran out. Upgrade (resumes at once) or wait for the 1st of the month; check nothing polls `/api/v1/health` |

## When the credits run out

At list prices the server costs roughly US$15–20 a month (the `t4g.small`, its disk and the public IPv4 address); the
S3 bucket adds a few cents (a few hundred MB, and no transfer charge to a server in the same region). The
other services stay free within their limits. Before the credits end, either keep paying, move to a smaller
instance (`t4g.micro`, 1 GB: build the image on your laptop instead and copy it, since the build needs more memory),
or stop the instance when the pilot pauses (an Elastic IP left attached to a stopped instance is still charged).
