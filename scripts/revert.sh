#!/usr/bin/env bash
# Undoes the last update: puts back the release that ran before it (var/previous-release.tar.gz) and the database and
# files from the backup scripts/update.sh made just before it (var/last-update names both). Everything entered on the
# site since that backup is lost. Run it as root, with the backup's secret key back in place from the password
# manager:
#
#   sudo scripts/revert.sh [--yes] [--key <secret key file>]
#
# The backup is restored into a new database, which then takes the live one's place; the live one is kept, renamed
# extra_duty_before_revert_<date>_<time>, until you drop it. Until that swap, a failure starts the site again on the
# version it was on and changes nothing. The training database is emptied and rebuilt by the release step, since the
# update changed it too. Then scripts/update.sh puts back the old release's files and restarts the app.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: sudo scripts/revert.sh [--yes] [--key <secret key file>]
  --yes  Do not ask before going back.
  --key  The backup's age secret key. Default: /root/extra-duty-backup.key
EOF
}

die() {
  echo "revert: $*" >&2
  exit 1
}

# One field of var/last-update (lines of name=value).
record_field() {
  local file=$1 name=$2
  sed -n "s/^$name=//p" "$file" | head -n 1
}

# The SHA-256 of a file, in lowercase hex (sha256sum on Linux, shasum on macOS).
sha256_of() {
  local file=$1
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -- "$file" | awk '{ print $1 }'
  else
    shasum -a 256 -- "$file" | awk '{ print $1 }'
  fi
}

# The database grants docker/postgres/init.sh gives a new install, for a database made here.
grants() {
  local db=$1
  cat <<SQL
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE $db TO extra_duty_app;
GRANT USAGE ON SCHEMA public TO extra_duty_app;
ALTER DEFAULT PRIVILEGES FOR ROLE extra_duty_owner GRANT USAGE ON SCHEMAS TO extra_duty_app;
ALTER DEFAULT PRIVILEGES FOR ROLE extra_duty_owner GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON TABLES TO extra_duty_app;
ALTER DEFAULT PRIVILEGES FOR ROLE extra_duty_owner GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO extra_duty_app;
ALTER DEFAULT PRIVILEGES FOR ROLE extra_duty_owner GRANT EXECUTE ON FUNCTIONS TO extra_duty_app;
SQL
}

