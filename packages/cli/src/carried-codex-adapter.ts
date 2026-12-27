/**
 * Where the standalone Bun build puts the carried Codex adapter.
 *
 * `scripts/lib/compile-bun.ts` answers for this module with the adapter's own source,
 * from the archive whose digest it has just verified. What is written here is what
 * any other program would load, and none does.
 */

export {};

throw new Error("only the standalone Bun executable carries the Codex adapter as a module");
