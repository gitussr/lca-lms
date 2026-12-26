# Production: one server

Runbook for running LCA LMS on a single Linux server. Caddy (HTTPS, the frontend, the `/api`
proxy), the API, Postgres 16 and Redis 7 run in Docker Compose. Only Caddy is reachable from
outside.

| File | What it is |
|------|------------|
| `lms.sh` | Everything you run on the server. `./lms.sh help` lists the commands. |
| `.env.example` | The settings. `./lms.sh init` makes the real `.env`, which is never committed. |
| `compose.yml`, `Dockerfile`, `Caddyfile` | The stack, its two images, and the web server. |
| `postgres-init/` | Creates the app's database and its non-superuser role on first start. |
| `smoke-test.sh` | CI only: runs this whole page against a throwaway stack on every pull request. |
| `state/` | Created on the server: backups and the list of deployed versions. |

## Before you start

- A server with 2 CPUs, 4 GB RAM and Ubuntu 24.04, with SSH by key and password login turned off.
- The provider's firewall allows only ports 22, 80 and 443 (TCP) and 443 (UDP). Set this at the
  provider: Docker's published ports bypass `ufw`.
- A DNS `A` record for the site's address, pointing at the server.
- A backup key, made **on your own computer** with [`age`](https://age-encryption.org):

  ```bash
  age-keygen -o lca-lms-backup-key.txt   # prints the public key, age1...
  ```

  Keep that file in a password manager, in two places. **Without it no backup can be opened.**
  Only the public key goes on the server.

## First deployment

```bash
# 1. Docker, from Docker's own packages: https://docs.docker.com/engine/install/ubuntu/
#    Then the tools lms.sh uses, and automatic security updates:
sudo apt install git age rclone unattended-upgrades
sudo usermod -aG docker "$USER"      # then sign out and back in

# 2. The code
git clone https://github.com/gitussr/lca-lms.git && cd lca-lms/infra/production

# 3. Settings
./lms.sh init
nano .env                            # SITE_DOMAIN, BACKUP_AGE_RECIPIENT, BACKUP_REMOTE
rclone config                        # create the remote that BACKUP_REMOTE names

# 4. Start, then create the first administrator
./lms.sh deploy
./lms.sh create-admin
```

Copy `.env` into the password manager too.

Then set up nightly backups with `crontab -e` (change the path if yours differs):

```cron
30 20 * * * cd "$HOME/lca-lms/infra/production" && ./lms.sh backup >> state/backup.log 2>&1
```

That is 02:00 in India when the server's clock is UTC. Finally, point an uptime monitor at
`https://<address>/api/v1/health/ready`. It answers 200 only when the API, Postgres and Redis all
work. The monitor does not watch backups: look at `state/backup.log` and the bucket weekly.

## Before any real student data

- [ ] Sign in as admin, teacher and student with made-up accounts, on a phone too.
- [ ] `./lms.sh check-backup <file> <key>` passes on a file downloaded from the bucket.
- [ ] Deploy a second version, then `./lms.sh rollback`, then deploy again.
- [ ] Stop Redis (`docker stop lca-lms-production-redis-1`): the monitor alerts you. Start it again.

Then remove the made-up data by starting over. **This deletes everything in the database:**

```bash
LCA_VERSION=none docker compose down
docker volume rm lca-lms-production_pgdata lca-lms-production_redisdata lca-lms-production_videos
rm state/versions
./lms.sh deploy && ./lms.sh create-admin
```

## Updating

Only deploy a commit whose CI is green on `main`.

```bash
git pull
./lms.sh deploy
```

It builds the new images, backs up, migrates the database and swaps the containers. Expect the
site to be away for a few seconds. People stay signed in.

**Something is wrong with the new version:** `./lms.sh rollback`. This changes the code, not the
database, so a migration must always work with the version before it: add first, and remove a
column only in a later release. If a deploy fails, it prints the exact rollback command.

Old images pile up. List them with `docker images 'lca-lms-*'` and remove those you no longer need,
keeping at least the previous version.

## Restoring a backup

Everything entered after the backup was made is lost from the live site.

1. Copy the private key to the server.
2. `./lms.sh restore <file> <key>`. It loads the backup next to the live database, shows how many
   users, courses, enrollments and lessons it holds, and asks before switching. Everyone is
   signed out.
3. Delete the private key from the server.

The replaced database is kept as `lca_lms_before_<time>`. Once you are sure you don't need it:

```bash
LCA_VERSION=none docker compose exec postgres dropdb -U postgres lca_lms_before_<time>
```

**The server is gone:** follow *First deployment* on a new one up to `deploy`, fetch the newest
backup with `rclone copy`, then `restore`. Skip `create-admin`: the accounts are in the backup.

## Live classes in LCA LMS

Classes held in the app need a [LiveKit](https://livekit.io) server (open source), which passes video
and sound between the people in a class. Without one, live classes still work with a link to an
outside service. Set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `.env`, then
deploy. It can be:

- **LiveKit Cloud:** nothing to install. Create a project and copy its three values.
- **A LiveKit server of your own**, on a machine with a public IP address:
  [LiveKit's guide](https://docs.livekit.io/transport/self-hosting/vm/). It needs its own domain name
  and certificate, and these ports open: 443 (TCP), 7881 (TCP), and the UDP ports in its settings.

Good to know:

- **Video and sound can't go through a Cloudflare Tunnel.** Browsers send them straight to LiveKit,
  mostly over UDP.
- Plan the LiveKit server's upload at about 1.5 Mbit/s for each student who watches the teacher in
  720p, so 30 students need about 45 Mbit/s. Phones and small windows get a smaller picture.
- Nothing is recorded, and chat isn't kept.

## Lesson videos

Videos are files in the `videos` Docker volume. Teachers upload them in the lesson editor; the API
serves them, checking access on every request. `VIDEO_MAX_MB` sets the largest one allowed.

- **`./lms.sh backup` does not include them**, only the database. Teachers must keep their original
  files. After moving to a new server, or restoring a backup older than a replaced or removed
  video, those lessons say the video can't be played until it is uploaded again.
- Plan disk space: ten hours of video is roughly 10 GB. Uploads are refused when less than 2 GB
  would be left, so that the database never runs out. Check with `df -h`.
- Every viewing uses the server's bandwidth. Compare the provider's monthly allowance with
  (students × hours × about 1 GB).

## Good to know

- The database passwords in `.env` are applied only when the database is first created.
- Only the API can call out to the internet, to manage video rooms on the LiveKit server.
- Postgres and Redis have no published ports, and their network has no route to the internet. Redis
  has no password for that reason.
- Logs are kept to 50 MB per container.
- One server means that if it is down, the site is down. That is accepted for the pilot.
