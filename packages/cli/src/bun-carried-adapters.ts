import type { CarriedModules } from "./bun-host.ts";

/**
 * The carried adapters as modules of this program.
 *
 * `scripts/lib/compile-bun.ts` compiles its own source in place of this file, naming the
 * adapters it has just read from their verified archives. Anything that loads this file
 * holds none, and `node` runs them.
 */
export const CARRIED_ADAPTERS: CarriedModules | undefined = undefined;
