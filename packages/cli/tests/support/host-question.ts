import { sleep } from "effection";
import type { Operation } from "effection";
import { Elicitation } from "@executablemd/core";
import { Plugin } from "@executablemd/core/api";
import type { ReplPluginInstallation } from "../../api.ts";

type Schema = Parameters<typeof Elicitation.operations.elicit>[0]["schema"];

/**
 * A host component that asks a person through the Elicitation API itself.
 *
 * A document or a reply asks with fields, so it cannot state a schema. A host
 * still can, and a schema with a condition, or one a surface cannot draw, only
 * ever comes from there. `<HostQuestion>` is that caller: it is installed the
 * way a plugin's component is, and its request is the host's own.
 */
export function hostQuestion(message: string, schema: Schema): Plugin {
  return Plugin({
    name: "host-question",
    *install(): Operation<ReplPluginInstallation> {
      yield* sleep(0);
      return {
        repl: {
          components: [
            {
              name: "HostQuestion",
              origin: "test://host-question",
              props: { type: "object", properties: {}, additionalProperties: false },
              returns: { type: "object" },
              generated: {
                "self-closing": {
                  identity: "https://executable.md/test/host-question",
                  effect: "read",
                },
              },
              factory: () =>
                function* () {
                  return yield* Elicitation.operations.elicit({ message, schema });
                },
            },
          ],
        },
      };
    },
  });
}
