/**
 * A complete, tiny stand-in for everything `scripts/prepare-tty-bun.ts` reads,
 * downloads and runs, and the programs its lifecycle tests hold open.
 *
 * Git and tar are real. The compiler, `rustup` and Bun are shell scripts that
 * record how they were called and answer from files beside them.
 */
import { ensure, resource, until } from "effection";
import type { Operation } from "effection";
import { once } from "@effectionx/node/events";
import { exec } from "@effectionx/process";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { chmod, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { delimiter, dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { useTempDirectory } from "../../lib/temp-directory.ts";
import { packClaude } from "../../lib/prepare-claude.ts";
import { sha256 } from "../../lib/claude-snapshot-module.ts";
import { readTtyRecipe, TTY_OUTPUT, TTY_RECIPE } from "../../lib/prepare-tty.ts";
import { TtyRecipe } from "../../lib/tty-recipe.ts";
import { BUN_TTY_PINS, RUST, bunHost, ttyTarget } from "../../prepare-tty-bun.ts";
import type { BunHost, BunTtyPins } from "../../prepare-tty-bun.ts";

const REPO = new URL("../../../", import.meta.url);
const VENDOR = "packages/cli/vendor/tty";
const ZLIB = 'import { brotliCompressSync, constants } from "node:zlib";\n';
const HOSTED = 'import { brotliCompressSync, constants, Deno } from "./host.mjs";\n';
/** Every sequence `String.replace` would expand, which a payload may hold. */
export const PAYLOAD = "$$a$&b$1c$`d$'e";

/** A WASM module with an empty function per name, one memory, and one import when asked. */
export function encoderModule(functions: string[], options: { memory?: string; imports?: boolean } = {}): Uint8Array {
  const name = (text: string) => [text.length, ...new TextEncoder().encode(text)];
  const section = (id: number, items: number[][]) => {
    const body = [items.length, ...items.flat()];
    return [id, body.length, ...body];
  };
  const first = options.imports ? 1 : 0;
  return new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [[0x60, 0, 0]]),
    ...(options.imports ? section(2, [[...name("env"), ...name("host"), 0, 0]]) : []),
    ...section(3, functions.map(() => [0])),
    ...section(5, [[0, 1]]),
    ...section(7, [
      [...name(options.memory ?? "memory"), 2, 0],
      ...functions.map((text, index) => [...name(text), 0, index + first]),
    ]),
    ...section(10, functions.map(() => [2, 0, 0x0b])),
  ]);
}

/** What `tty-host-probe.mjs` must report for each of its attempts. */
export const HOST_REFUSALS = {
  "another quality": "unexpected encoder parameters",
  "another window": "unexpected encoder parameters",
  "another size hint": "unexpected encoder parameters",
  "another parameter": "unexpected encoder parameters",
  "another option": "unexpected encoder parameters",
  "another input type": "unexpected encoder parameters",
  "another file to read": "unexpected generator input: host.mjs",
  "another file to write": "unexpected generator output: other.ts",
};

/** What `perl` holds open for a lifecycle test. Every one ends by itself within half a minute. */
export const HOLDER = `
use POSIX ();
my ($dir, $mode, $code) = @ARGV;
my $end = time + 30;
sub mark { my ($name) = @_; open(my $f, ">", "$dir/$name.new"); print $f $$; close $f; rename("$dir/$name.new", "$dir/$name"); }
sub quiet { open(STDOUT, ">/dev/null"); open(STDERR, ">/dev/null"); close(STDIN); }
sub nap { select(undef, undef, undef, 0.02); }
sub work { mark("pid"); while (time < $end) { open(my $f, ">>", "$dir/writes"); print $f "."; close $f; nap(); } exit 0; }
sub leave { exit($code) if $code >= 0; while (time < $end) { nap(); } exit 0; }
sub await { while (!-e "$dir/$_[0]" && time < $end) { nap(); } }
if ($mode eq "leader") { work(); }
if ($mode eq "closed") { quiet(); work(); }
if ($mode eq "stubborn") { $SIG{TERM} = "IGNORE"; work(); }
my $child = fork();
if ($mode eq "pipe") { if (!$child) { $SIG{TERM} = "IGNORE"; work(); } }
if ($mode eq "orphan") { if (!$child) { quiet(); work(); } }
if ($mode eq "stubborn-orphan") { if (!$child) { $SIG{TERM} = "IGNORE"; quiet(); work(); } }
if ($mode eq "zombie") {
  if (!$child) {
    quiet();
    if (!fork()) { exit 0; }
    POSIX::setpgid(0, 0);
    mark("pid"); await("release"); exit 0;
  }
}
if ($mode eq "escaped") { if (!$child) { POSIX::setsid(); mark("pid"); await("release"); exit 0; } }
await("pid"); leave();
`;

