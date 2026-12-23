/**
 * A Bun process whose locked handle is inherited by a child, as
 * `advisory-lock-native-spawn.ts` is on POSIX.
 *
 * Bun opens files a child cannot inherit, and its own spawn passes only what it
 * names. This undoes the first and goes around the second with the C runtime's
 * spawn, which passes every inheritable handle.
 */
import { closeSync, constants, openSync } from "node:fs";
import process from "node:process";
import { createBunDescriptorLock } from "../../../packages/runtime/bun-descriptor-lock.ts";

const ffi = process.getBuiltinModule("bun:ffi") as any;
const { uv_get_osfhandle } = ffi.dlopen(process.execPath, {
  uv_get_osfhandle: { args: ["i32"], returns: "i64" },
}).symbols;
const { DuplicateHandle, GetProcessId, GetStdHandle, SetHandleInformation } = ffi.dlopen("kernel32.dll", {
  DuplicateHandle: {
    args: ["i64", "i64", "i64", "ptr", "u32", "i32", "u32"],
    returns: "i32",
  },
  GetStdHandle: { args: ["i32"], returns: "i64" },
  SetHandleInformation: { args: ["i64", "u32", "u32"], returns: "i32" },
  GetProcessId: { args: ["i64"], returns: "u32" },
}).symbols;
const { CompareObjectHandles } = ffi.dlopen("kernelbase.dll", {
  CompareObjectHandles: { args: ["i64", "i64"], returns: "i32" },
}).symbols;
const { _spawnvp } = ffi.dlopen("ucrtbase.dll", {
  _spawnvp: { args: ["i32", "ptr", "ptr"], returns: "i64" },
}).symbols;

const descriptor = openSync(process.argv[2]!, constants.O_RDWR | constants.O_CREAT, 0o666);
const handle = uv_get_osfhandle(descriptor);
const HANDLE_FLAG_INHERIT = 1;
if (SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) === 0) {
  throw new Error("the lock file could not be made inheritable");
}
if (!createBunDescriptorLock()!.tryLock(descriptor, true)) {
  closeSync(descriptor);
  throw new Error("the lock file was already held");
}
// The child keeps the lock file and not this process's output, which a reader
// would otherwise wait on for as long as the child lives.
const [STDERR, STDIN] = [-12, -10];
for (let standard = STDERR; standard <= STDIN; standard += 1) {
  SetHandleInformation(GetStdHandle(standard), HANDLE_FLAG_INHERIT, 0);
}
// The C runtime joins these with spaces and quotes nothing.
const words = [process.execPath, "-e", "setTimeout(()=>{},60000)"].map((word) => Buffer.from(`${word}\0`));
const argv = new BigUint64Array([...words.map((word) => BigInt(ffi.ptr(word))), 0n]);
const P_NOWAIT = 1;
const child = _spawnvp(P_NOWAIT, words[0], argv);
if (child === -1n) {
  throw new Error("the child could not be started");
}
// A child that inherited nothing would leave the lock's release unproven. An
// inherited handle has the same value in the child, so what the child has under
// that value is copied back and has to be this very open file.
const THIS_PROCESS = -1n;
const DUPLICATE_SAME_ACCESS = 2;
const inherited = new BigInt64Array(1);
if (
  DuplicateHandle(child, handle, THIS_PROCESS, inherited, 0, 0, DUPLICATE_SAME_ACCESS) === 0 ||
  CompareObjectHandles(handle, inherited[0]) === 0
) {
  process.kill(GetProcessId(child), "SIGKILL");
  throw new Error("the child did not inherit the lock file");
}
console.log(`held ${GetProcessId(child)}`);
setInterval(() => {}, 60_000);
