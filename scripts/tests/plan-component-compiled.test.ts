/**
 * The packaged `<Plan>` Component and its neighbours, from the Deno binary.
 *
 * It runs against `dist/xmd`, so `deno task build` has to have happened. A
 * missing binary is reported as the setup it is rather than as a failed assertion.
 */

import { compiledPlanCases } from "./support/compiled-plan-cases.ts";
import { useDistXmd } from "./support/compiled-xmd.ts";

compiledPlanCases(useDistXmd);
