/**
 * Effection orchestration for full Bun setup after cold workspace installation.
 *
 * Entered dynamically from `scripts/setup-bun.ts` only after invalidation,
 * fresh-tree checks, transfer admission, workspace lock validation, single
 * workspace install, and initial layout verification have all succeeded.
 */

import { exists } from "@effectionx/fs";
import { scoped } from "effection";
import type { Operation } from "effection";
import { Buffer } from "node:buffer";
import { delimiter, dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { buildBunWeb } from "./build-bun.ts";
import type { BunBundler } from "../build-web-client-bun.ts";
import type { BunHostIdentity } from "./bun-host.ts";
import { bunProcessHost } from "./bun-producer-process.ts";
import { rolesForTarget } from "./bun-transfer.ts";
import type { AdmittedTransfer, GitTransferProbe } from "./bun-transfer.ts";
import { buildBunPreparedRecord, verifyBunWebCurrent } from "./prepared-bun.ts";
import {
  BUN_PREPARED_MARKER,
  MARKDOWN_BOUNDARY_OUTPUT,
  TTY_GENERATED_OUTPUT,
  WEB_CLIENT_OUTPUT,
} from "./prepared.ts";
import { ensureDirectory } from "./prepare-claude.ts";
import { prepareGhosttyVt } from "./prepare-ghostty-vt.ts";
import { readMarkdownRecipe, verifyMarkdownModule } from "./prepare-markdown-boundary.ts";
import { publishTty, readTtyRecipe, verifyTtyRuntime } from "./prepare-tty.ts";
import { replaceThroughStaging } from "./staged-write.ts";
import { useTempDirectory } from "./temp-directory.ts";
import {
  bunClaudeTools,
  DERIVED_LOCK_SHA256,
  prepareClaudeWithBun,
} from "../prepare-claude-bun.ts";
import { prepareMarkdownWithBun } from "../prepare-markdown-bun.ts";
import { bunHost, prepareTtyWithBun } from "../prepare-tty-bun.ts";

const MARKDOWN_ENV_KEPT = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
]);

function* rustupProxyDir(
  pathValue: string | undefined,
  platform: string,
): Operation<string | undefined> {
  if (!pathValue) {
    return undefined;
  }
  const binary = platform === "win32" ? "rustup.exe" : "rustup";
  for (const dir of pathValue.split(delimiter)) {
    if (dir !== "" && (yield* exists(join(dir, binary)))) {
      return dir;
    }
  }
  return undefined;
}

function* privateMarkdownEnvironment(
  scratch: string,
  inherited: Readonly<Record<string, string | undefined>>,
  platform: string,
): Operation<Record<string, string>> {
  const dirs = {
    home: join(scratch, "home"),
    rustup: join(scratch, "rustup"),
    cargo: join(scratch, "cargo"),
    tmp: join(scratch, "tmp"),
    xdgConfig: join(scratch, "config"),
    xdgCache: join(scratch, "cache"),
  };
  for (const dir of Object.values(dirs)) {
    yield* ensureDirectory(dir);
  }
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(inherited)) {
    if (value !== undefined && MARKDOWN_ENV_KEPT.has(key.toUpperCase())) {
      kept[key] = value;
    }
  }
  const rustupBin = yield* rustupProxyDir(kept.PATH, platform);
  const pathParts = [rustupBin, kept.PATH].filter((part): part is string => Boolean(part));
  return {
    ...kept,
    PATH: pathParts.join(delimiter),
    HOME: dirs.home,
    USERPROFILE: dirs.home,
    RUSTUP_HOME: dirs.rustup,
    CARGO_HOME: dirs.cargo,
    TMPDIR: dirs.tmp,
    TEMP: dirs.tmp,
    TMP: dirs.tmp,
    XDG_CONFIG_HOME: dirs.xdgConfig,
    XDG_CACHE_HOME: dirs.xdgCache,
  };
}

export interface FullBunSetupOptions {
  readonly root: URL;
  readonly host: BunHostIdentity;
  readonly transfer: AdmittedTransfer | undefined;
  readonly fixedSourceBeforeInstall: Readonly<Record<string, string>>;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly git?: Pick<GitTransferProbe, "head">;
  readonly bundler?: BunBundler;
  readonly prepareClaude?: () => Operation<void>;
  readonly prepareLocalMarkdown?: () => Operation<void>;
  readonly prepareLocalTty?: () => Operation<void>;
  readonly prepareGhostty?: () => Operation<void>;
}

function assertFixedSourceUnchanged(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
): void {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  for (const key of keys) {
    if (before[key] !== after[key]) {
      throw new Error(`fixed source ${key} changed during Bun setup`);
    }
  }
}

/**
 * Run the five Bun producers in order, recheck every fixed input and output
 * plus initial Web, settle all owned scratch, and publish
 * `node_modules/.xmd-bun-prepared.json` last through a single atomic rename.
 */
