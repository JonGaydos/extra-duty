# Self-Hosting Guide

Running Signal 90 on one Linux machine with Docker Compose. Written for county IT staff. Every setting is
explained in [operations.md](operations.md); this guide is the step-by-step version.

## What you get

One `docker compose up` starts these containers on one machine:

| Container | What it does |
| --------- | ------------ |
| `caddy` | The front door on ports 80 and 443. With a domain name it gets an HTTPS certificate automatically. |
| `web` | The Signal 90 web app. Exactly one. |
| `worker` | Sends email and alerts and runs the scheduled jobs (reminders, nightly training reset). |
| `postgres` | The database: a live database and a training database. |
| `migrate` | Runs once at each start (database updates), then stops. |

Uploaded files (W-9s, contracts, ops plans, logos) are kept on disk in one folder, the `files` volume, which `web`,
`worker` and `migrate` all mount at `/data`: live files in `/data/live`, training files in `/data/training`. The
worker needs it too, because it attaches W-9s and invoice PDFs to email. W-9s are encrypted by the app before they
are written. To keep the files in a folder of your choice on the machine instead of a Docker volume, set
`FILES_PATH` in `.env` (see below). A cloud install can use S3 storage instead ("S3 storage" in section 2).

Run one web container only. The limit on API key requests (600 a minute per key) is counted inside the web
container, so a second copy would double it.

The web and worker containers get only what they need: the app's settings (`app.env`), a database role that can read
and write rows but not change tables, and the files folder. The database owner password stays in `.env`, which only
Compose, the database and the one-time `migrate` step use.

## 1. Prepare the machine

- A Linux virtual machine (Ubuntu Server 24.04 LTS or Debian 12 work well) with at least 2 CPU cores, 4 GB of
  memory and 40 GB of disk. Give the disk room for growth: W-9s and contracts are stored here.
- Docker Engine with the Compose plugin. Follow Docker's own install page for your distribution, then check:

      docker --version
      docker compose version

- Git, to download the app: `sudo apt install git`.
- A fixed address on your network. For access from outside the building, a domain name (for example
  `extraduty.example.org`) pointing to this machine, with ports 80 and 443 reaching it from the internet so Caddy can
  get its certificate.
- An email account the app can send from (your county mail server or a provider), with its SMTP server name, port,
  user name and password. Sign-in codes are emailed, so nobody can sign in without it.

## 2. Download and configure

    sudo mkdir -p /opt/extra-duty && sudo chown "$USER" /opt/extra-duty
    git clone <the Signal 90 repository> /opt/extra-duty
    cd /opt/extra-duty
    cp .env.example .env
    cp app.env.example app.env
    chmod 600 .env app.env

There are two settings files. Make each secret with the command shown next to it in the file
(`openssl rand -hex 24` or `openssl rand -base64 32`), and never reuse one.

`.env` holds Docker Compose's own settings:

| Setting | What to put |
| ------- | ----------- |
| `SITE_DOMAIN` | Your domain name, for HTTPS. Use a name of its own, such as `signal90.agency.org`, not the agency's bare domain: browsers are told to use HTTPS for it and every name under it. Leave it empty only for a site with no domain name (see below). |
| `POSTGRES_PASSWORD` | The database owner's password. Only the `migrate` step uses it. |
| `APP_DB_PASSWORD` | The password of the database role the app runs as. |
| `FILES_PATH` | Optional. A folder on the machine for the uploaded files (for example `/srv/extra-duty/files`). Unset: the Docker volume `files`. |

`app.env` holds the app's settings:

| Setting | What to put |
| ------- | ----------- |
| `BETTER_AUTH_URL` | The address people type: `https://your-domain` (or `http://the-machine-address` with no domain). |
| `SECRETS_KEY`, `FILE_MASTER_KEY`, `BETTER_AUTH_SECRET` | Three different random secrets. |
| `SEED_ADMIN_EMAIL` | The email address of the first administrator. |
| `APP_ENV` | `production` for the real site, `staging` for a test copy. |
| `STAGING_EMAIL_ALLOWLIST` | Staging only: the testers' addresses (see section 9). |
| `SECRETS_SOURCE` | Optional. Unset keeps the secrets in this file. See "Where secrets come from" for secret files, AWS Secrets Manager or Infisical. |

Leave the lines under "Without Docker Compose only" in `app.env` as they are; Compose sets those itself. Leave the
file storage lines commented out too, unless you use S3 storage.

**A folder on the machine for files.** With `FILES_PATH` set, Docker mounts that folder (a bind mount) instead of the
`files` volume. The app runs as user 1000, so create the folder and give it to that user before the first start:

    sudo mkdir -p /srv/extra-duty/files
    sudo chown -R 1000:1000 /srv/extra-duty/files

If the app cannot write it, `migrate` stops with "Cannot write the file storage folders" and the `chown` to run. A
new `files` volume needs nothing: it takes its owner from the image.

**S3 storage.** For a cloud install, files can go to an S3-compatible service (such as DigitalOcean Spaces or AWS)
instead of a folder. In `app.env`, uncomment and fill in `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_REGION`,
`S3_BUCKET`, `TRAINING_BUCKET` (a second bucket, never the live one), `S3_ACCESS_KEY_ID` and
`S3_SECRET_ACCESS_KEY`. Compose reads its disk defaults from `docker/storage.env` first and `app.env` after it, so
the `app.env` settings win. Use an access key limited to those two buckets. The `files` volume then stays empty, and
backups hold the database with an empty files archive: protect the live bucket itself with the provider's versioning
or replication.

**HTTPS or plain HTTP.** With `SITE_DOMAIN` set, Caddy gets a certificate for the domain and every plain-HTTP request,
including one typed as the machine's IP address, is redirected to `https://` and the domain. Use this for every
real install. With `SITE_DOMAIN` empty, Caddy serves plain HTTP on port 80 and nothing else. That is only for a
machine with no domain name at all, on a closed local network: over plain HTTP, passwords and the emailed sign-in
codes cross the network unencrypted, and anyone on that network who can see the traffic can capture them and sign
in as that person.

