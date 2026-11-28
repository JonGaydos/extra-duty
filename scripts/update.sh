#!/usr/bin/env bash
# Updates a Signal 90 install in place: the new release replaces the app's files exactly, so a file the release no
# longer has is removed instead of being left behind, while the install's own files stay. Then it rebuilds and
# restarts with Docker Compose. It never touches Docker volumes and never runs `docker compose down`.
#
#   scripts/update.sh [--dry-run] [--yes] [--source <release tarball URL or file>]
#
# In a git clone it takes the branch's upstream (git fetch); otherwise give the release tarball with --source.
# Kept as they are: .env, app.env, docker-compose.override.yml, the files folder (files/, or FILES_PATH when it is
# inside the install), backups/, backup.sh, var/, .git and any *.local file.
#
# Everything runs inside main, which bash reads whole before it starts: the update may replace this file.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/update.sh [--dry-run] [--yes] [--source <release tarball URL or file>]
  --dry-run   Show what would change, change nothing.
  --yes       Do not ask before applying.
  --source    The release tarball (a https:// address or a file). Needed unless the install is a git clone.
EOF
}

die() {
  echo "update: $*" >&2
  exit 1
}

# A Signal 90 checkout: the Compose file, the Dockerfile and the app's package name.
looks_like_app() {
  [[ -f "$1/docker-compose.yml" && -f "$1/Dockerfile" && -f "$1/package.json" ]] && grep -q '"name": *"extra-duty"' "$1/package.json"
}

