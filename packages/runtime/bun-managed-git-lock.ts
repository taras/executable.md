/**
 * Open managed Git sidecars with Bun's kernel advisory lock implementation.
 *
 * The descriptor is opened only when a managed operation first acquires its
 * slot. The owner closes it after releasing the lock, before its scope settles.
 */

import { closeSync, constants, openSync } from "node:fs";
import { createBunDescriptorLock } from "./bun-descriptor-lock.ts";

interface ManagedGitLockFile {
  tryLockSync(exclusive: boolean): boolean;
  unlockSync(): void;
  close(): void;
}

let descriptorLock: ReturnType<typeof createBunDescriptorLock>;

/** Open, lock and close one managed Git sidecar with Bun's native lock. */
export function bunManagedGitLockOpener(path: string): ManagedGitLockFile {
  const lock = (descriptorLock ??= createBunDescriptorLock());
  if (lock === undefined) {
    throw new Error("this host has no descriptor lock");
  }
  // The opener must return a descriptor before the lease's immediate try-lock.
  // oxlint-disable-next-line local/no-sync-filesystem
  const descriptor = openSync(path, constants.O_RDWR | constants.O_CREAT, 0o666);
  let closed = false;
  return {
    tryLockSync: (exclusive) => lock.tryLock(descriptor, exclusive),
    unlockSync: () => lock.unlock(descriptor),
    close: () => {
      if (!closed) {
        closed = true;
        // Scope teardown closes synchronously before the owning execution ends.
        // oxlint-disable-next-line local/no-sync-filesystem
        closeSync(descriptor);
      }
    },
  };
}