**HTTPS provided by someone else** (a tunnel such as Cloudflare, or a cloud load balancer in front of Caddy's plain
HTTP site). Set `APP_URL` to the `https://` address people use. The app then tells browsers to use HTTPS only for
that name (`Strict-Transport-Security`), so the provider needs no setting of its own for it. Two things to check:

- The provider must pass the browser's `Host` header through unchanged (a Cloudflare tunnel and most load balancers
  do; nginx needs `proxy_set_header Host $host;`). If it sends another name, the app does not send the header.
- Point only that one name at this install. Another name sent to the same app with the same `Host` would be told
  to use HTTPS only as well.

**The visitor's address behind Cloudflare.** The sign-in limits and the block after 15 failed sign-ins go by the
visitor's address. Behind a Cloudflare tunnel or Cloudflare's proxy, Caddy sees only the proxy's address, the same for
every visitor, unless `CADDY_TRUSTED_PROXIES` in `.env` lists it:

- A Cloudflare tunnel, with `cloudflared` on this machine or on your local network: the address `cloudflared`
  connects to Caddy from, if it is fixed (for example `CADDY_TRUSTED_PROXIES=10.0.0.5/32`). Otherwise
  `CADDY_TRUSTED_PROXIES=private_ranges`, which is simpler but also believes any device on your local network about
  its own address, so such a device could get another address blocked.