main() {
  local yes=0 key=/root/extra-duty-backup.key
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --yes | -y) yes=1 ;;
      --key)
        [[ -n "${2:-}" ]] || die "--key needs a file"
        key=$2
        shift
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *)
        usage >&2
        exit 2
        ;;
    esac
    shift
  done

  local dir
  dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
  local record="$dir/var/last-update" archive="$dir/var/previous-release.tar.gz"
  [[ -f "$record" ]] || die "there is no update to undo ($record is missing; scripts/update.sh writes it). Nothing was changed"
  local backup from to when
  backup=$(record_field "$record" backup)
  from=$(record_field "$record" from_version)
  to=$(record_field "$record" to_version)
  when=$(record_field "$record" date)
  if [[ -z "$backup" || "$backup" == none ]]; then
    die "the last update ($from to $to) ran with --no-backup, so there is no backup to go back to. Nothing was changed. To restore an earlier backup, see docs/self-hosting.md, section 7"
  fi
  [[ -f "$backup" ]] || die "the backup made before the update, $backup, is missing. Nothing was changed. Copy it back from your offsite copies, then run this again"
  [[ -f "$archive" && -f "$archive.sha256" ]] || die "the release before the update ($archive and its .sha256) is missing. Nothing was changed"
  # The saved release must be whole before anything stops: scripts/update.sh checks it again only after the swap.
  local expected actual
  expected=$(awk 'NR == 1 { print tolower($1) }' "$archive.sha256")
  actual=$(sha256_of "$archive")
  [[ "$expected" =~ ^[0-9a-f]{64}$ && "$actual" == "$expected" ]] || die "the release before the update ($archive) does not match its checksum, so it cannot be put back. Nothing was changed"
  tar -tzf "$archive" >/dev/null 2>&1 || die "the release before the update ($archive) cannot be unpacked, so it cannot be put back. Nothing was changed"
  # A release with no published image (one built from source) is built again, even when .env says UPDATE_FROM=image.
  local -a update_args=(--yes --no-backup --source "$dir/var/revert-release.tar.gz")
  local image_ref
  image_ref=$(tar -xzOf "$archive" release-image 2>/dev/null | awk 'NR == 1 { print $1 }') || image_ref=""
  [[ "$image_ref" =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._/-]+@sha256:[0-9a-f]{64}$ ]] || update_args+=(--build)
  local resume="scripts/update.sh ${update_args[*]/#"$dir"\//}"
  [[ -r "$key" ]] || die "cannot read the backup's secret key $key. Put it back from the password manager (chmod 600) and run this as root (sudo). Nothing was changed"
  command -v age >/dev/null 2>&1 || die "age is not installed (see docs/self-hosting.md, section 5). Nothing was changed"

  local keep_db
  keep_db="extra_duty_before_revert_$(date +%Y%m%d_%H%M%S)"
  echo "Install: $dir"
  echo "Goes back from $to to $from, as it was before the update of $when:"
  echo "  the app's files from var/previous-release.tar.gz,"
  echo "  the database and files from $backup."
  echo "Everything entered on the site since that backup is lost. The database as it is now is kept as $keep_db."
  echo "The training database is emptied; the release step fills it again with demo data."
  if [[ $yes -ne 1 ]]; then
    local answer=""
    printf 'Go back to %s? [y/N] ' "$from"
    if ! read -r answer; then
      echo
      die "no answer; nothing was changed (use --yes to skip the question)"
    fi
    if [[ ! "$answer" =~ ^[Yy]([Ee][Ss])?$ ]]; then
      echo "Nothing was changed."
      return 0
    fi
  fi

  local tmp
  tmp=$(mktemp -d)
  # shellcheck disable=SC2064 # expand now: tmp is local
  trap "rm -rf '$tmp'" EXIT
  chmod 700 "$tmp"
  mkdir "$tmp/restore"
  echo "Decrypting $backup"
  age -d -i "$key" "$backup" | tar -C "$tmp/restore" -xf - || die "could not decrypt $backup with $key (is it the key the backups are made for?). Nothing was changed"
  [[ -f "$tmp/restore/extra_duty.dump" && -f "$tmp/restore/files.tar.gz" ]] || die "$backup is not a Signal 90 backup (no extra_duty.dump and files.tar.gz). Nothing was changed"
  # The update below saves its own previous release over var/previous-release.tar.gz, so it reads a copy.
  cp -p "$archive" "$dir/var/revert-release.tar.gz"
  cp -p "$archive.sha256" "$dir/var/revert-release.tar.gz.sha256"

  cd "$dir"
  local psql=(docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -q -U extra_duty_owner)
  echo "Stopping the site (docker compose stop web worker)."
  docker compose up -d postgres || die "could not start the database container. Nothing was changed"
  if ! docker compose stop web worker; then
    # One of them may have stopped before the other failed.
    docker compose start web worker || true
    die "could not stop web and worker, so the revert stopped; the database and files were not changed. Tried to start both again: check them with docker compose ps"
  fi

  # Until the swap, a failure leaves the live database as it was.
  local failed=""
  echo "Restoring the database from the backup into a new database."
  {
    echo "DROP DATABASE IF EXISTS extra_duty_revert;"
    echo "CREATE DATABASE extra_duty_revert OWNER extra_duty_owner;"
  } | "${psql[@]}" -d postgres || failed="could not create a database to restore into."
  [[ -n "$failed" ]] || grants extra_duty_revert | "${psql[@]}" -d extra_duty_revert || failed="could not set up the new database."
  if [[ -z "$failed" ]]; then
    docker compose exec -T postgres pg_restore -U extra_duty_owner -d extra_duty_revert --no-owner --exit-on-error --single-transaction \
      < "$tmp/restore/extra_duty.dump" || failed="could not restore the backup's database."
  fi
  if [[ -z "$failed" ]]; then
    {
      echo "BEGIN;"
      echo "ALTER DATABASE extra_duty RENAME TO $keep_db;"
      echo "ALTER DATABASE extra_duty_revert RENAME TO extra_duty;"
      echo "COMMIT;"
    } | "${psql[@]}" -d postgres || failed="could not put the restored database in the live one's place."
  fi
  if [[ -n "$failed" ]]; then
    echo "revert: $failed Starting the site again (docker compose start web worker)." >&2
    docker compose start web worker || true
    die "the site is still on $to, and nothing was changed."
  fi

  # Until the files are restored, the database is back but the stored files are still the current ones.
  local db_only="The database is back as it was before the update, but the stored files are not, and the revert did not finish."
  local files_step="restore the files from $backup (docs/self-hosting.md, section 7)"
  echo "Emptying the training database."
  {
    echo "DROP DATABASE IF EXISTS extra_duty_training WITH (FORCE);"
    echo "CREATE DATABASE extra_duty_training OWNER extra_duty_owner;"
  } | "${psql[@]}" -d postgres || die "$db_only Could not empty the training database: drop and create extra_duty_training by hand with the grants in docker/postgres/init.sh, $files_step, then run: $resume"
  grants extra_duty_training | "${psql[@]}" -d extra_duty_training || die "$db_only Could not set up the training database's grants: give them by hand (see docker/postgres/init.sh), $files_step, then run: $resume"
  echo "Restoring the files from the backup."
  docker compose run --rm --no-deps --user 0 --entrypoint tar -v "$tmp/restore:/backup" migrate -C /data -xzf /backup/files.tar.gz \
    || die "$db_only Could not restore the files: $files_step, then run: $resume"

  local finish="The database and files are back as they were before the update, but the revert did not finish."
  # The undone update's record is kept aside, so this revert's own update is not taken for one to undo.
  mv -f "$record" "$dir/var/reverted-update"
  echo "Putting back $from's files and restarting (scripts/update.sh)."
  bash "$dir/scripts/update.sh" "${update_args[@]}" || die "$finish Fix what stopped the update above, then run: $resume"
  rm -f "$dir/var/revert-release.tar.gz" "$dir/var/revert-release.tar.gz.sha256"
  echo "Reverted to $from. The database from before the revert is kept as $keep_db; once the site is checked, drop it:"
  echo "  docker compose exec postgres dropdb -U extra_duty_owner $keep_db"
  echo "Remove the secret key from this server again: shred -u $key"
}

main "$@"
exit $?
