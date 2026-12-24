/**
 * Whether `bun.lock` records exactly the workspace its manifests declare.
 *
 * `bun install --frozen-lockfile` does not answer this. It accepts a manifest
 * that lost a dependency, or a member whose version moved, and keeps the stale
 * lock. The install follows the manifest, so a member loses its own link to a
 * dependency it dropped, and a copy the root links can hide that. So the
 * comparison runs before the package manager does, over every member and in both
 * directions.
 *
 * It runs before anything is installed, so this module imports nothing.
 */

/**
 * Bun writes its text lockfile as JSON with trailing commas, and nothing else
 * JSON refuses — no comments, no unquoted keys, no single-quoted strings. So
 * the file becomes parseable by dropping every comma whose next non-whitespace
 * character closes its container. A comma inside a string value is not one of
 * those, which is why this walks the text instead of matching it.
 */
function withoutTrailingCommas(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      out += char;
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }

    if (char === ",") {
      let next = index + 1;
      while (next < text.length && /\s/.test(text[next])) {
        next += 1;
      }
      if (text[next] === "}" || text[next] === "]") {
        continue;
      }
    }

    out += char;
  }

  return out;
}

/** The whole of a `bun.lock`, as Bun wrote it. */
export function parseBunLockText(text: string): unknown {
  return JSON.parse(withoutTrailingCommas(text));
}

/** The one membership declaration this reads, and the directory it expands. */
const MEMBERS_PARENT = "packages";

const WORKSPACES = JSON.stringify([`${MEMBERS_PARENT}/*`]);

const IDENTITY = ["name", "version"];
const DEPENDENCIES = ["dependencies", "devDependencies"];
const MAPS = ["bin", ...DEPENDENCIES];

/** Manifest fields that change what Bun installs and that nothing here compares. */
const UNSUPPORTED = [
  "peerDependencies",
  "optionalDependencies",
  "peerDependenciesMeta",
  "bundleDependencies",
  "bundledDependencies",
  "catalog",
  "catalogs",
  "overrides",
  "resolutions",
  "patchedDependencies",
  "directories",
];

const PACKAGE_MAPS = ["dependencies", "optionalDependencies", "peerDependencies", "bin"];
const PACKAGE_STRINGS = ["os", "cpu"];

type Fields = ReadonlyMap<string, unknown>;