- Cloudflare's proxy in front of Caddy (no tunnel): Cloudflare's published IP ranges, IPv4 and IPv6
  (https://www.cloudflare.com/ips/), separated by spaces. Check the list again now and then; it changes rarely.

From those addresses only, Caddy takes the visitor's address from `CF-Connecting-IP` (else `X-Forwarded-For`) and
passes it to the app. Apply a change with `docker compose up -d`. To confirm, sign in as an admin from outside your
network (a phone off Wi-Fi, for example) and open Management, System, Blocked addresses: "Your address as Signal 90
sees it" shows your public address. If it shows a private or local address, the page says the ban is off for it:
the app never blocks such an address, since behind an untrusted proxy every visitor would share it (each account's
own limits still apply). Check `CADDY_TRUSTED_PROXIES`, and `TRUSTED_PROXY` (see "Several apps on one server"). On
an install reached only on the local network every visitor has such an address, so the ban is off there.

**Once a browser has been told to use HTTPS only, it keeps that for a year** for the name and every name under it.
Never switch the name back to plain HTTP. To retire it, keep HTTPS working on it for a year after the app last
served it, or move people to a new name.

**Copy both files somewhere safe, off this machine** (a password manager or a sealed envelope in a safe). Without
`FILE_MASTER_KEY` nobody can open the W-9s, even from a backup.

## 3. First start

    docker compose up -d --build

The first build takes several minutes. Then check:

    docker compose ps
    docker compose logs migrate

`migrate` should show "live database migrated and seeded" and "training database migrated and seeded" and have
exited with code 0. `web` should be "healthy" after a minute. Open the site in a browser; you should see the
sign-in page.

## 4. First sign-in

The first administrator account exists (from `SEED_ADMIN_EMAIL`) but has no password yet, and sign-in codes are
emailed. Save your email server once from the command line, then use "Forgot password":

    docker compose run --rm -e ROLE=setup-email \
      -e SETUP_EMAIL_FROM="Signal 90 <noreply@your-county.example>" \
      -e SETUP_SMTP_HOST=smtp.your-county.example \
      -e SETUP_SMTP_PORT=587 \
      -e SETUP_SMTP_USER=extraduty \
      -e SETUP_SMTP_PASSWORD='the-mail-password' \
      migrate

(Add `-e SETUP_SMTP_SECURE=true` for a server on port 465.) On any other port the server must offer STARTTLS: mail
is not sent over a connection that stays unencrypted, except to a server on the same machine (localhost or
127.0.0.1). The password is stored encrypted. The command works
only while no email server is saved; after that, change the email server in the app. If you must replace it from
the command line (for example, nobody can sign in because the mail server changed), add `--replace` at the end. A
replacement is recorded in the audit log and every admin is told in the app and by email. Then:

1. On the sign-in page, choose "Forgot password" and enter the `SEED_ADMIN_EMAIL` address.
2. Open the emailed link, choose a password, and sign in. A 6-digit code arrives by email.
3. In the app, open Management, System, Email and send a test email.
4. Fill in the agency details, then invite coordinators and deputies (Management, Users).

## 5. Backups

Back up every night and keep copies off this machine. A backup has two parts, kept in different places:

- **The data**: the database and the files folder, packed into one encrypted file each night.
- **The keys**: `.env` and `app.env`. They hold `FILE_MASTER_KEY`, `SECRETS_KEY`, `BETTER_AUTH_SECRET` and the
  VAPID keys. Never put them in the backup folder. Keep them in a password manager or a secrets store, apart from
  the backups. Without them the W-9 files and the saved email and map passwords in a backup cannot be read, so a
  backup is only as good as the keys kept for it. When a key changes (for example after rotating
  `FILE_MASTER_KEY`, section 8), save the new one too, and keep the old one for the backups made before. With the
  secrets in AWS Secrets Manager or Infisical ("Where secrets come from"), keep a copy in the password manager too.

**Once: the backup key.** The backups are encrypted with [age](https://age-encryption.org). Install it from your
system's packages (for example `sudo apt install age` or `sudo dnf install age`), or put the `age` and `age-keygen`
programs from an age release in a folder on root's `PATH` (such as `/usr/local/bin`), since the backup runs as root
from cron.
Make a key pair, keep the secret key with `.env` and `app.env`, and leave only the public key on the server:

    sudo age-keygen -o /root/extra-duty-backup.key
    sudo sh -c 'age-keygen -y /root/extra-duty-backup.key > /root/extra-duty-backup.pub'
    sudo cat /root/extra-duty-backup.key        # copy all of it into the password manager, with the two files
    sudo shred -u /root/extra-duty-backup.key

The server can then encrypt backups but not read them. The secret key is needed only to restore.

**Every night.** `scripts/backup.sh` dumps the database and packs the live files into a private temporary folder,
encrypts both with the public key into one dated file, `/var/backups/extra-duty/<YYYY-MM-DD>.tar.age`, and removes
the unencrypted copies. Each step must succeed before the next runs, and the dated file is replaced only once
encryption has finished, so a failed run prints why, exits with an error and leaves the backup already there as it
was. A run started while another is going waits for it, so the newest backup is always the one kept. It refuses to
run while `/root/extra-duty-backup.pub` is missing (on a new machine, see section 7, step 2).

Run it once by hand to check it:

    cd /opt/extra-duty
    sudo scripts/backup.sh

Then run it nightly from root's crontab (`sudo crontab -e`) with this line:

    30 1 * * * /opt/extra-duty/scripts/backup.sh

`scripts/backup.sh --help` lists its options: `--out <folder>` for another backup folder (one used only for backups), `--key <file>` for another
public key file and `--install <folder>` for another install folder (by default, the folder above `scripts/`). Put
them in the crontab line rather than editing the script: the updater (section 6) replaces `scripts/backup.sh` with
each release's copy, so it stays current. An install set up with an earlier version of this guide may have its own
`/opt/extra-duty/backup.sh`; point the crontab line at `scripts/backup.sh` instead and delete the old file.

Copy `/var/backups/extra-duty` to another machine or offsite storage, and delete old files on a schedule your records
policy allows. To have the script copy each new backup to an S3 bucket itself, set `BACKUP_S3_URI` (see "Backups to
S3" under "Running on AWS").

While it runs, the script needs free space for about twice the data: the database dump and the packed files sit in a
temporary folder until they are encrypted. It uses the system's temporary folder (`/tmp`), or the folder in `TMPDIR`
when that is set. Where `/tmp` is held in memory, set `TMPDIR` to a folder on disk in the crontab line, for example
`TMPDIR=/var/tmp /opt/extra-duty/scripts/backup.sh`.

Each backup is an encrypted tar archive holding `extra_duty.dump` (the database, in `pg_dump`'s custom format) and
`files.tar.gz` (the `live` folder of the files folder). The files are packed by `tar` inside the `migrate`
container, which mounts the files folder at `/data`, so it works the same whether that is the `files` volume or a
`FILES_PATH` folder, and keeps each file's owner. Each file is written whole (beside the old one, then renamed over
it), so a copy taken while the site runs never holds a half-written file; a W-9 uploaded during the copy is in the
next night's backup.

The training database and files are not backed up; they are rebuilt automatically.

## 6. Updates

Update with `scripts/update.sh`. It makes the folder match the new release exactly: files the release added or
changed are copied in, and files it no longer has are removed, so a page taken out of the app cannot stay behind
and break the build. Then it restarts the app on the new version, in one of two ways:

- **Build here** (the default, or `UPDATE_FROM=build` in `.env`): it runs `docker compose up -d --build`, which takes
  several minutes and the memory of a build.
- **Pull the release image** (`UPDATE_FROM=image` in `.env`): each release publishes its image on GitHub's registry
  (`ghcr.io/<owner>/<repository>`) and names it in the tarball's `release-image` file, pinned by its digest, so the
  tarball's checksum covers it. The updater pulls that exact image before changing any file (a failed pull changes
  nothing), tags it as the install's image, and runs `docker compose up -d --no-build`. The server needs to reach
  ghcr.io; nothing is built on it. The image is published for `linux/amd64` (Intel and AMD) only; on an ARM
  server (such as AWS Graviton or a Raspberry Pi), use `--build`. A git clone has no `release-image`, so its update stops before changing
  anything: run it with `--build`, or give the published release tarball with `--source`.

`--image` or `--build` chooses for one run, whatever `.env` says.

    cd /opt/extra-duty
    scripts/update.sh --dry-run
    scripts/update.sh

The updater of the version you are on runs the update, so an install on a version without `scripts/revert.sh` makes
no backup of its own on its next update: that one time, run `sudo scripts/backup.sh` first.

- In a git clone (step 2), it fetches the branch's upstream and makes the folder match it; the clone is left clean.
  Commits made in the clone itself stop it.
- Otherwise, give it the release tarball, as an address or a downloaded file:
  `scripts/update.sh --source https://<address of the release tarball>`. It downloads over HTTPS only and refuses an
  `http://` address.
- To update to the newest release without its address each time, set `UPDATE_SOURCE` in `.env` to the latest
  release's tarball, `https://github.com/<owner>/<repository>/releases/latest/download/signal-90.tar.gz`. Each release
  publishes its tarball under that shared name too, with its `.sha256`, so a plain `scripts/update.sh` takes the newest
  release, checksum checked as above. When that release is the version already installed, it changes nothing; when it
  is older, it stops with "Nothing was changed". `--source` still picks any release for one run. The update to the first
  release with this (0.15.0) is made by the old updater, so that one time give its address with `--source`.
- Each release publishes its tarball, `signal-90-<version>.tar.gz`, with its SHA-256 checksum beside it,
  `signal-90-<version>.tar.gz.sha256` (on the repository's Releases page), and the same pair as `signal-90.tar.gz` and
  `signal-90.tar.gz.sha256` for the latest-release address. Before unpacking, the updater checks the
  tarball against that checksum: for an address it downloads `<address>.sha256`, and for a downloaded file it reads
  the `.sha256` file in the same folder. When the checksum is missing or does not match, it stops with "Nothing was
  changed". `--no-checksum` skips the check; use it only for a source that publishes no checksum (such as a code
  host's automatic source archive), and only from an address you trust.
- It lists every file it would add (`+`), change (`~`) and remove (`-`), then asks before changing anything.
  `--dry-run` lists and stops; `--yes` skips the question (for a script).
- Before it changes any file, it backs up the database and files with `scripts/backup.sh` (through `sudo` when it is
  not run as root), as `/var/backups/extra-duty/pre-update-<date>-<time>.tar.age`, so the nightly backup never
  replaces it. If the backup fails, it stops with "nothing was changed". When the crontab line gives `backup.sh`
  another `--out` or `--key`, give the same with `--backup-out <folder>` and `--backup-key <file>`. `--no-backup`
  skips the backup; the update then cannot be undone with `scripts/revert.sh`. Delete old `pre-update-` backups on
  the same schedule as the nightly ones.
- It keeps the release it replaces as `var/previous-release.tar.gz` and writes `var/last-update`: the two versions,
  the backup, and whether the update finished. Run again after an update that did not finish, it keeps that first
  backup and saved release, since they are still the state before it.
- It never touches these: `.env`, `app.env`, `docker-compose.override.yml`, the `files` folder (and the
  `FILES_PATH` folder when it is inside the install, as `docker compose config` reports it; it stops if Compose
  cannot read the settings), `backups`, a `--backup-out` folder inside the install, `backup.sh`, `var`, `.git` and
  any file ending in `.local`. Put any other file of your own outside the install folder, or it is removed.
- It refuses to run in a folder that does not look like an install, with a download that is not a release, or with
  a tarball that does not match its checksum. With `UPDATE_FROM=image` it also refuses a release with no published
  image, or one that is not a ghcr.io image pinned by digest; run it with `--build` to build that release instead.
- It never touches Docker volumes and never runs `docker compose down`, so the database and the files stay.

Do not unpack a release tarball over the folder with `tar`: that keeps files the new release removed.

The `migrate` container runs once with the new version (database updates), then `web` and `worker` restart on it.
Check `docker compose logs migrate` and the site. If you run a staging copy, update it first and check it there
(see operations.md, "Release path").

**Undoing an update.** If the new version does not work, `scripts/revert.sh` puts back the version that ran before
the last update, with the database and files from the backup that update made first. Everything entered on the site
since that backup is lost, so decide soon after the update. Put the backup's secret key back in
`/root/extra-duty-backup.key` from the password manager (`chmod 600`), then:

    cd /opt/extra-duty
    sudo scripts/revert.sh
    sudo shred -u /root/extra-duty-backup.key

- It shows the two versions and the backup it will use, and asks first (`--yes` skips the question; `--key <file>`
  reads the secret key from another file).
- On an install that pulls published images (`UPDATE_FROM=image`), it pulls the old version's image first, so a
  pull that fails changes nothing.
- It stops `web` and `worker` and restores the backup into a new database, which then takes the live one's place.
  The database as it was is kept as `extra_duty_before_revert_<date>_<time>`; once the site is checked, drop it with
  the command the script prints. Until that swap, a failure starts the site again on the new version and changes
  nothing.
- It empties the training database, which the release step fills again with demo data, and puts the backup's files
  back. If either step fails, fix the cause and run `sudo scripts/revert.sh` again: it finishes without restoring the
  database a second time.
- With S3 storage (`STORAGE_DRIVER=s3`), backups do not hold the stored files, so the revert leaves them as they
  are. To put them back as they were before the update, restore them from the bucket's versioning.
- Then it runs `scripts/update.sh` with the saved release, which restarts the app on the old version. If that step
  fails, the database and files are already back: fix the cause and run the command the script prints.

An update made with `--no-backup` cannot be undone this way; restore an earlier backup by hand (section 7).

## 7. Restore

To bring the site back from a backup (for example after a disk failure, on a new machine set up through step 2),
you need the backup file and, from the password manager, `.env`, `app.env` and the backup's secret key. To undo an
update, use `scripts/revert.sh` instead (section 6, "Undoing an update").

1. Put `.env` and `app.env` back in `/opt/extra-duty` from the password manager (`chmod 600 .env app.env`). Their
   `FILE_MASTER_KEY` and `SECRETS_KEY` must be the ones in use when the backup was made.
2. Put the backup's secret key back in `/root/extra-duty-backup.key` (`chmod 600`). On a new machine, make the
   public key the nightly backups need from it:
   `sudo sh -c 'age-keygen -y /root/extra-duty-backup.key > /root/extra-duty-backup.pub'`. Until it is there,
   `scripts/backup.sh` refuses to run.
3. Decrypt the backup into a private temporary folder and restore from it:

       cd /opt/extra-duty
       restore=$(mktemp -d)
       age -d -i /root/extra-duty-backup.key /var/backups/extra-duty/2026-11-24.tar.age | tar -C "$restore" -xf -
       docker compose up -d postgres
       docker compose stop web worker
       docker compose exec -T postgres pg_restore -U extra_duty_owner -d extra_duty --clean --if-exists --no-owner \
         < "$restore/extra_duty.dump"
       docker compose run --rm --no-deps --user 0 --entrypoint tar -v "$restore:/backup" migrate \
         -C /data -xzf /backup/files.tar.gz
       docker compose up -d
       rm -rf "$restore"
       shred -u /root/extra-duty-backup.key

The second `tar` line puts the live files back into the files folder with their names and owner (the app's user,
1000). With `FILES_PATH` you can unpack into that folder directly instead
(`tar -xzf "$restore/files.tar.gz" -C <FILES_PATH>`, then `chown -R 1000:1000 <FILES_PATH>`).

Then sign in and open a W-9 to confirm the files decrypt. If they do not, `app.env` does not hold the keys that were
in use when the backup was made.

## 8. Rotating the W-9 encryption key

When someone who knew `FILE_MASTER_KEY` leaves, or if it may have leaked:

    sudo scripts/backup.sh
    docker compose stop web worker
    docker compose run --rm -e ROLE=rotate-file-key \
      -e FILE_MASTER_KEY_OLD='the current key' -e FILE_MASTER_KEY='the new key' migrate

Make the new key first with `openssl rand -base64 32`. The command goes through the files one by one, in the same
order every time, and prints how many moved, how many were already on the new key, and any it could not read. If it
stops part way (power loss, a closed terminal), run it again: files already on the new key are recognized and
skipped, and a file is never left half written. If it lists files it could not read, it ends with an error: restore
those files from the backup and run it again. When it finishes with no errors, put the new key in `app.env` as
`FILE_MASTER_KEY`, save it in the password manager, and start again with `docker compose up -d`. Keep the old key
in the password manager too (not with the backups): older backups still need it. With the secrets in AWS Secrets
Manager or Infisical, follow the steps for that source in operations.md, "Rotating FILE_MASTER_KEY".

## 9. A staging copy

A staging copy checks new versions on made-up data before the real site gets them. Run it on a second machine set
up the same way, with `APP_ENV=staging`, its own secrets and its own address. It loads demo data by itself and keeps
email in its Outbox instead of sending it, with one exception: sign-in codes, invitations and password reset links
go out to the addresses in `STAGING_EMAIL_ALLOWLIST` (comma-separated, in `app.env`), so testers can sign in. Put the
testers' own addresses there, including `SEED_ADMIN_EMAIL`. Invoices and every other email never leave staging, even
to an address on the list.

## Other kinds of host

The steps above assume a Linux machine of your own. A storage server, a NAS or another host that runs Docker works
with the same files; these are the usual differences.

1. **Folder.** Put the project in a folder on persistent storage instead of `/opt/extra-duty`, and use that folder
   wherever this guide says `/opt/extra-duty`.
2. **Files on a bind mount.** To keep the uploaded files in a folder of your choice, create it, give it to the app's
   user (1000), and set it in `.env`:

       sudo mkdir -p <project folder>/files
       sudo chown -R 1000:1000 <project folder>/files

   In `.env`: `FILES_PATH=<project folder>/files`.
3. **Ports 80 and 443 taken.** When the host's own web interface uses ports 80 and 443, publish Caddy on another
   port. Create `docker-compose.override.yml` next to `docker-compose.yml` (Compose reads it automatically):

       services:
         caddy:
           ports: !override
             - "8380:80"

   `!override` needs Docker Compose 2.24.4 or newer (`docker compose version`). Do not change the `ports` lines in
   `docker-compose.yml` itself; the updater puts the release's `docker-compose.yml` back and starts Compose at once,
   which then tries ports 80 and 443. Leave `SITE_DOMAIN` empty (plain HTTP on the local network; see "HTTPS or plain
   HTTP" above) and set `BETTER_AUTH_URL=http://<server address>:8380` in `app.env`. Automatic HTTPS with a domain
   needs ports 80 and 443 from the internet to reach Caddy, which this port change does not give.
4. **Backups where `/root` or the crontab do not last.** Some hosts empty `/root`, `/tmp` or root's crontab when they
   restart. Keep the backup's public key on persistent storage (it is not a secret; the secret key still goes to the
   password manager only), keep the backups in a folder there too, and pass both to the script:
   `<project folder>/scripts/backup.sh --out <backup folder> --key <public key file>`, with `TMPDIR` set to a folder
   on disk when `/tmp` is held in memory (`env TMPDIR=<disk folder> <project folder>/scripts/backup.sh ...`). Schedule that line with the host's own task scheduler instead of the
   crontab. Install `age` there as in section 5, in a way the host keeps across restarts, in a folder on the `PATH` that `sudo` and
   the scheduler use (or add that folder to `PATH` in the scheduled line). In the restore steps
   (section 7) use the project folder and that key path.
5. **Update.** As in section 6, from the project folder:

       sudo env TMPDIR=<disk folder> scripts/backup.sh --out <backup folder> --key <public key file>
       scripts/update.sh --dry-run
       scripts/update.sh

   Leave out `env TMPDIR=<disk folder>` when `/tmp` is on disk; `sudo` drops a `TMPDIR` set before it, so it is
   passed through `env`. The `files` folder from step 2 and `docker-compose.override.yml` from step 3 are kept.

## Where secrets come from

The app's secrets are `FILE_MASTER_KEY`, `SECRETS_KEY`, `BETTER_AUTH_SECRET`, `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` (and `FILE_MASTER_KEY_OLD` during
a key rotation). `SECRETS_SOURCE` in `app.env` chooses where they come from:

| `SECRETS_SOURCE` | Where the secrets are |
| ---------------- | --------------------- |
| `env` (the default) | In `app.env`, as in section 2. Any of them can be read from a file instead: set `<NAME>_FILE` to the file's path, such as `SECRETS_KEY_FILE=/run/secrets/secrets_key`, as with Docker or Kubernetes secrets. One line break at the end of the file is ignored. Setting both `NAME` and `NAME_FILE` is refused. |
| `aws` | In one AWS Secrets Manager secret, read with the server's AWS role ("Running on AWS" below). |
| `infisical` | In an Infisical project, read with a machine identity ("Infisical" below). |

**How it works.** Each time a container starts, before the app starts, the entry point fetches the secrets inside
the container and keeps them in that container's memory. Nothing is written to disk, and the log lists the names it
set, never the values. A secret the source holds wins over `app.env`; one it does not hold keeps the value in
`app.env`, so you can move secrets over one at a time. Leave the secret lines in `app.env` empty once the source
holds them. If the source cannot be read, or `FILE_MASTER_KEY`, `SECRETS_KEY` or `BETTER_AUTH_SECRET` is in neither
place, the container stops with "Cannot start: loading secrets from SECRETS_SOURCE=..." and the setting or secret
name involved. With `env` and no `<NAME>_FILE` setting, nothing extra runs at start.

A changed secret is read at the next start of each container: `docker compose up -d --force-recreate`.

### Infisical

1. In Infisical, open (or create) a project and an environment, such as `prod`. Add the secrets under the names
   above, in the environment's root folder or a folder of their own, such as `/signal90`. Secrets imported into that
   folder are read too; a secret stored in the folder itself wins over an imported one.
2. Create a machine identity with Universal Auth, give it read access to that project only, and create a client
   secret for it. Where your Infisical plan allows it, limit the client secret to this server's address.
3. In `app.env`:

       SECRETS_SOURCE=infisical
       INFISICAL_CLIENT_ID=<the identity's client ID>
       INFISICAL_CLIENT_SECRET=<its client secret>
       INFISICAL_PROJECT_ID=<the project's ID>
       INFISICAL_ENVIRONMENT=prod
       INFISICAL_SECRET_PATH=/signal90

   Leave out `INFISICAL_SECRET_PATH` for the root folder. For a self-hosted Infisical, also set
   `INFISICAL_SITE_URL` to its address (default `https://app.infisical.com`). A self-hosted Infisical must be new
   enough to serve `/api/v4/secrets`: an older one (such as v0.146) answers 404, and the start stops with "Reading
   Infisical secrets failed with HTTP 404". Update it to a current image, `infisical/infisical:latest` (the
   `latest-postgres` tag stopped updating in 2025).
4. `docker compose up -d --force-recreate`, then `docker compose logs migrate`: it shows "Secrets from infisical:
   set ..." with the names.

The client secret stays in `app.env`, so keep that file private (`chmod 600`) as before. The app process never
gets it (the entry point removes it after the fetch), but Docker keeps it in each container's settings, where anyone
who can run `docker inspect` on the server can read it; only trusted admins should have Docker access. The app uses Infisical's
REST API: it logs in at `/api/v1/auth/universal-auth/login` and reads `/api/v4/secrets`. For a key rotation, the old
key goes in a secret of its own, `FILE_MASTER_KEY_OLD` (operations.md, "Rotating FILE_MASTER_KEY").

## Running on AWS

One EC2 instance runs the install as in sections 1 to 7. These are the parts that differ on AWS. Nothing on the
server holds an AWS access key: the app, the backup script and the `aws` tool use the instance's role.

**The instance role.** Create an IAM role for EC2 and attach it to the instance. Give it only what it uses (replace
the names, region and account number):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "secretsmanager:GetSecretValue",
      "Resource": "arn:aws:secretsmanager:us-east-1:111122223333:secret:signal90/prod-*" },
    { "Effect": "Allow", "Action": ["ses:SendEmail", "ses:SendRawEmail"],
      "Resource": "arn:aws:ses:us-east-1:111122223333:identity/agency.org" },
    { "Effect": "Allow", "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::agency-signal90-backups/signal90/*" }
  ]
}
```

**Let the containers use the role.** The containers reach the instance metadata service through Docker's network,
one hop further than the host. With the default hop limit of 1 they get no credentials, and the start stops with a
credentials error. Set the hop limit to 2, keeping IMDSv2 required:

    aws ec2 modify-instance-metadata-options --instance-id i-0123456789abcdef0 \
      --http-tokens required --http-put-response-hop-limit 2 --http-endpoint enabled

**The secret.** Create one Secrets Manager secret (such as `signal90/prod`) of the type "Other type of secret", in
plaintext form, holding a JSON object of name and value:

```json
{
  "FILE_MASTER_KEY": "<openssl rand -base64 32>",
  "SECRETS_KEY": "<openssl rand -base64 32>",
  "BETTER_AUTH_SECRET": "<openssl rand -base64 32>",
  "VAPID_PUBLIC_KEY": "<from npx web-push generate-vapid-keys>",
  "VAPID_PRIVATE_KEY": "<from npx web-push generate-vapid-keys>",
  "VAPID_SUBJECT": "mailto:it@agency.org"
}
```

Then, in `app.env`, set `SECRETS_SOURCE=aws`, `SECRETS_AWS_SECRET_ID=signal90/prod` and
`SECRETS_AWS_REGION=us-east-1`, and leave the secret lines empty. A key rotation stores the new key as a new version
of this secret; the rotation reads the old key from the version before (operations.md, "Rotating FILE_MASTER_KEY").

**A secret in another AWS account** (for example a security account that holds secrets for several teams). Set
`SECRETS_AWS_SECRET_ID` to the secret's full ARN; a name alone is looked up in the instance's own account. Three
things must allow the read:

1. The instance role's policy, as above, with the secret's ARN.
2. A resource policy on the secret, in the other account, allowing the instance role:

   ```json
   { "Version": "2012-10-17", "Statement": [ { "Effect": "Allow",
     "Principal": { "AWS": "arn:aws:iam::111122223333:role/signal90-instance" },
     "Action": "secretsmanager:GetSecretValue", "Resource": "*" } ] }
   ```

3. The secret must be encrypted with a customer managed KMS key, not the default `aws/secretsmanager` key, which
   cannot be used from another account. That key's policy allows the role `kms:Decrypt` through Secrets Manager:

   ```json
   { "Effect": "Allow", "Principal": { "AWS": "arn:aws:iam::111122223333:role/signal90-instance" },
     "Action": "kms:Decrypt", "Resource": "*",
     "Condition": { "StringEquals": { "kms:ViaService": "secretsmanager.us-east-1.amazonaws.com" } } }
   ```

   Add `kms:Decrypt` on that key's ARN to the instance role's policy as well.

**Domain names with Route 53.** Use one domain and give each site a name under it, such as `signal90.agency.org`.
Attach an Elastic IP to the instance, and in the domain's Route 53 hosted zone add an `A` record for each name
pointing at it. Set `SITE_DOMAIN` in `.env` to the name. The instance's security group must let in TCP 80 and 443
and UDP 443 from anywhere (Caddy needs port 80 to get the certificate); allow SSH only from your own address, or use
Session Manager instead.

**Cloudflare in front of the instance.** When the name's DNS is in Cloudflare instead of Route 53, Cloudflare can
block addresses before they reach the server: a blocked visitor gets Cloudflare's page and the instance sees nothing.
Signal 90's own block after 15 failed sign-ins stays as it is; Cloudflare's blocks are separate and do not show in
Signal 90. Set it up this way:

- In Cloudflare, an `A` record for the name pointing at the Elastic IP, **Proxied** (orange cloud). "DNS only" blocks
  nothing and shows everyone the instance's address.
- SSL/TLS mode **Full (strict)**: Cloudflare reaches Caddy over HTTPS and checks its certificate ("Flexible" makes
  an endless redirect). Leave "Always Use HTTPS" off: Caddy already sends visitors to HTTPS, and it gets its
  certificate over port 80 through Cloudflare.
- `CADDY_TRUSTED_PROXIES` in `.env`: Cloudflare's published ranges ("The visitor's address behind Cloudflare" in
  section 2). Without it every visitor has Cloudflare's address, and 15 failed sign-ins among all of them block
  everyone.
- The security group: TCP 80 and 443 only from Cloudflare's IPv4 and IPv6 ranges (https://www.cloudflare.com/ips/),
  not from anywhere, and no UDP 443. Otherwise anyone can skip Cloudflare, and its blocks, by going to the Elastic IP.
  A customer-managed prefix list holding the ranges keeps them in one place for every app on the server. Check the
  list against Cloudflare's now and then; it changes rarely.
- Blocks, in Cloudflare's Security settings: IP Access Rules block an address, a range, a network (ASN) or a
  country until someone removes them, which makes them the place for known threats and for permanent bans. A rate
  limiting rule on `POST /api/auth/sign-in/email` slows guessing before it reaches the server. Test before turning on
  Bot Fight Mode or a challenge on every page: calendar subscriptions (`/api/v1/calendar.ics`) and scripts using an
  API key are not browsers and would be refused.

**Email with Amazon SES and the role.** In SES, verify the sending domain (SES can add its DKIM records to Route 53
for you), then request production access: in the SES sandbox mail goes only to verified addresses, so deputies and
vendors would get nothing. In the app, an admin opens Management, System, Email, chooses Amazon SES, sets the region
and saves no API key (if one is saved, tick "Remove the saved API key"). Mail then goes out with the instance role.
Send a test email.

**Backups to S3.** Install the AWS command line tool (version 2) on the instance. Create a bucket for backups with
public access blocked, and give the role `s3:PutObject` on the backup prefix (above). Set `BACKUP_S3_URI` in the
crontab line; root's crontab has a short `PATH`, so add the folder the `aws` tool is in:

    30 1 * * * PATH=/usr/local/bin:/usr/bin:/bin BACKUP_S3_URI=s3://agency-signal90-backups/signal90 /opt/extra-duty/scripts/backup.sh

After each good backup the script copies the new file to `<BACKUP_S3_URI>/<YYYY-MM-DD>.tar.age`; it is already
encrypted with age. If the copy fails, the local backup is kept, the script says why and exits with an error. Delete
old copies with a lifecycle rule on the bucket, keeping them as long as your records policy requires:

```json
{
  "Rules": [
    { "ID": "expire-old-signal90-backups", "Status": "Enabled",
      "Filter": { "Prefix": "signal90/" },
      "Expiration": { "Days": 90 },
      "NoncurrentVersionExpiration": { "NoncurrentDays": 30 } }
  ]
}
```

    aws s3api put-bucket-lifecycle-configuration --bucket agency-signal90-backups --lifecycle-configuration file://lifecycle.json

Uploaded files stay on the instance's disk (an EBS volume) and are in each backup. Still delete old local backups in
`/var/backups/extra-duty` on a schedule, or the disk fills.

**Several sites on one instance.** See the next section.

## Several apps on one server

Each install has its own folder, its own `.env` and `app.env`, and its own database and files. Only one program can
use ports 80 and 443, so the installs share one Caddy. In each install's `.env`, give it a name and a network range
of its own:

    COMPOSE_PROJECT_NAME=signal90-north
    EDGE_SUBNET=172.30.27.8/29
    TRUSTED_PROXY=172.30.100.2

`TRUSTED_PROXY` is the shared Caddy's address (below): web believes the client address only from it. Ranges must not
overlap between installs. If two installs run different versions, also give each its own `EXTRA_DUTY_IMAGE`, such
as `signal90-north`. Unset, every one of these keeps the single-install value, so an existing install changes
nothing.

**The shared Caddy** runs from a folder of its own, such as `/opt/caddy-shared`, with this `docker-compose.yml`:

```yaml
name: caddy-shared
services:
  caddy:
    image: caddy:2.10-alpine
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config
    networks:
      shared:
        ipv4_address: 172.30.100.2
