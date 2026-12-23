/**
 * A Bun process whose lock file starts out inheritable, with a child spawned by
 * the operating system rather than by Bun.
 *
 * Bun's own spawn closes other descriptors in the child, and Bun 1.5 opens files
 * close-on-exec, so neither shows whether the lock protects itself. This undoes
 * the second and goes around the first.
 */
import { closeSync, constants, openSync } from "node:fs";
import process from "node:process";
import { createBunDescriptorLock } from "../../../packages/runtime/bun-descriptor-lock.ts";

const ffi = process.getBuiltinModule("bun:ffi") as any;
const mac = process.platform === "darwin";
const { symbols } = ffi.dlopen(mac ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
  ioctl: { args: ["i32", "u64"], returns: "i32" },
  fcntl: { args: ["i32", "i32"], returns: "i32" },
  system: { args: ["ptr"], returns: "i32" },
});
const F_GETFD = 1;
const FIONCLEX = mac ? 0x20006602 : 0x5450;

const descriptor = openSync(process.argv[2]!, constants.O_RDWR | constants.O_CREAT, 0o666);
if (symbols.ioctl(descriptor, FIONCLEX) !== 0 || symbols.fcntl(descriptor, F_GETFD) !== 0) {
  throw new Error("the lock file could not be made inheritable");
}
if (!createBunDescriptorLock()!.tryLock(descriptor, true)) {
  closeSync(descriptor);
  throw new Error("the lock file was already held");
}
symbols.system(Buffer.from("sleep 60 >/dev/null 2>&1 & echo held $!\0"));
setInterval(() => {}, 60_000);
