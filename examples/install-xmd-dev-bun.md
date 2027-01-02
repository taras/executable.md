# Install xmd-dev-bun

Run this example from the root of a checkout you prepared with
`deno task setup` or, in a separate Bun checkout, with
`bun --no-install --no-env-file scripts/setup-bun.ts`. The checkout runs its own
installer, so you need Bun and no existing `xmd`.

```sh
bun --no-install --no-env-file packages/cli/src/bun.ts run examples/install-xmd-dev-bun.md
```

The installer writes a small launcher into `~/.local/xmd-dev/bin` and
records this checkout as its default. The launcher runs the checkout's source
with the `bun` on your `PATH`, the list your shell searches for commands. It sits
beside `xmd-dev`, the launcher that runs the same source with Deno, and leaves
that one unchanged.

```sh exec as="source"
test -f packages/cli/src/bun.ts
```

<If condition={source.exitCode !== 0}>
  <Fail message="Go to the root of your prepared checkout and run bun --no-install --no-env-file packages/cli/src/bun.ts run examples/install-xmd-dev-bun.md again." />
</If>

```sh exec as="destination"
test -n "${HOME:-}" && printf '%s/.local/xmd-dev/bin/xmd-dev-bun\n' "$HOME"
```

<If condition={!destination.stdout.startsWith("/")}>
  <Fail message="Set HOME to the absolute path of your home directory, then run bun --no-install --no-env-file packages/cli/src/bun.ts run examples/install-xmd-dev-bun.md again." />
</If>

<Let as="installedPath" value={destination.stdout.trimEnd()} />

Your project can have a `.env` file and a `bunfig.toml`, which is Bun's
configuration file. Bun reads both from the directory you start it in, so the
launcher turns the first off and names this checkout's copy of the second. It
also keeps Bun from installing packages.

The installer stages a complete executable before publishing it. If the name
already holds the same generated launcher, a repeat run leaves it in place.
If it holds a different command, including a symlink from a previous install,
move that command aside before running the installer again.

```bash exec as="install"
set -eu
checkout=$(pwd -P)
bin="$HOME/.local/xmd-dev/bin"
mkdir -p "$bin"
staging=$(mktemp -d "$bin/.install.XXXXXXXX")
trap 'rm -rf "$staging"' EXIT

{
  printf '%s\n' '#!/usr/bin/env bash' 'set -eu'
  printf 'checkout=%q\n' "$checkout"
  cat <<'LAUNCHER'
root=${XMD_DEV_ROOT:-$checkout}
root=$(cd "$root" && pwd -P)
entry=$root/packages/cli/src/bun.ts

if [ ! -f "$entry" ]; then
  printf 'xmd-dev-bun: no CLI entrypoint at %s\n' "$entry" >&2
  exit 1
fi

exec bun --no-install --no-env-file --config="$root/bunfig.toml" "$entry" "$@"
LAUNCHER
} > "$staging/xmd-dev-bun"
chmod 755 "$staging/xmd-dev-bun"

destination="$bin/xmd-dev-bun"
if ln "$staging/xmd-dev-bun" "$bin/"; then
  printf 'installed\n'
elif [ ! -L "$destination" ] && [ -f "$destination" ] &&
  [ -x "$destination" ] && cmp -s "$staging/xmd-dev-bun" "$destination"; then
  printf 'already installed\n'
else
  exit 1
fi
```

<If condition={install.exitCode !== 0}>
  <Let as="refusal">

    Could not install {installedPath}. Move a conflicting command aside before
    retrying.

  </Let>
  <Fail message={refusal.trim() + " " + install.stderr.trim()} />
</If>

```sh exec as="selected"
command -v xmd-dev-bun
```

<Output>

  <If condition={install.stdout.trim() === "installed"}>

    Installed the launcher at {installedPath}.

    <Else>

      The launcher at {installedPath} already points to this checkout.

    </Else>
  </If>

  <If condition={selected.stdout !== destination.stdout}>

    Run this in your current shell to select this launcher.

    ```sh
    export PATH="$HOME/.local/xmd-dev/bin:$PATH"
    ```

  </If>

  Confirm which launcher your shell selects and check its version.

  ```sh
  command -v xmd-dev-bun
  xmd-dev-bun --version
  ```

</Output>
