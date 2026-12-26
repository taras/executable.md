#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
export GIT_OPTIONAL_LOCKS=0
export GIT_CONFIG_NOSYSTEM=1
export GIT_TERMINAL_PROMPT=0

usage() {
  echo "usage: bash scripts/bun-transfer.sh <REV> <sender-target> <producer-mode> <markdown|markdown+tty> <OUT>" >&2
  exit 1
}

if [ "$#" -ne 5 ]; then
  usage
fi

REV="$1"
SENDER_TARGET="$2"
PRODUCER_MODE="$3"
ROLES="$4"
OUT="$5"

case "$REV" in
  *[!0-9a-f]*|"")
    echo "transfer sender: REV must be a full 40-character lowercase commit SHA: $REV" >&2
    exit 1
    ;;
esac
if [ "${#REV}" -ne 40 ]; then
  echo "transfer sender: REV must be a full 40-character commit SHA: $REV" >&2
  exit 1
fi

case "$PRODUCER_MODE" in
  bun-1.5.0)
    case "$SENDER_TARGET" in
      aarch64-apple-darwin|x86_64-unknown-linux-gnu) ;;
      *)
        echo "transfer sender: unsupported sender target for bun-1.5.0: $SENDER_TARGET" >&2
        exit 1
        ;;
    esac
    ;;
  deno-2.9.5)
    if [ "$SENDER_TARGET" != "x86_64-unknown-linux-gnu" ]; then
      echo "transfer sender: deno-2.9.5 sender requires x86_64-unknown-linux-gnu, not $SENDER_TARGET" >&2
      exit 1
    fi
    ;;
  *)
    echo "transfer sender: unsupported producer mode: $PRODUCER_MODE" >&2
    exit 1
    ;;
esac

case "$ROLES" in
  markdown|markdown+tty) ;;
  *)
    echo "transfer sender: roles must be markdown or markdown+tty, not $ROLES" >&2
    exit 1
    ;;
esac

if [ -z "$OUT" ]; then
  echo "transfer sender: OUT must be a nonempty path" >&2
  exit 1
fi

if [ -e "$OUT" ] || [ -L "$OUT" ]; then
  echo "transfer sender: destination already exists: $OUT" >&2
  exit 1
fi

ROOT=$(pwd -P)
OUT_PARENT=$(dirname "$OUT")
if [ ! -d "$OUT_PARENT" ]; then
  echo "transfer sender: destination parent does not exist: $OUT_PARENT" >&2
  exit 1
