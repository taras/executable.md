/** The `<Dir>` spelling a retained run offers a generated fragment. */

import type { InvocationForm } from "@executablemd/core";

/** Core supplies the component and its identity. This states only the name and the form. */
export function gitDirectorySelection(): Readonly<Record<string, readonly InvocationForm[]>> {
  return { Dir: ["paired"] };
}