networks:
  shared:
    name: caddy-shared
    ipam:
      config:
        - subnet: 172.30.100.0/24
volumes:
  caddy-data: {}
  caddy-config: {}
```

Its `Caddyfile` keeps the rules from `docker/caddy/Caddyfile.https` for every site: the HTTPS-only header, the 405
for writes to Next's static files, and the one client address passed to the app. Behind Cloudflare, also copy the
global `servers` block from the top of `Caddyfile.https`, with the ranges written in (see "The visitor's address
behind Cloudflare"):

```
(signal90) {
	encode zstd gzip
	header Strict-Transport-Security "max-age=31536000; includeSubDomains"
	@staticWrite {
		path /_next/static/*
		not method GET HEAD
	}
	respond @staticWrite 405
	reverse_proxy {args[0]} {
		header_up X-Forwarded-For {client_ip}
	}
}

north.agency.org {
	import signal90 signal90-north-web-1:3000
}

south.agency.org {
	import signal90 signal90-south-web-1:3000
}
```

`signal90-north-web-1` is the web container's name: the install's `COMPOSE_PROJECT_NAME`, then `-web-1`. Start the
shared Caddy first (`docker compose up -d` in its folder), since it makes the `caddy-shared` network.

**Each install** then joins that network and stops starting its own Caddy, with a `docker-compose.override.yml` next
to its `docker-compose.yml` (Compose reads it automatically, and the updater keeps it):

```yaml
services:
  caddy:
    profiles: ["own-caddy"]
  web:
    networks: [backend, edge, caddy-shared]
networks:
  caddy-shared:
    external: true
```

The `profiles` line means the install's own Caddy is never started. Leave `SITE_DOMAIN` empty in the install's
`.env`; the shared `Caddyfile` holds the names. Check the merged file with `docker compose config` before the first
start. For backups, give each install's crontab line its own `--install`, `--out` and `BACKUP_S3_URI`.

When an update changes `docker/caddy/Caddyfile.https`, make the same change in the shared `Caddyfile` and restart
the shared Caddy (`docker compose restart` in its folder); the install's own Caddy files are not used.

## Troubleshooting

| Problem | Check |
| ------- | ----- |
| The site does not load | `docker compose ps`; `docker compose logs caddy web`. |
| `web` never becomes healthy | `docker compose logs migrate web`. `migrate` must have exited with code 0. |
| No HTTPS certificate | DNS for `SITE_DOMAIN` must point here, and ports 80 and 443 must reach this machine. `docker compose logs caddy`. |
| No email arrives | Management, System, Email: send a test. Then `docker compose logs worker`. |
| "Too many attempts" or "Too many failed sign-ins from this network" for everyone | `TRUSTED_PROXY` must be where Caddy reaches web from: the edge network, `EDGE_SUBNET` (the default, `172.30.27.0/29`, when `TRUSTED_PROXY` is unset), or the shared Caddy's address. Behind Cloudflare, `CADDY_TRUSTED_PROXIES` must list it (see "The visitor's address behind Cloudflare"); Management, System, Blocked addresses shows the address Signal 90 sees for you. After fixing it, an admin lifts any block in Management, System, Blocked addresses. If no admin can sign in, lift every block from the server: `docker compose run --rm -e ROLE=lift-ip-blocks migrate` (add an address at the end to lift only that one). It prints each address it lifted, and each lift is recorded in the audit log. |
| A container stops with "Cannot start: loading secrets" | The message names the source and the setting or secret that is missing or refused. See "Where secrets come from". |
| Health | `curl http://localhost/api/health` (or your domain): `"status":"ok"`. |

## First real build on a Docker host: checklist

Signal 90's container image was written without a Docker host to build it on. Its entry points were checked by
running the same commands directly, but the first real build needs these checks once:

1. `docker compose config` prints the merged file with no errors (it checks `.env` and `app.env` too).
2. `docker compose build` succeeds. It must not download a font: if the build log mentions Google Fonts, stop.
3. `docker compose up -d`: `migrate` exits with code 0; `web` turns healthy; `worker` stays up and its log says
   "worker started (live and training)". `docker compose exec web ls -ld /data/live /data/training` shows both
   folders owned by `node`.
4. The image tags pinned in `docker-compose.yml` (`postgres`, `caddy`) pull. If one is no longer published, choose
   its current tag and note it here.
5. `docker compose exec postgres psql -U extra_duty_app -d extra_duty -c 'create table t (i int)'` fails with
   "permission denied" (the app's role cannot change the schema).
6. The app containers hold no owner secret: `docker compose exec web env | grep -c POSTGRES_PASSWORD` and the same
   for `worker` print 0. Uploading a W-9 in the app works, a file appears in both `docker compose exec web ls -R
   /data/live` and the same for `worker`, and an invoice email with the W-9 attached is sent (the worker reads the
   same folder).
7. With `SITE_DOMAIN` set, `curl -I http://<machine IP>/` answers 301 with `Location: https://<domain>/`, and
   `curl -I https://<domain>/` carries `Strict-Transport-Security`. With it empty, the site answers on plain HTTP,
   and pages carry `Strict-Transport-Security` only when the app's public address (`APP_URL`, else
   `BETTER_AUTH_URL`) starts with `https://`, as it does behind a provider that serves HTTPS for you (a tunnel or a
   load balancer). Browsers ignore the header over plain HTTP, so a LAN-only install is not affected. Any method but
   GET or HEAD on `/_next/static/...` answers 405.
8. `curl -H 'X-Forwarded-For: 203.0.113.9' http://localhost/api/health` works, and the sign-in throttle keys on your
   real address, not the forged one: five wrong passwords for one account from your browser lock that account for
   your address only.
9. Steps 4 (first sign-in), 5 (backup) and 7 (restore, on a spare machine) of this guide work end to end. Running
   `setup-email` a second time is refused.
10. Switch to training as a coordinator, practice as a deputy, and confirm the TRAINING banner, the Outbox, and that
   the nightly reset runs (the worker log has no "failed" lines after 3:00 AM).
11. `docker compose stop web` then `docker compose start web`: the site comes back without running `migrate` again
   by hand.
12. With `FILES_PATH` set to a new empty folder not owned by user 1000, `migrate` stops with "Cannot write the file
   storage folders"; after the `chown`, it starts. The backup and restore `tar` lines (sections 5 and 7) work.