/** An object's own fields. A `Map`, so no inherited name can be read as one. */
function fields(value: unknown, label: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} is ${shown(value)}, not an object`);
  }
  return new Map(Object.entries(value));
}

function shown(value: unknown): string {
  return value === undefined ? "absent" : JSON.stringify(value);
}

function strings(value: unknown, label: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const [key, entry] of fields(value, label)) {
    if (typeof entry !== "string") {
      throw new Error(`${label}.${key} is ${shown(entry)}, not a string`);
    }
    map.set(key, entry);
  }
  return map;
}

function onlyKnown(record: Fields, known: readonly string[], label: string): void {
  for (const key of record.keys()) {
    if (!known.includes(key)) {
      throw new Error(`${label}.${key} is not a field this setup supports`);
    }
  }
}

function manifestPath(directory: string): string {
  return directory === "" ? "package.json" : `${directory}/package.json`;
}

function lockPath(directory: string): string {
  return `bun.lock workspaces[${JSON.stringify(directory)}]`;
}

function drift(manifest: string, locked: string): Error {
  return new Error(
    `${manifest}, ${locked}\n` +
      "Running setup again cannot repair this. Restore the manifest if the edit was not meant. " +
      "Otherwise update and review bun.lock with Bun 1.5.0 in a separate checkout; after a " +
      "version bump, restamp it as specs/release-process-spec.md §2 describes.",
  );
}

/** The directory whose children are members, from the root manifest's own declaration. */
export function membersParent(rootManifest: unknown): string {
  const declared = fields(rootManifest, "package.json").get("workspaces");
  if (JSON.stringify(declared) !== WORKSPACES) {
    throw new Error(
      `package.json workspaces is ${shown(declared)}; this setup supports ${WORKSPACES} only`,
    );
  }
  return MEMBERS_PARENT;
}

/** One workspace's fields on one side, with every compared field's type checked. */
function workspace(value: unknown, label: string): Fields {
  const record = fields(value, label);
  for (const field of IDENTITY) {
    const entry = record.get(field);
    if (record.has(field) && (typeof entry !== "string" || entry === "")) {
      throw new Error(`${label}.${field} is ${shown(entry)}, not a nonempty string`);
    }
  }
  for (const field of MAPS) {
    if (record.has(field)) {
      strings(record.get(field), `${label}.${field}`);
    }
  }
  return record;
}

function fieldDrift(directory: string, field: string, declared: unknown, locked: unknown): Error {
  return drift(
    `${manifestPath(directory)} ${field} is ${shown(declared)}`,
    `${lockPath(directory)}.${field} is ${shown(locked)}`,
  );
}

function compare(directory: string, manifest: Fields, locked: Fields): void {
  for (const field of IDENTITY) {
    if (manifest.get(field) !== locked.get(field)) {
      throw fieldDrift(directory, field, manifest.get(field), locked.get(field));
    }
  }
  for (const field of MAPS) {
    if (manifest.has(field) !== locked.has(field)) {
      throw fieldDrift(directory, field, manifest.get(field), locked.get(field));
    }
    if (!manifest.has(field)) {
      continue;
    }
    const declared = strings(manifest.get(field), field);
    const recorded = strings(locked.get(field), field);
    for (const key of [...new Set([...declared.keys(), ...recorded.keys()])].sort()) {
      if (declared.get(key) !== recorded.get(key)) {
        throw fieldDrift(directory, `${field}.${key}`, declared.get(key), recorded.get(key));
      }
    }
  }
}

/** A registry record: the name and version, no registry override, metadata and a digest. */
function checkRegistryPackage(key: string, tuple: readonly unknown[], members: Fields): void {
  const label = `bun.lock packages[${JSON.stringify(key)}]`;
  const [identity, registry, metadata, integrity] = tuple;
  const at = typeof identity === "string" ? identity.lastIndexOf("@") : -1;
  if (
    tuple.length !== 4 ||
    typeof identity !== "string" ||
    at < 1 ||
    at === identity.length - 1 ||
    registry !== "" ||
    typeof integrity !== "string" ||
    !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)
  ) {
    throw new Error(`${label} is not a registry package record this setup supports`);
  }
  const name = identity.slice(0, at);
  if (key !== name && !key.endsWith(`/${name}`)) {
    throw new Error(`${label} records ${identity}, which is not the package its key names`);
  }
  if (members.has(name)) {
    throw new Error(`${label} records ${identity} from a registry, and ${name} is a member here`);
  }
  const record = fields(metadata, `${label}[2]`);
  onlyKnown(record, [...PACKAGE_MAPS, ...PACKAGE_STRINGS, "optionalPeers"], `${label}[2]`);
  for (const field of PACKAGE_MAPS) {
    if (record.has(field)) {
      strings(record.get(field), `${label}[2].${field}`);
    }
  }
  for (const field of PACKAGE_STRINGS) {
    if (record.has(field) && typeof record.get(field) !== "string") {
      throw new Error(`${label}[2].${field} is ${shown(record.get(field))}, not a string`);
    }
  }
  const optional = record.get("optionalPeers");
  if (
    record.has("optionalPeers") &&
    !(Array.isArray(optional) && optional.every((peer) => typeof peer === "string"))
  ) {
    throw new Error(`${label}[2].optionalPeers is ${shown(optional)}, not a list of strings`);
  }
}

/** Every reference to a member is `workspace:*`, and every `workspace:` one names a member. */
function checkLocalReferences(directory: string, manifest: Fields, members: Fields): void {
  for (const field of DEPENDENCIES) {
    if (!manifest.has(field)) {
      continue;
    }
    for (const [name, selector] of strings(manifest.get(field), field)) {
      const at = `${manifestPath(directory)} ${field}.${name} is ${shown(selector)}`;
      if (selector.startsWith("workspace:") && !members.has(name)) {
        throw new Error(`${at}, and no workspace member has that name`);
      }
      if (members.has(name) && selector !== "workspace:*") {
        throw new Error(`${at}; a workspace member is referenced as "workspace:*"`);
      }
    }
  }
}

/**
 * Throw on the first way `lock` is not the exact record of `manifests`, which
 * are keyed as the lock keys them: the root as `""`, a member by its directory.
 *
 * Which registry versions satisfy the ranges, and whether what arrives matches
 * its digest, stay Bun's to answer.
 */
export function checkBunWorkspaceLock(
  lock: unknown,
  manifests: ReadonlyMap<string, unknown>,
): void {
  const envelope = fields(lock, "bun.lock");
  onlyKnown(envelope, ["lockfileVersion", "configVersion", "workspaces", "packages"], "bun.lock");
  for (const version of ["lockfileVersion", "configVersion"]) {
    if (envelope.get(version) !== 1) {
      throw new Error(`bun.lock ${version} is ${shown(envelope.get(version))}, not 1`);
    }
  }
  const locked = fields(envelope.get("workspaces"), "bun.lock workspaces");
  const packages = fields(envelope.get("packages"), "bun.lock packages");

  const directories = [...new Set([...manifests.keys(), ...locked.keys()])].sort();
  const members = new Map<string, string>();
  const checked = new Map<string, Fields>();
  for (const directory of directories) {
    if (!manifests.has(directory)) {
      throw drift(`${manifestPath(directory)} is absent`, `${lockPath(directory)} is present`);
    }
    if (!locked.has(directory)) {
      throw drift(`${manifestPath(directory)} is present`, `${lockPath(directory)} is absent`);
    }
    const label = manifestPath(directory);
    const manifest = workspace(manifests.get(directory), label);
    for (const field of UNSUPPORTED) {
      if (manifest.has(field)) {
        throw new Error(`${label} ${field} is not a field this setup supports`);
      }
    }
    const record = workspace(locked.get(directory), lockPath(directory));
    onlyKnown(
      record,
      directory === "" ? DEPENDENCIES : [...IDENTITY, ...MAPS],
      lockPath(directory),
    );
    compare(directory, manifest, record);
    checked.set(directory, manifest);
    if (directory === "") {
      continue;
    }
    const name = manifest.get("name");
    if (typeof name !== "string" || !manifest.has("version")) {
      throw new Error(`${label} declares no ${manifest.has("name") ? "version" : "name"}`);
    }
    const other = members.get(name);
    if (other !== undefined) {
      throw new Error(`${label} and ${manifestPath(other)} are both named ${name}`);
    }
    members.set(name, directory);
  }

  for (const [directory, manifest] of checked) {
    checkLocalReferences(directory, manifest, members);
  }
  for (const [name, directory] of members) {
    const expected = JSON.stringify([`${name}@workspace:${directory}`]);
    if (JSON.stringify(packages.get(name)) !== expected) {
      throw new Error(
        `bun.lock packages[${JSON.stringify(name)}] is ${shown(packages.get(name))}, not ${expected}`,
      );
    }
  }
  for (const [key, tuple] of packages) {
    if (members.has(key)) {
      continue;
    }
    if (!Array.isArray(tuple)) {
      throw new Error(`bun.lock packages[${JSON.stringify(key)}] is ${shown(tuple)}, not a list`);
    }
    checkRegistryPackage(key, tuple, members);
  }
}
