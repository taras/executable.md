/**
 * Where the standalone Bun build puts the carried Claude adapter.
 *
 * `scripts/lib/compile-bun.ts` answers for this module with the adapter's entry point,
 * from the archives whose digests it has just verified. What is written here is what any
 * other program would load, and none does.
 */

export {};

throw new Error("only the standalone Bun executable carries the Claude adapter as a module");