fi
OUT_PARENT_REAL=$(cd "$OUT_PARENT" && pwd -P)
OUT_ABS="$OUT_PARENT_REAL/$(basename "$OUT")"
case "$OUT_ABS" in
  "$ROOT"|"$ROOT"/*)
    echo "transfer sender: destination must be outside the checkout: $OUT_ABS" >&2
    exit 1
    ;;
esac

RESOLVED_REV=$(git --no-replace-objects rev-parse "${REV}^{commit}")
HEAD_COMMIT=$(git --no-replace-objects rev-parse "HEAD^{commit}")
if [ "$RESOLVED_REV" != "$REV" ] || [ "$HEAD_COMMIT" != "$REV" ]; then
  echo "transfer sender: HEAD ($HEAD_COMMIT) and REV ($RESOLVED_REV) must both equal $REV" >&2
  exit 1
fi
TREE=$(git --no-replace-objects rev-parse "${REV}^{tree}")

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    echo "transfer sender: neither sha256sum nor shasum is available" >&2
    exit 1
  fi
}

SCRATCH=$(mktemp -d)
STAGED=$(mktemp -d "$OUT_PARENT_REAL/.xmd-transfer.XXXXXX")
cleanup() {
  rm -rf "$SCRATCH"
  if [ -d "$STAGED" ]; then
    rm -rf "$STAGED"
  fi
}
trap cleanup EXIT

# Compare every tracked file in the checkout against a fresh archive of REV.
git --no-replace-objects archive "$REV" | tar -xf - -C "$SCRATCH"
while IFS= read -r -d '' rel; do
  rel="${rel#./}"
  if [ -L "$SCRATCH/$rel" ]; then
    if [ ! -L "$ROOT/$rel" ]; then
      echo "transfer sender: tracked symlink $rel is not a symlink in checkout" >&2
      exit 1
    fi
    if [ "$(readlink "$SCRATCH/$rel")" != "$(readlink "$ROOT/$rel")" ]; then
      echo "transfer sender: tracked symlink $rel differs from $REV" >&2
      exit 1
    fi
  elif [ -f "$SCRATCH/$rel" ]; then
    if [ -L "$ROOT/$rel" ] || [ ! -f "$ROOT/$rel" ]; then
      echo "transfer sender: tracked file $rel is missing or not a regular file" >&2
      exit 1
    fi
    if ! cmp -s "$SCRATCH/$rel" "$ROOT/$rel"; then
      echo "transfer sender: tracked file $rel differs from $REV" >&2
      exit 1
    fi
  fi
done < <(cd "$SCRATCH" && find . \( -type f -o -type l \) -print0)

# Reject unexpected or linked files inside pinned Rust crate source directories.
if [ -L "$ROOT/packages/core/vendor/markdown-boundary/src" ] || [ ! -d "$ROOT/packages/core/vendor/markdown-boundary/src" ]; then
  echo "transfer sender: packages/core/vendor/markdown-boundary/src is missing or linked" >&2
  exit 1
fi
md_srcs=$(cd "$ROOT/packages/core/vendor/markdown-boundary/src" && ls -A | LC_ALL=C sort | tr '\n' ' ')
if [ "$md_srcs" != "indent.rs lib.rs " ]; then
  echo "transfer sender: unexpected files in packages/core/vendor/markdown-boundary/src: $md_srcs" >&2
  exit 1
fi
if [ -L "$ROOT/packages/cli/vendor/tty/encoder/src" ] || [ ! -d "$ROOT/packages/cli/vendor/tty/encoder/src" ]; then
  echo "transfer sender: packages/cli/vendor/tty/encoder/src is missing or linked" >&2
  exit 1
fi
tty_srcs=$(cd "$ROOT/packages/cli/vendor/tty/encoder/src" && ls -A | LC_ALL=C sort | tr '\n' ' ')
if [ "$tty_srcs" != "lib.rs " ]; then
  echo "transfer sender: unexpected files in packages/cli/vendor/tty/encoder/src: $tty_srcs" >&2
  exit 1
fi

# Verify sender readiness record exists and is not a link.
if [ "$PRODUCER_MODE" = "bun-1.5.0" ]; then
  MARKER="$ROOT/node_modules/.xmd-bun-prepared.json"
  if [ -L "$MARKER" ] || [ ! -f "$MARKER" ]; then
    echo "transfer sender: Bun readiness record is missing ($MARKER)" >&2
    exit 1
  fi
  if ! grep -Fq "\"target\": \"$SENDER_TARGET\"" "$MARKER" && \
     ! grep -Fq "\"target\":\"$SENDER_TARGET\"" "$MARKER"; then
    echo "transfer sender: Bun readiness record does not match sender target $SENDER_TARGET" >&2
    exit 1
  fi
  if ! grep -Fq "\"bunVersion\": \"1.5.0\"" "$MARKER" && \
     ! grep -Fq "\"bunVersion\":\"1.5.0\"" "$MARKER"; then
    echo "transfer sender: Bun readiness record does not match bunVersion 1.5.0" >&2
    exit 1
  fi
else
  MARKER="$ROOT/node_modules/.xmd-prepared"
  if [ -L "$MARKER" ] || [ ! -d "$MARKER" ]; then
    echo "transfer sender: Deno readiness directory is missing ($MARKER)" >&2
    exit 1
  fi
fi

# Verify and copy Markdown payload.
MD_SRC="$ROOT/packages/core/generated/markdown-boundary.ts"
if [ -L "$ROOT/packages/core/generated" ] || [ ! -d "$ROOT/packages/core/generated" ] || [ -L "$MD_SRC" ] || [ ! -f "$MD_SRC" ]; then
  echo "transfer sender: generated Markdown module is missing or linked ($MD_SRC)" >&2
  exit 1
fi
md_gen_entries=$(cd "$ROOT/packages/core/generated" && ls -A | LC_ALL=C sort | tr '\n' ' ')
if [ "$md_gen_entries" != "markdown-boundary.ts " ]; then
  echo "transfer sender: unexpected entries in packages/core/generated: $md_gen_entries" >&2
  exit 1
fi
cp "$MD_SRC" "$STAGED/markdown-boundary.ts"
MD_HASH=$(sha256_of "$STAGED/markdown-boundary.ts")
if ! grep -Fq "\"moduleSha256\": \"$MD_HASH\"" "$ROOT/packages/core/vendor/markdown-boundary/recipe.json" && \
   ! grep -Fq "\"moduleSha256\":\"$MD_HASH\"" "$ROOT/packages/core/vendor/markdown-boundary/recipe.json"; then
  echo "transfer sender: markdown-boundary.ts hash $MD_HASH does not match recipe.json" >&2
  exit 1
fi
if [ "$PRODUCER_MODE" = "bun-1.5.0" ] && ! grep -Fq "\"$MD_HASH\"" "$ROOT/node_modules/.xmd-bun-prepared.json"; then
  echo "transfer sender: markdown-boundary.ts hash $MD_HASH is not recorded in Bun readiness" >&2
  exit 1
fi

ENTRIES_FILE="$SCRATCH/entries"
printf '%s  markdown-boundary.ts\n' "$MD_HASH" > "$ENTRIES_FILE"

if [ "$ROLES" = "markdown+tty" ]; then
  TTY_SRC="$ROOT/packages/cli/generated/tty"
  if [ -L "$ROOT/packages/cli/generated" ] || [ ! -d "$ROOT/packages/cli/generated" ] || [ -L "$TTY_SRC" ] || [ ! -d "$TTY_SRC" ]; then
    echo "transfer sender: generated tty directory is missing or linked ($TTY_SRC)" >&2
    exit 1
  fi
  cli_gen_entries=$(cd "$ROOT/packages/cli/generated" && ls -A | LC_ALL=C sort | tr '\n' ' ')
  if [ "$cli_gen_entries" != "ghostty-vt.ts tty " ]; then
    echo "transfer sender: unexpected entries in packages/cli/generated: $cli_gen_entries" >&2
    exit 1
  fi
  GHOSTTY_SRC="$ROOT/packages/cli/generated/ghostty-vt.ts"
  if [ -L "$GHOSTTY_SRC" ] || [ ! -f "$GHOSTTY_SRC" ]; then
    echo "transfer sender: generated Ghostty module is missing or linked ($GHOSTTY_SRC)" >&2
    exit 1
  fi
  GHOSTTY_HASH=$(sha256_of "$GHOSTTY_SRC")
  if ! grep -Fq "\"moduleSha256\": \"$GHOSTTY_HASH\"" "$ROOT/packages/cli/vendor/ghostty-vt/recipe.json" && \
     ! grep -Fq "\"moduleSha256\":\"$GHOSTTY_HASH\"" "$ROOT/packages/cli/vendor/ghostty-vt/recipe.json"; then
    echo "transfer sender: ghostty-vt.ts hash $GHOSTTY_HASH does not match recipe.json" >&2
    exit 1
  fi
  if [ "$PRODUCER_MODE" = "bun-1.5.0" ] && ! grep -Fq "\"$GHOSTTY_HASH\"" "$ROOT/node_modules/.xmd-bun-prepared.json"; then
    echo "transfer sender: ghostty-vt.ts hash $GHOSTTY_HASH is not recorded in Bun readiness" >&2
    exit 1
  fi
  mkdir "$STAGED/tty"
  TTY_COUNT=0
  while IFS= read -r -d '' entry; do
    name=$(basename "$entry")
    if [ -L "$entry" ] || [ ! -f "$entry" ]; then
      echo "transfer sender: tty entry $name is not a regular file" >&2
      exit 1
    fi
    cp "$entry" "$STAGED/tty/$name"
    hash=$(sha256_of "$STAGED/tty/$name")
    if ! grep -Fq "\"$name\": \"$hash\"" "$ROOT/packages/cli/vendor/tty/recipe.json" && \
       ! grep -Fq "\"$name\":\"$hash\"" "$ROOT/packages/cli/vendor/tty/recipe.json"; then
      echo "transfer sender: tty/$name hash $hash does not match recipe.json" >&2
      exit 1
    fi
    if [ "$PRODUCER_MODE" = "bun-1.5.0" ] && ! grep -Fq "\"$hash\"" "$ROOT/node_modules/.xmd-bun-prepared.json"; then
      echo "transfer sender: tty/$name hash $hash is not recorded in Bun readiness" >&2
      exit 1
    fi
    printf '%s  tty/%s\n' "$hash" "$name" >> "$ENTRIES_FILE"
    TTY_COUNT=$((TTY_COUNT + 1))
  done < <(find "$TTY_SRC" -mindepth 1 -maxdepth 1 -print0)
  if [ "$TTY_COUNT" -ne 21 ]; then
    echo "transfer sender: expected 21 tty runtime files, found $TTY_COUNT" >&2
    exit 1
  fi
fi

{
  printf 'xmd-bun-inputs-1\n'
  printf '%s\n' "$REV"
  printf '%s\n' "$TREE"
  printf '%s\n' "$SENDER_TARGET"
  printf '%s\n' "$PRODUCER_MODE"
  LC_ALL=C sort -k2,2 "$ENTRIES_FILE"
} > "$STAGED/receipt"

mv "$STAGED" "$OUT_ABS"
echo "wrote transfer packet to $OUT_ABS ($ROLES for $REV from $SENDER_TARGET $PRODUCER_MODE)"