export type Answer = Uint8Array | number | "hang";

export interface TtyFixture {
  /** Everything belongs to this directory, which holds a space. */
  readonly directory: string;
  readonly root: URL;
  readonly output: string;
  host: BunHost;
  /** Where the running preparation makes its scratch. */
  readonly temporary: string;
  /** Files the stand-in programs answer from, and record their calls in. */
  readonly programs: string;
  readonly answers: Map<string, Answer>;
  readonly requests: string[];
  recipe: TtyRecipe;
  pins: BunTtyPins;
  /** Write the recipe as it now stands, and pin it. */
  repin(): Operation<void>;
  /** Repack one archive with these files changed, and pin the recipe to it. */
  repack(name: ArchiveName, files: Record<string, string>): Operation<void>;
  calls(): Operation<string[]>;
  /** Have one tool run `HOLDER` in this mode instead, leaving its receipts in `held`. */
  hold(stage: HeldStage, mode: string, code?: number): Operation<void>;
  readonly held: string;
}

export type HeldStage = "tar" | "cargo" | "clang" | "bun";

type ArchiveName = "source" | "clay" | "npm";

const VERSION = "clang version 1 (fixture)";

const ARCHIVES: Record<ArchiveName, Record<string, string>> = {
  source: {
    "patches/clay-debug-mode-enabled.patch":
      "diff --git a/clay.h b/clay.h\n--- a/clay.h\n+++ b/clay.h\n@@ -1 +1 @@\n-header\n+patched header\n",
    "src/clayterm.c": "void reduce(void) {}\n",
    "tasks/bundle-wasm.ts": `${ZLIB}generate(\`import { brotliDecompressSync } from "node:zlib"\`);\n`,
  },
  clay: { "clay.h": "header\n" },
  npm: {
    "esm/mod.js": 'export * from "./wasm.js";\r\n',
    "esm/mod.d.ts": 'export * from "./wasm.d.ts";\n',
    "esm/wasm.js": 'const compressed = d("old", 3);\n',
    "esm/wasm.d.ts": "export {};\n",
    "esm/package.json": "{}\n",
  },
};

const PATCH =
  "--- a/src/clayterm.c\n+++ b/src/clayterm.c\n@@ -1 +1 @@\n-void reduce(void) {}\n+void reduce(int key) {}\n";
const NOTICE = "notice\n";

function pin(bytes: Uint8Array): { sha256: string; bytes: number } {
  return { sha256: sha256(bytes), bytes: bytes.length };
}

function* script(path: string, text: string): Operation<void> {
  yield* ensureDir(dirname(path));
  yield* writeTextFile(path, `#!/bin/sh\n${text}`);
  yield* until(chmod(path, 0o755));
}

function lockFor(crates: Record<string, string>): string {
  const packages = Object.entries(crates).map(([file, text]) => {
    const [, name, version] = /^(.+)-(\d.+)\.crate$/.exec(file) ?? [];
    return `[[package]]\nname = "${name}"\nversion = "${version}"\nsource = "registry"\nchecksum = "${sha256(text)}"\n`;
  });
  return `version = 4\n\n${packages.join("\n")}`;
}

const CRATES = { "brotli-6.0.0.crate": "brotli crate", "alloc-stdlib-0.2.2.crate": "allocator" };