export function runFullBunSetup({
  root,
  host,
  transfer,
  fixedSourceBeforeInstall,
  environment = process.env,
  git,
  bundler,
  prepareClaude,
  prepareLocalMarkdown,
  prepareLocalTty,
  prepareGhostty,
}: FullBunSetupOptions): Operation<void> {
  return scoped(function* () {
    const rootPath = fileURLToPath(root);
    const roles = rolesForTarget(host.target);

    // 1. Rebuild Claude adapter snapshot locally on every host.
    console.log("▸ [1/5] preparing Claude adapter snapshot with Bun");
    if (prepareClaude !== undefined) {
      yield* prepareClaude();
    } else {
      yield* prepareClaudeWithBun({
        root,
        args: [],
        bun: host.bun,
        useTools: bunClaudeTools({
          executable: host.executable,
          platform: host.platform,
          environment,
          lockSha256: DERIVED_LOCK_SHA256,
        }),
      });
    }

    // 2. Rebuild Markdown module on the two producers, or verify and publish transferred bytes.
    console.log(`▸ [2/5] preparing Markdown boundary module (${roles.markdown})`);
    if (roles.markdown === "local") {
      if (prepareLocalMarkdown !== undefined) {
        yield* prepareLocalMarkdown();
      } else {
        yield* scoped(function* () {
          const scratch = yield* useTempDirectory("xmd-setup-markdown-");
          const mdEnv = yield* privateMarkdownEnvironment(scratch, environment, host.platform);
          const mdHost = {
            ...bunProcessHost(),
            executable: host.executable,
            environment: mdEnv,
          };
          yield* prepareMarkdownWithBun({
            root,
            args: [],
            bun: host.bun,
            host: mdHost,
          });
        });
      }
    } else {
      if (transfer === undefined) {
        throw new Error(`Markdown module transfer is required for ${host.target}`);
      }
      const recipe = yield* readMarkdownRecipe(root);
      verifyMarkdownModule(MARKDOWN_BOUNDARY_OUTPUT, transfer.markdownBytes, recipe);
      const mdOut = new URL(MARKDOWN_BOUNDARY_OUTPUT, root);
      yield* ensureDirectory(dirname(fileURLToPath(mdOut)));
      yield* replaceThroughStaging(mdOut, Buffer.from(transfer.markdownBytes).toString("utf8"));
      yield* prepareMarkdownWithBun({
        root,
        args: ["--verify"],
        bun: host.bun,
        host: {
          ...bunProcessHost(),
          platform: host.platform,
          arch: host.architecture,
          executable: host.executable,
          environment,
        },
      });
    }

    // 3. Rebuild tty runtime on four POSIX hosts, or verify and publish transferred files on Windows.
    console.log(`▸ [3/5] preparing terminal runtime (${roles.tty})`);
    if (roles.tty === "local") {
      if (prepareLocalTty !== undefined) {
        yield* prepareLocalTty();
      } else {
        yield* prepareTtyWithBun({
          root,
          args: [],
          bun: host.bun,
          host: {
            ...bunHost(),
            platform: host.platform,
            arch: host.architecture,
            executable: host.executable,
            environment,
          },
        });
      }
    } else {
      if (transfer?.ttyFiles === undefined) {
        throw new Error(`terminal runtime transfer is required for ${host.target}`);
      }
      const recipe = yield* readTtyRecipe(root);
      verifyTtyRuntime(transfer.ttyFiles, recipe.expected.runtime);
      const ttyFilesText = Object.fromEntries(
        Object.entries(transfer.ttyFiles).map(([name, bytes]) => [
          name,
          Buffer.from(bytes).toString("utf8"),
        ]),
      );
      const ttyOut = new URL(TTY_GENERATED_OUTPUT, root);
      yield* ensureDirectory(dirname(fileURLToPath(ttyOut)));
      yield* publishTty(ttyOut, ttyFilesText, recipe);
      yield* prepareTtyWithBun({
        root,
        args: ["--verify"],
        bun: host.bun,
        host: {
          ...bunHost(),
          platform: host.platform,
          arch: host.architecture,
          executable: host.executable,
          environment,
        },
      });
    }

    // 4. Fetch and verify the pinned Ghostty terminal module locally on every host.
    console.log(`▸ [4/5] preparing Ghostty terminal module (${roles.ghostty})`);
    if (prepareGhostty !== undefined) {
      yield* prepareGhostty();
    } else {
      yield* prepareGhosttyVt(root);
    }

    // 5. Build initial canonical Web client and its separate receipt.
    console.log("▸ [5/5] building initial browser client with Bun");
    yield* buildBunWeb({
      root,
      bun: host.bun,
      outputPath: fileURLToPath(new URL(WEB_CLIENT_OUTPUT, root)),
      canonical: true,
      ...(bundler === undefined ? {} : { bundler }),
    });

    // Final recheck of every fixed input, layout, output and complete initial Web.
    const record = buildBunPreparedRecord({
      root: rootPath,
      host,
      transfer: transfer?.provenance,
      git,
    });
    assertFixedSourceUnchanged(fixedSourceBeforeInstall, record.fixedSource);
    verifyBunWebCurrent(rootPath);

    // Publish fixed readiness last through one same-directory atomic rename.
    const markerUrl = new URL(BUN_PREPARED_MARKER, root);
    const serialized = `${JSON.stringify(record, null, 2)}\n`;
    yield* replaceThroughStaging(markerUrl, serialized);
    console.log(`recorded ${BUN_PREPARED_MARKER}`);
  });
}
