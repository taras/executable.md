/**
 * Another process taking one advisory lock, under Deno or Bun.
 *
 * It reports `held` or `refused` and then keeps the lock until it is killed. It
 * imports no package, so Deno can run it with no configuration beside a
 * dependency tree another runtime installed.
 */
import { spawn } from "node:child_process";
import { closeSync, constants, openSync } from "node:fs";
import process from "node:process";
import { createBunDescriptorLock } from "../../../packages/runtime/bun-descriptor-lock.ts";

const [path, mode, descendant] = process.argv.slice(2);
const exclusive = mode === "exclusive";

function take(): boolean {
  const deno = Reflect.get(globalThis, "Deno");
  if (deno) {
    const file = deno.openSync(path, { read: true, write: true, create: true });
    Reflect.set(globalThis, "held", file);
    return file.tryLockSync(exclusive);
  }
  const lock = createBunDescriptorLock();
  if (!lock) {
    throw new Error("this host has no descriptor lock");
  }
  const descriptor = openSync(path!, constants.O_RDWR | constants.O_CREAT, 0o666);
  const locked = lock.tryLock(descriptor, exclusive);
  if (!locked) {
    closeSync(descriptor);
  }
  return locked;
}

if (!take()) {
  console.log("refused");
  process.exit(0);
}
if (descendant) {
  // Detached on Windows, where a runtime otherwise takes its children with it.
  const child =
    process.platform === "win32"
      ? spawn("ping", ["-n", "60", "127.0.0.1"], { stdio: "ignore", detached: true })
      : spawn("sleep", ["60"], { stdio: "ignore" });
  console.log(`held ${child.pid}`);
} else {
  console.log("held");
}
setInterval(() => {}, 60_000);
