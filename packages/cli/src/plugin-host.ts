import { captureTabs } from "./repl/tabs.ts";
/**
 * Installing the Plugins one command runs with.
 *
 * The list it is handed, in the order it is handed them, and nothing else.
 * This is the generic installer: which Plugins a command runs with is the
 * caller's business — `assembleRunProfile()` is where XMD's own bundled prefix
 * is decided — and an empty list installs nothing at all. That order fixes how
 * middleware composes — the first Plugin installed is the outermost wrapper —
 * and decides nothing else:
 * two Plugins reserving one name, one component name or one structural construct
 * are refused rather than settled by position.
 *
 * Installation happens once per command, in the scope that encloses everything
 * the command does. A Plugin that installed middleware, acquired a resource or
 * started something has it for exactly as long as the command runs, and a
 * failure part-way through the list unwinds what the earlier Plugins installed
 * before anything reads a root document.
 */

import type { Operation } from "effection";
import { inspectSyntax } from "@executablemd/core";
import type { ReplPluginExtension } from "./repl-api.ts";

import { ActivePlugins } from "@executablemd/core/api";
import { createApi } from "@effectionx/context-api";
import type { Plugin, PluginCommandOptions, PluginInstallRequest } from "@executablemd/core/api";
import { incompleteStructural } from "@executablemd/core/host";
import type {
  ExecutionDeclaration,
  ExecutionInstallation,
  IdentityComponent,
  IncompleteStructural,
} from "@executablemd/core/host";

/**
 * What one command's Plugins contributed, retained for every consumer of it.
 *
 * One assembly per command. `xmd plan` asks the same value for the symbols it
 * shows a writer, for each draft check, for admission and for final validation,
 * so those four cannot describe four different vocabularies; a nested
 * `host="run"` child reinstalls the Plugin *values*, because a child runs in an
 * isolated scope and inherits no middleware.
 */
export interface CommandPlugins {
  /** The active Plugin values, in installation order. */
  readonly plugins: readonly Plugin[];
  /** What the installs contributed, as one execution installation each. */
  readonly installations: readonly ExecutionInstallation[];
  /**
   * Everything the installs declared, in the same order, under one discriminant.
   *
   * Both arms, because both are what a name means here: exact Markdown and
   * structural syntax cross on one `declarations` list to an execution, and
   * every surface that describes or validates this vocabulary reads the same
   * catalog. Retaining only the Markdown half would let `xmd syntax` and
   * `<Plan>`'s validation describe a language a run does not have — a Plugin's
   * construct would be unknown syntax to the check and ordinary syntax to the
   * run that follows it.
   */
  readonly declarations: readonly ExecutionDeclaration[];
  /**
   * The original argv these Plugins were installed from.
   *
   * Retained because a nested `host="run"` child installs the same values again
   * in its own scope, and an install request is the command and the argv the
   * invocation was written on — never a second reading of either.
   */
  readonly args: readonly string[];
  readonly repl?: readonly ReplPluginExtension[];
}

/** An assembly that contributes nothing, for a command that installs none. */
export const NO_PLUGINS: CommandPlugins = Object.freeze({
  plugins: Object.freeze([]),
  installations: Object.freeze([]),
  declarations: Object.freeze([]),
  args: Object.freeze([]),
  repl: Object.freeze([]),
});

/**
 * What a Plugin whose structural half is incomplete is refused with.
 *
 * A structural declaration and the handler that expands it are one
 * installation, and canonical execution refuses either half alone before it
 * reads a root document. The refusal has to happen *here* as well, because the
 * assembly this function retains is what `xmd syntax` describes and what
 * `<Plan>` validates against — and both of those read declarations without
 * handlers, by design, so neither could ever notice. A Plugin that got past
 * this point would have its construct advertised to a writer and accepted in a
 * Plan, and refused only when a run finally tried to expand it.
 */
function incomplete(name: string, half: IncompleteStructural): Error {
  if (half === "declarations-without-handler") {
    return new Error(
      `the Plugin ${name} declared structural syntax and supplied no expansion handler. The ` +
        "installation that names a construct is the one that expands it, so a command would " +
        "describe syntax in its symbols, accept it in a Plan, and refuse it at the run.",
    );
  }
  return new Error(
    `the Plugin ${name} supplied a structural expansion handler and declared no structural ` +
      "syntax. A handler expands the constructs its own installation declared, so one with no " +
      "declarations answers for nothing a document can write.",
  );
}

/** What two selections using one Plugin name are refused with. */
function duplicate(name: string): Error {
  return new Error(
    `two selected Plugins are named ${name}. A Plugin name identifies one Plugin to this ` +
      "command, so the selection is refused before any of them is installed.",
  );
}

/**
 * Refuse a selection that names one Plugin twice.
 *
 * Before any `install()` and before the root document is read. Module top-level
 * code has already run by then — loading is running — so what this guarantees
 * is that no Plugin installed anything and no document began.
 */
export function admitPlugins(plugins: readonly Plugin[]): readonly Plugin[] {
  const names = new Set<string>();
  for (const plugin of plugins) {
    if (names.has(plugin.name)) {
      throw duplicate(plugin.name);
    }
    names.add(plugin.name);
  }
  return Object.freeze([...plugins]);
}

const CommandGrammar = createApi<{
  command(command: string, args: PluginCommandOptions): Operation<PluginCommandOptions>;
}>("executablemd.cli.commandGrammar", {
  *command(_command, args) {
    return args;
  },
});