# The FILES_PATH folder from .env, relative to the install, when it is inside it; else nothing.
files_path_inside() {
  local dir=$1 value
  [[ -f "$dir/.env" ]] || return 0
  value=$(grep -E '^[[:space:]]*FILES_PATH=' "$dir/.env" | tail -n 1 | cut -d= -f2- | sed -e 's/[[:space:]]*$//' -e 's/^["'\'']//' -e 's/["'\'']$//') || true
  [[ -n "$value" ]] || return 0
  case "$value" in
    "$dir"/*) value=${value#"$dir"/} ;;
    /*) return 0 ;;
    ./*) value=${value#./} ;;
  esac
  value=${value%/}
  [[ -n "$value" && "$value" != ".." && "$value" != ../* ]] && echo "$value"
  return 0
}

# Whether a path (relative to the install) belongs to the install, not to the release.
KEEP_DIRS=()
is_kept() {
  local p=$1 d
  case "$p" in
    .env | app.env | docker-compose.override.yml | backup.sh) return 0 ;;
    .git | .git/* | files | files/* | backups | backups/* | var | var/*) return 0 ;;
    *.local | */*.local) return 0 ;;
  esac
  for d in "${KEEP_DIRS[@]}"; do
    [[ "$p" == "$d" || "$p" == "$d"/* ]] && return 0
  done
  return 1
}

# Every file and link under a folder, relative to it, sorted.
list_files() {
  (cd "$1" && find . \( -type f -o -type l \) -print | sed 's|^\./||' | LC_ALL=C sort)
}

# Puts the release in $tmp/release (from --source, or the git upstream).
fetch_release() {
  local dir=$1 source=$2 tmp=$3
  mkdir -p "$tmp/unpacked" "$tmp/release"
  if [[ -n "$source" ]]; then
    local tarball=$source
    if [[ "$source" =~ ^https?:// ]]; then
      tarball="$tmp/release.tar.gz"
      echo "Downloading $source"
      curl -fsSL -o "$tarball" "$source" || die "could not download $source"
    fi
    [[ -f "$tarball" ]] || die "no such file: $tarball"
    tar -xzf "$tarball" -C "$tmp/unpacked" || die "could not unpack $tarball"
    # A code host's tarball has one top folder; use what is inside it.
    local entries=("$tmp/unpacked"/* "$tmp/unpacked"/.[!.]*)
    local found=()
    local e
    for e in "${entries[@]}"; do [[ -e "$e" ]] && found+=("$e"); done
    if [[ ${#found[@]} -eq 1 && -d "${found[0]}" ]]; then
      RELEASE="${found[0]}"
    else
      RELEASE="$tmp/unpacked"
    fi
  else
    [[ -d "$dir/.git" ]] || die "this install is not a git clone: give the release tarball with --source <URL or file>"
    git -C "$dir" fetch --quiet || die "git fetch failed"
    UPSTREAM=$(git -C "$dir" rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null) || die "the current branch has no upstream; give --source instead"
    if [[ -n "$(git -C "$dir" rev-list "$UPSTREAM..HEAD")" ]]; then
      die "this clone has commits that are not on $UPSTREAM; move them elsewhere first"
    fi
    echo "Taking $UPSTREAM ($(git -C "$dir" rev-parse --short "$UPSTREAM"))"
    git -C "$dir" archive "$UPSTREAM" | tar -x -C "$tmp/release"
    RELEASE="$tmp/release"
  fi
  looks_like_app "$RELEASE" || die "${source:-$UPSTREAM} is not a Signal 90 release (no docker-compose.yml, Dockerfile and package.json); nothing was changed"
}

# Copies one file over its place in the install in one step (written beside it, then renamed).
place() {
  local from=$1 to=$2
  mkdir -p "$(dirname "$to")"
  if [[ -L "$from" ]]; then
    rm -f "$to"
    cp -P "$from" "$to"
  else
    cp -p "$from" "$to.update-new"
    mv -f "$to.update-new" "$to"
  fi
}

main() {
  local dry_run=0 yes=0 source=""
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --dry-run) dry_run=1 ;;
      --yes | -y) yes=1 ;;
      --source)
        [[ $# -ge 2 ]] || die "--source needs a URL or a file"
        source=$2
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
  if [[ -n "$source" && ! "$source" =~ ^https?:// ]]; then
    source=$(cd "$(dirname "$source")" && pwd)/$(basename "$source")
  fi

  local dir
  dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
  if ! looks_like_app "$dir" || [[ ! -f "$dir/app.env" && ! -f "$dir/.env" ]]; then
    die "$dir does not look like a Signal 90 install (it needs docker-compose.yml, Dockerfile, package.json and app.env); nothing was changed"
  fi
  local inside
  inside=$(files_path_inside "$dir")
  [[ -n "$inside" ]] && KEEP_DIRS+=("$inside")

  local tmp
  tmp=$(mktemp -d)
  # shellcheck disable=SC2064 # expand now: tmp is local
  trap "rm -rf '$tmp'" EXIT
  RELEASE=""
  UPSTREAM=""
  fetch_release "$dir" "$source" "$tmp"

  local -a added=() changed=() removed=()
  local p
  while IFS= read -r p; do
    is_kept "$p" && continue
    if [[ ! -e "$dir/$p" && ! -L "$dir/$p" ]]; then
      added+=("$p")
    elif ! cmp -s "$RELEASE/$p" "$dir/$p"; then
      changed+=("$p")
    fi
  done < <(list_files "$RELEASE")
  while IFS= read -r p; do
    is_kept "$p" && continue
    [[ -e "$RELEASE/$p" || -L "$RELEASE/$p" ]] || removed+=("$p")
  done < <(list_files "$dir")

  echo "Install: $dir"
  for p in "${removed[@]}"; do echo "- $p"; done
  for p in "${added[@]}"; do echo "+ $p"; done
  for p in "${changed[@]}"; do echo "~ $p"; done
  echo "${#added[@]} added, ${#changed[@]} changed, ${#removed[@]} removed. Kept as they are: .env, app.env, docker-compose.override.yml, the files folder, backups and *.local files."

  if [[ $dry_run -eq 1 ]]; then
    echo "Dry run: nothing was changed."
    return 0
  fi
  if [[ $yes -ne 1 ]]; then
    local answer=""
    printf 'Apply these changes and rebuild? [y/N] '
    if ! read -r answer; then
      echo
      die "no answer; nothing was changed (use --yes to skip the question)"
    fi
    if [[ ! "$answer" =~ ^[Yy]([Ee][Ss])?$ ]]; then
      echo "Nothing was changed."
      return 0
    fi
  fi

  for p in "${added[@]}" "${changed[@]}"; do place "$RELEASE/$p" "$dir/$p"; done
  local d
  for p in "${removed[@]}"; do
    rm -f "$dir/$p"
    # Folders the removal emptied go too, up the tree, never a kept one.
    d=$(dirname "$p")
    while [[ "$d" != "." ]] && ! is_kept "$d" && rmdir "$dir/$d" 2>/dev/null; do d=$(dirname "$d"); done
  done
  if [[ -n "$UPSTREAM" ]]; then
    # The files now match the upstream commit; move the branch there so the clone is clean.
    git -C "$dir" reset --quiet "$UPSTREAM"
  fi
  echo "Files updated. Rebuilding and restarting (docker compose up -d --build)."
  (cd "$dir" && docker compose up -d --build)
  echo "Done. Check: docker compose ps, and docker compose logs migrate."
}

main "$@"
exit $?