export function useTtyFixture(): Operation<TtyFixture> {
  return resource(function* (provide) {
    const directory = join(yield* until(realpath(yield* useTempDirectory("tty-fixture-"))), "with space");
    const programs = join(directory, "programs");
    const temporary = join(directory, "tmp");
    const root = pathToFileURL(`${join(directory, "checkout")}/`);
    const vendor = join(fileURLToPath(root), VENDOR);
    for (const path of [join(programs, "crates"), temporary, join(vendor, "encoder", "src")]) {
      yield* ensureDir(path);
    }

    const answers = new Map<string, Answer>();
    const requests: string[] = [];
    const server = createServer();
    const respond = (request: IncomingMessage, response: ServerResponse): void => {
      const name = request.url?.slice(1) ?? "";
      requests.push(name);
      const answer = answers.get(name) ?? 404;
      if (answer === "hang") {
        // Headers and one byte, so the body is what is being waited for.
        response.writeHead(200).write("x");
      } else if (typeof answer === "number") {
        response.writeHead(answer).end();
      } else {
        response.end(answer);
      }
    };
    yield* ensure(function* () {
      server.closeAllConnections();
      yield* until(new Promise<void>((resolve) => server.close(() => resolve())));
      server.off("request", respond);
    });
    server.on("request", respond);
    server.listen(0, "127.0.0.1");
    yield* once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") { throw new Error("No fixture address"); }
    const url = (name: string) => `http://127.0.0.1:${address.port}/${name}`;

    // The stand-ins. `$here` is baked in: nothing the caller sets reaches a tool.
    const here = `here='${programs}'\n`;
    const holdable = (stage: HeldStage) =>
      `[ -f "$here/hold-${stage}" ] && exec perl "$here/holder.pl" "$here/held" $(cat "$here/hold-${stage}")`;
    yield* writeTextFile(join(programs, "holder.pl"), HOLDER);
    yield* ensureDir(join(programs, "held"));
    yield* script(join(programs, "bin", "tar"), `${here}${holdable("tar")}\nexec /usr/bin/tar "$@"\n`);
    const triple = `${ttyTarget(process).split("-")[0]}-${process.platform === "darwin" ? "apple-darwin" : "unknown-linux-gnu"}`;
    yield* script(
      join(programs, "bin", "rustup"),
      `${here}printf '%s\\n' "$*" >> "$here/calls"
env | sort > "$here/environment.$(echo "$*" | tr -c 'a-z\\n' '-')"
[ -f "$here/fail" ] && [ "$(cat "$here/fail")" = "$*" ] && exit 9
for last in "$@"; do :; done
case "$*" in
  "toolchain list") cat "$here/toolchains";;
  "toolchain install"*) echo "${RUST.toolchain}-${triple} (active, default)" >> "$here/toolchains";;
  "target list"*) cat "$here/targets";;
  "target add"*) echo "$last" >> "$here/targets";;
  *" rustc --version --verbose") cat "$here/rustc";;
  *" cargo --version --verbose") cat "$here/cargo";;
  *" cargo fetch "*)
    mkdir -p "$CARGO_HOME/registry/index/fixture" "$CARGO_HOME/registry/cache/fixture" "$CARGO_HOME/registry/src/unpacked"
    echo index > "$CARGO_HOME/registry/index/fixture/config.json"
    echo poison > "$CARGO_HOME/config.toml"
    cp "$here/crates/"* "$CARGO_HOME/registry/cache/fixture/";;
  *" cargo build "*)
    ${holdable("cargo")}
    find "$CARGO_HOME" -type f | sed "s|$CARGO_HOME/||" | sort > "$here/build-home"
    [ -f "$here/relock" ] && echo changed >> Cargo.lock
    [ -f "$here/build-fails" ] && exit 101
    mkdir -p "$last/${RUST.target}/release"
    cp "$here/encoder.wasm" "$last/${RUST.target}/release/xmd_tty_brotli_encoder.wasm";;
  *) exit 64;;
esac
exit 0
`,
    );
    const bun = join(programs, "a bun", "bun");
    yield* script(
      bun,
      `${here}echo "bun $*" >> "$here/calls"\n${holdable("bun")}\nls > "$here/generator-directory"\n[ -f "$here/regenerate" ] && echo >> ../source/tasks/bundle-wasm.ts\ncp "$here/wasm.ts" wasm.ts\n`,
    );
    yield* writeTextFile(join(programs, "toolchains"), "no installed toolchains\n");
    yield* writeTextFile(join(programs, "targets"), "");
    for (const [tool, commit] of [["rustc", RUST.rustc], ["cargo", RUST.cargo]] as const) {
      yield* writeTextFile(
        join(programs, tool),
        `${tool} ${RUST.toolchain}\r\nrelease: ${RUST.toolchain}\r\ncommit-hash: ${commit}\r\nhost: ${triple}\r\n`,
      );
    }
    for (const [name, text] of Object.entries(CRATES)) {
      yield* writeTextFile(join(programs, "crates", name), text);
    }
    yield* until(writeFile(join(programs, "encoder.wasm"), encoderModule(["input", "compress", "output"])));
    const generated = `const compressed=d("${PAYLOAD}",5);\n`;
    yield* writeTextFile(join(programs, "wasm.ts"), generated);
    const sdk = join(programs, "sdk");
    yield* script(
      join(sdk, "bin", "clang"),
      `${here}echo "clang $*" >> "$here/calls"
[ "$1" = --version ] && { [ -f "$here/clang-version" ] && cat "$here/clang-version" || printf '${VERSION}\\r\\nTarget: fixture\\r\\n'; exit 0; }
${holdable("clang")}
[ -f "$here/engine" ] && cat "$here/engine" > clayterm.wasm || printf engine > clayterm.wasm
`,
    );
    yield* exec("tar", { arguments: ["-czf", "sdk.tgz", "-C", programs, "sdk"], cwd: programs }).expect();

    const lock = lockFor(CRATES);
    yield* writeTextFile(join(vendor, "clay-text-cache.patch"), PATCH);
    yield* writeTextFile(join(vendor, "NOTICE.txt"), NOTICE);
    yield* writeTextFile(join(vendor, "encoder", "Cargo.lock"), lock);
    for (const path of ["encoder/Cargo.toml", "encoder/src/lib.rs", "host.mjs"]) {
      yield* until(writeFile(join(vendor, path), yield* until(readFile(new URL(`${VENDOR}/${path}`, REPO)))));
    }

    const recipe = yield* readTtyRecipe(REPO);
    const sdkBytes = new Uint8Array(yield* until(readFile(join(programs, "sdk.tgz"))));
    answers.set("compiler", sdkBytes);
    recipe.compiler.archives[ttyTarget(process)] = { ...pin(sdkBytes), url: url("compiler"), root: "sdk" };
    recipe.compiler.version = VERSION;
    recipe.compiler.arguments = ["-o", "clayterm.wasm", "src/module.c"];
    const published = (text: string) => `const compressed = d("${text}", 5);\n`;
    const runtime = {
      "NOTICE.txt": NOTICE,
      "mod.js": `// @ts-self-types="./mod.d.ts"\n${ARCHIVES.npm["esm/mod.js"]}`,
      "mod.d.ts": ARCHIVES.npm["esm/mod.d.ts"]!,
      "wasm.js": `// @ts-self-types="./wasm.d.ts"\n${published(PAYLOAD)}`,
      "wasm.d.ts": ARCHIVES.npm["esm/wasm.d.ts"]!,
    };
    Object.assign(recipe, {
      patchSha256: sha256(PATCH),
      noticeSha256: sha256(NOTICE),
      preimages: { "clay/clay.h": sha256("patched header\n"), "src/clayterm.c": sha256("void reduce(void) {}\n") },
      postimages: { "clay/clay.h": sha256("patched header\n"), "src/clayterm.c": sha256("void reduce(int key) {}\n") },
      expected: {
        wasm: pin(new TextEncoder().encode("engine")),
        wasmSource: pin(new TextEncoder().encode(generated)),
        runtime: Object.fromEntries(Object.entries(runtime).map(([name, text]) => [name, sha256(text)])),
      },
    });
    recipe.upstreamPatch.sha256 = sha256(ARCHIVES.source["patches/clay-debug-mode-enabled.patch"]!);
    recipe.generator.sha256 = sha256(ARCHIVES.source["tasks/bundle-wasm.ts"]!);
    recipe.clay.headerSha256 = sha256("header\n");

    const fixture: TtyFixture = {
      directory,
      root,
      output: join(fileURLToPath(root), TTY_OUTPUT),
      temporary,
      programs,
      answers,
      requests,
      recipe,
      host: {
        ...bunHost(),
        executable: bun,
        environment: { PATH: [join(programs, "bin"), process.env.PATH].join(delimiter), TMPDIR: temporary },
      },
      pins: {
        ...BUN_TTY_PINS,
        lock: sha256(lock),
        derivedGenerator: sha256(ARCHIVES.source["tasks/bundle-wasm.ts"]!.replace(ZLIB, HOSTED)),
      },
      *repin() {
        const text = JSON.stringify(TtyRecipe.parse(fixture.recipe));
        yield* writeTextFile(new URL(TTY_RECIPE, root), text);
        fixture.pins = { ...fixture.pins, recipe: sha256(text) };
      },
      *repack(name, files) {
        const contents = { ...ARCHIVES[name], ...files };
        const bytes = yield* packClaude(
          Object.entries(contents).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text) })),
        );
        answers.set(name, bytes);
        Object.assign(fixture.recipe[name], pin(bytes), { url: url(name) });
        if (name === "npm") {
          fixture.recipe.npm.integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
        }
        yield* fixture.repin();
      },
      *calls() {
        const path = join(programs, "calls");
        return (yield* exists(path)) ? (yield* readTextFile(path)).split("\n").filter(Boolean) : [];
      },
      held: join(programs, "held"),
      *hold(stage, mode, code = -1) {
        yield* writeTextFile(join(programs, `hold-${stage}`), `${mode} ${code}`);
      },
    };
    for (const name of ["source", "clay", "npm"] as const) { yield* fixture.repack(name, {}); }
    yield* provide(fixture);
  });
}

/** Put the fixture's own complete runtime where another checkout's would be. */
export function* supplyRuntime(fixture: TtyFixture): Operation<void> {
  yield* ensureDir(fixture.output);
  const files = {
    "NOTICE.txt": NOTICE,
    "mod.js": `// @ts-self-types="./mod.d.ts"\n${ARCHIVES.npm["esm/mod.js"]}`,
    "mod.d.ts": ARCHIVES.npm["esm/mod.d.ts"]!,
    "wasm.js": `// @ts-self-types="./wasm.d.ts"\nconst compressed = d("${PAYLOAD}", 5);\n`,
    "wasm.d.ts": ARCHIVES.npm["esm/wasm.d.ts"]!,
  };
  for (const [name, text] of Object.entries(files)) {
    yield* until(writeFile(join(fixture.output, name), Buffer.from(text)));
  }
}