export function* commandOptions(
  plugins: readonly Plugin[],
  command: string,
): Operation<PluginCommandOptions> {
  for (const plugin of admitPlugins(plugins)) {
    if (plugin.command !== undefined) {
      yield* CommandGrammar.around({ command: plugin.command.bind(plugin) });
    }
  }
  return yield* CommandGrammar.operations.command(command, {});
}

/**
 * Install the complete list for one command, in order.
 *
 * `ActivePlugins` is installed with the whole frozen list *before* the first
 * `install()` runs, so every Plugin and every later consumer reads the same
 * list — including the first one, which would otherwise see a list it is not in.
 */
export function* installPlugins(
  selected: readonly Plugin[],
  request: PluginInstallRequest,
  options?: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
): Operation<CommandPlugins> {
  const plugins = admitPlugins(selected);
  yield* ActivePlugins.around({ plugins: () => plugins });

  const installations: ExecutionInstallation[] = [];
  const declared: ExecutionDeclaration[] = [];
  const repl: ReplPluginExtension[] = [];
  const tabIds = new Set<string>();
  for (const plugin of plugins) {
    if (plugin.install === undefined) {
      continue;
    }
    const configuration = options?.get(plugin.name);
    const installed = yield* plugin.install(
      configuration === undefined ? request : { ...request, options: configuration },
    );
    if (installed === undefined) {
      continue;
    }
    const extension = captureRepl(installed, plugin.name, tabIds);
    if (extension !== undefined) {
      repl.push(extension);
    }
    // Copied here, while the value is the one the Plugin returned: the arrays
    // belong to whoever built them, and what canonical execution captures must
    // be what this command read.
    const components = Object.freeze([...(installed.components ?? [])]);
    const structural = Object.freeze([...(installed.structural ?? [])]);
    const admissions = Object.freeze([...(installed.admissions ?? [])]);
    const expand = installed.expand;
    const declarations = [...components, ...structural];
    // Held to the pair rule the execution boundary owns, and held here, because
    // this is where the assembly every other surface reads is made. The first
    // Plugin to fail it stops the command with the Plugins before it already
    // unwound and no root document read.
    const half = incompleteStructural({
      declarations,
      ...(expand === undefined ? {} : { expand: (call) => expand.call(installed, call) }),
    });
    if (half !== undefined) {
      throw incomplete(plugin.name, half);
    }
    declared.push(...declarations);
    if (declarations.length === 0 && admissions.length === 0 && expand === undefined) {
      continue;
    }
    installations.push({
      ...(declarations.length === 0 ? {} : { declarations }),
      ...(admissions.length === 0 ? {} : { admissions }),
      // Bound to the installation it came from, so a handler reading its own
      // closure reads the one it was returned with.
      ...(expand === undefined ? {} : { expand: (call) => expand.call(installed, call) }),
    });
  }
  if (repl.length > 0) {
    yield* inspectSyntax({
      includes: [],
      components: repl.flatMap((one) => [
        ...(one.components ?? []),
        ...(one.sidekickComponents ?? []),
      ]),
      declarations: declared,
    });
  }
  return {
    repl: Object.freeze(repl),
    plugins,
    installations: Object.freeze(installations),
    declarations: Object.freeze(declared),
    args: request.args,
  };
}

function captureRepl(
  installed: object,
  plugin: string,
  tabIds: Set<string>,
): ReplPluginExtension | undefined {
  const extension: unknown = Reflect.get(installed, "repl");
  if (extension === undefined) {
    return undefined;
  }
  if (extension === null || typeof extension !== "object" || Array.isArray(extension)) {
    throw new Error(`the Plugin ${plugin} returned a malformed repl extension`);
  }
  const initialize: unknown = Reflect.get(extension, "initialize");
  const sidekick: unknown = Reflect.get(extension, "sidekick");
  if (initialize !== undefined && typeof initialize !== "function") {
    throw new Error(`the Plugin ${plugin} repl.initialize must be callable`);
  }
  if (sidekick !== undefined && typeof sidekick !== "function") {
    throw new Error(`the Plugin ${plugin} repl.sidekick must be callable`);
  }
  return Object.freeze({
    components: captureComponents(extension, plugin, "components"),
    sidekickComponents: captureComponents(extension, plugin, "sidekickComponents"),
    tabs: captureTabs(Reflect.get(extension, "tabs"), tabIds),
    ...(initialize === undefined
      ? {}
      : {
          initialize: (session: { readonly workspace: string }) =>
            initialize.call(extension, session),
        }),
    ...(sidekick === undefined ? {} : { sidekick: () => sidekick.call(extension) }),
  });
}

function captureComponents(
  extension: object,
  plugin: string,
  field: "components" | "sidekickComponents",
): readonly IdentityComponent[] {
  const input: unknown = Reflect.get(extension, field);
  if (input !== undefined && !Array.isArray(input)) {
    throw new Error(`the Plugin ${plugin} repl.${field} must be an array`);
  }
  const components: IdentityComponent[] = [];
  for (const component of input ?? []) {
    if (
      component === null ||
      typeof component !== "object" ||
      typeof component.factory !== "function"
    ) {
      throw new Error(`the Plugin ${plugin} repl.${field} must declare identity factories`);
    }
    components.push(component);
  }
  return Object.freeze(components);
}
