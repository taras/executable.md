/**
 * XMD-owned credential rules.
 *
 * These close measured gaps in `@secretlint/secretlint-rule-preset-recommend`.
 * Every one is high-confidence and pattern-based: this module does not attempt
 * probabilistic PII classification or entropy scanning.
 *
 * Gaps closed, verified against the preset:
 *
 * - a generic `Authorization: Bearer <opaque>` value, which no preset rule
 *   matches;
 * - OpenAI keys that lack the `T3BlbkFJ` marker the preset's rule requires;
 * - credential-bearing structured fields such as `apiKey` and `accessToken`.
 */

import type { SecretLintRuleCreator } from "@secretlint/types";

/**
 * Credential field names, as word parts.
 *
 * Journals carry the same field under every convention a producer happens to
 * use — `apiKey` from JSON, `api_key` from a shell environment, `api-key` from
 * a YAML header, `API KEY` from prose. Splitting the names into parts lets one
 * pattern accept all of them instead of a rule that silently only covers
 * whichever spelling its author had in mind.
 */
const CREDENTIAL_FIELDS = [
  ["api", "key"],
  ["access", "token"],
  ["refresh", "token"],
  ["client", "secret"],
  ["session", "token"],
  ["secret", "key"],
  ["private", "key"],
  ["auth", "token"],
  ["authorization"],
  ["password"],
  ["passwd"],
  ["apikey"],
];

/** `api[-_ ]?key`, matching camelCase, snake_case, kebab-case, and spaced. */
const FIELD_NAMES = CREDENTIAL_FIELDS.map((parts) => parts.join("[-_ ]?")).join("|");

/**
 * Words that mark a value as a stand-in rather than a credential.
 *
 * One of these must appear for a phrase to read as a placeholder — but its
 * presence is never sufficient on its own. See {@link isPlaceholder}.
 */
const PLACEHOLDER_WORDS = new Set([
  "example",
  "placeholder",
  "redacted",
  "dummy",
  "sample",
  "changeme",
  "todo",
  "fixme",
  "test",
  "fake",
  "your",
  "my",
  "here",
  "goes",
  "insert",
  "replace",
  "some",
  "xxx",
]);

/**
 * The rest of the vocabulary documented placeholders are written from.
 *
 * Every segment of a phrase must come from this vocabulary or from
 * {@link PLACEHOLDER_WORDS}. Anything outside it — an ordinary noun, an
 * adjective, a made-up word — means the value is not documentation.
 */
const FILLER_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "for",
  "in",
  "to",
  "and",
  "or",
  "api",
  "key",
  "keys",
  "token",
  "tokens",
  "secret",
  "password",
  "passwd",
  "pwd",
  "pass",
  "auth",
  "authorization",
  "bearer",
  "client",
  "access",
  "refresh",
  "session",
  "id",
  "name",
  "user",
  "username",
  "account",
  "value",
  "string",
  "text",
  "code",
  "docs",
  "documentation",
  "credential",
  "credentials",
  "openai",
  "anthropic",
  "github",
  "gitlab",
  "aws",
  "gcp",
  "azure",
]);

/** Deliberate placeholder syntax. The whole value, never a fragment of one. */
const EXPLICIT_FORMS = [
  /^\$\{[^}]*\}$/, // ${GITHUB_TOKEN}
  /^\$[A-Za-z_][A-Za-z0-9_]*$/, // $GITHUB_TOKEN
  /^<[^>]*>$/, // <redacted>
  /^\{\{[^}]*\}\}$/, // {{ api_key }}
  /^x+$/i,
  /^\*+$/,
  /^-+$/,
  /^\.+$/,
  /^(none|null|undefined|empty|unset|omitted|redacted|changeme)$/i,
];

/**
 * Documentation prose: lowercase words joined by single separators.
 *
 * Every segment must be lowercase letters only. That is the line between
 * prose and a credential, and it has to be enforced case-sensitively — an
 * earlier version applied the `i` flag to this pattern, which quietly made
 * `[a-z]` match uppercase and let `aB1cD2e-test-F3gH4iJ5` pass as words.
 * Digits are excluded for the same reason.
 */
const WORDS = /^[a-z]{1,15}(?:[-_ .][a-z]{1,15})*$/;

/**
 * Whether a value names a credential instead of being one.
 *
 * A value is exempt only when the *complete* value is a placeholder:
 * deliberate syntax, or a phrase whose every segment comes from the
 * documented vocabulary with at least one placeholder word among them.
 *
 * Requiring every segment is the point. Exempting a phrase because one
 * segment happened to be a placeholder word let ordinary diceware
 * passphrases through — `the-correct-horse-battery-staple` and
 * `example-purple-elephant-dances-nightly` are plausible real passwords, and
 * a rule that reads them as documentation misses them entirely. Common words
 * like `the`, `test`, or `your` cannot excuse the words around them.
 */
export function isPlaceholder(value: string): boolean {
  if (EXPLICIT_FORMS.some((form) => form.test(value))) {
    return true;
  }
  if (!WORDS.test(value)) {
    return false;
  }

  const segments = value.split(/[-_ .]/);
  const documented = segments.every(
    (segment) => PLACEHOLDER_WORDS.has(segment) || FILLER_WORDS.has(segment),
  );

  return documented && segments.some((segment) => PLACEHOLDER_WORDS.has(segment));
}

/** The minimum length a value must reach before it can be a credential. */
export const MIN_SECRET_LENGTH = 16;

/** The minimum number of distinct characters a credential-like value has. */
export const MIN_DISTINCT_CHARACTERS = 8;

/**
 * A value long and varied enough to plausibly be a real credential.
 *
 * The thresholds are the documented trade-off: a genuinely short or
 * low-entropy secret in a credential-named field can pass here. Rejecting on
 * the field name alone would stop runs over `password: changeme` in a fixture,
 * and the only remedy available is disabling detection wholesale — which turns
 * off every provider rule too.
 */
export function looksLikeSecret(value: string): boolean {
  if (value.length < MIN_SECRET_LENGTH) {
    return false;
  }
  if (isPlaceholder(value)) {
    return false;
  }

  // A credential mixes character classes. Prose, file paths, and repeated
  // filler do not, and those are what a journal is otherwise full of.
  const classes = [/[a-z]/, /[A-Z0-9]/, /[^A-Za-z]/].filter((cls) => cls.test(value)).length;
  if (classes < 2) {
    return false;
  }

  return new Set(value).size >= MIN_DISTINCT_CHARACTERS;
}

/**
 * Messages never quote the matched value — a finding carries no message at
 * all, and Secretlint's own reporting must stay safe if it ever renders one.
 */
const messages = {
  BEARER_TOKEN: {
    en: () => "found an authorization bearer token",
  },
  CREDENTIAL_FIELD: {
    en: () => "found a credential-bearing field with a secret-like value",
  },
  OPENAI_KEY: {
    en: () => "found an OpenAI API key",
  },
};

/**
 * A quote that may be backslash-escaped.
 *
 * The gate scans `serializeDurableEvent()` output, so a credential inside a
 * journalled document arrives as `{\"apiKey\":\"…\"}` — one level of JSON
 * escaping deeper than the same text on disk. A rule that only accepts bare
 * quotes silently stops working at exactly the boundary it exists to guard.
 */
const Q = `\\\\?["']?`;

/**
 * `Authorization: Bearer <opaque>`, and the bare `Bearer <token>` form.
 * A token starts on a non-space. Check that before looking back across header whitespace.
 */
const BEARER = new RegExp(
  `(?!\\s)(?<=authorization${Q}\\s*[:=]\\s*${Q}|\\bBearer\\s)(?:Bearer\\s+)?([A-Za-z0-9._~+/=-]{16,})`,
  "gi",
);

/** `sk-` and `sk-proj-` keys, with or without the preset's `T3BlbkFJ` marker. */
const OPENAI = /(?<![A-Za-z0-9_-])sk-(?:proj-)?[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g;

/** A credential-named field and the separator before its value. */
const FIELD_HEAD = new RegExp(`${Q}\\b(?:${FIELD_NAMES})\\b${Q}\\s*[:=]\\s*`, "gi");

/** An unquoted value ends at the first whitespace or JSON punctuation. */
const BARE_VALUE = /^[^\s,}"'\\]+/;

/**
 * How many backslashes sit in front of a delimiter quote at a given
 * serialization depth.
 *
 * JSON escapes `"` but leaves `'` alone, so the two marks diverge as soon as
 * text is serialized: at depth 1 a double-quote delimiter arrives as `\\"`
 * while an apostrophe delimiter arrives unchanged.
 */
function delimiterEscapes(mark: string, depth: number): number {
  return mark === '"' ? 2 ** depth - 1 : 0;
}

/**
 * Whether a candidate quote closes the value, given the escapes before it.
 *
 * A closing quote cannot be recognized by what follows it — `\",` and `\" `
 * occur inside ordinary passwords — so the decision is made from the run of
 * backslashes in front of it.
 *
 * Each serialization doubles a backslash, so a level-1 escape count `n`
 * appears as `n * 2 ** depth`, and the delimiter contributes its own escapes
 * on top. A quote therefore closes when the run is congruent to the
 * delimiter's own escape count, modulo one full escape step.
 */
function closesValue(mark: string, depth: number, backslashes: number): boolean {
  return backslashes % 2 ** (depth + 1) === delimiterEscapes(mark, depth);
}

/**
 * Read a quoted value under one reading of the text.
 *
 * `depth` is the assumed serialization depth. `yamlDoubling` picks which
 * convention a `''` pair is read under: one escaped apostrophe inside a YAML
 * scalar, or two characters the backslash rule judges separately.
 */
function readAtDepth(
  content: string,
  bodyStart: number,
  mark: string,
  depth: number,
  yamlDoubling: boolean,
): { value: string; at: number } | undefined {
  for (let at = bodyStart; at < content.length; at++) {
    if (content[at] !== mark) {
      continue;
    }

    if (yamlDoubling && mark === "'" && content[at + 1] === "'") {
      at++;
      continue;
    }

    let backslashes = 0;
    for (let back = at - 1; back >= bodyStart && content[back] === "\\"; back--) {
      backslashes++;
    }

    if (closesValue(mark, depth, backslashes)) {
      // The delimiter owns the escapes that represent it.
      return {
        value: content.slice(bodyStart, at - delimiterEscapes(mark, depth)),
        at: bodyStart,
      };
    }
  }

  return undefined;
}

/**
 * Every reading of a quoted value that the text admits.
 *
 * Two things are unknowable from the text alone, and both are enumerated
 * rather than guessed.
 *
 * A double-quote delimiter announces its serialization depth: the opening run
 * of backslashes is `2 ** depth - 1`, so the depth is recoverable. An
 * apostrophe does not, because JSON never escapes it.
 *
 * A `''` pair is likewise ambiguous — one YAML-escaped apostrophe inside the
 * scalar, or a backslash-escaped apostrophe followed by the closing
 * delimiter. Nothing local distinguishes them, so deciding from adjacency
 * alone gets one of the two wrong every time.
 *
 * Every admissible reading is therefore returned and the caller judges each.
 * If any reading of the text is a credential it must not be persisted, which
 * is the conservative bias a detector should have. The readings coincide on
 * ordinary content, where they cost nothing, and a field still reports at
 * most once.
 */
function quotedValues(content: string, at: number): Array<{ value: string; at: number }> {
  let open = at;
  while (content[open] === "\\") {
    open++;
  }

  const mark = content[open];
  if (mark !== '"' && mark !== "'") {
    return [];
  }

  const escapes = open - at;
  const depths =
    mark === '"'
      ? Number.isInteger(Math.log2(escapes + 1))
        ? [Math.log2(escapes + 1)]
        : []
      : [0, 1];

  // YAML doubling applies to single-quoted scalars only, and at most one of
  // the two conventions is right for any given text. Which one is not
  // knowable here, so both are read.
  const conventions = mark === "'" ? [true, false] : [false];

  const readings = depths
    .flatMap((depth) =>
      conventions.map((yamlDoubling) => readAtDepth(content, open + 1, mark, depth, yamlDoubling)),
    )
    .filter((reading) => reading !== undefined);

  return readings.filter(
    (reading, index) => readings.findIndex((other) => other.value === reading.value) === index,
  );
}

/**
 * Every candidate value for a credential-named field, and where each begins.
 *
 * A quoted value runs to its actual closing quote — spaces, punctuation, and
 * escape sequences included. Only an unquoted value ends at whitespace.
 *
 * The offset is the first character of the credential itself, past any
 * opening quote or escape. It is not cosmetic: a finding's fingerprint is
 * derived from the text the reported range covers, so an offset pointing at
 * the quote would hash a different slice and give the same credential two
 * fingerprints depending on whether it happened to be quoted.
 */
function readFieldValues(content: string, at: number): Array<{ value: string; at: number }> {
  const quoted = quotedValues(content, at);
  if (quoted.length > 0) {
    return quoted;
  }

  const bare = BARE_VALUE.exec(content.slice(at))?.[0];
  return bare === undefined ? [] : [{ value: bare, at }];
}

/** An auth scheme in front of the value it carries. */
const SCHEME = /^(?:Bearer|Token|Basic|ApiKey)\s+/i;

/**
 * The XMD rule. Registered alongside the recommended preset; the two are
 * independent, so an overlap simply produces two findings for one value.
 */
export const xmdCredentialRule: SecretLintRuleCreator = {
  meta: {
    id: "@executablemd/secretlint-rule-credentials",
    recommended: true,
    type: "scanner",
    supportedContentTypes: ["text"],
    docs: {
      url: "https://executable.md/docs/journal",
    },
  },
  messages,
  create(context, _options) {
    const t = context.createTranslator(messages);

    return {
      file(source) {
        const content = source.content;

        reportPattern(BEARER, "BEARER_TOKEN");
        reportPattern(OPENAI, "OPENAI_KEY");
        reportFields();

        function reportPattern(pattern: RegExp, messageId: keyof typeof messages): void {
          // A /g regex carries lastIndex across calls; each scan starts fresh.
          pattern.lastIndex = 0;

          for (const match of content.matchAll(pattern)) {
            const value = match[1] ?? match[0];
            if (value === undefined || match.index === undefined) {
              continue;
            }
            report(value, match.index + match[0].lastIndexOf(value), messageId);
          }
        }

        /**
         * Field values are read rather than matched: where a quoted value
         * ends is a parsing question, not one a pattern can answer.
         */
        function reportFields(): void {
          FIELD_HEAD.lastIndex = 0;

          for (const head of content.matchAll(FIELD_HEAD)) {
            if (head.index === undefined) {
              continue;
            }
            // A field reports at most once: the readings are alternative
            // interpretations of one value, not separate credentials.
            for (const found of readFieldValues(content, head.index + head[0].length)) {
              if (report(found.value, found.at, "CREDENTIAL_FIELD")) {
                break;
              }
            }
          }
        }

        /** Reports the value when it is credential-like; answers whether it did. */
        function report(value: string, at: number, messageId: keyof typeof messages): boolean {
          const credential = value.replace(SCHEME, "");
          const start = at + (value.length - credential.length);

          if (messageId === "OPENAI_KEY") {
            // An OpenAI-shaped value still has to be a value. A documented
            // `sk-your-openai-api-key-here` is prose that happens to wear the
            // prefix, and rejecting it would block documentation.
            if (isPlaceholder(credential.replace(/^sk-(?:proj-)?/, ""))) {
              return false;
            }
          } else if (!looksLikeSecret(credential)) {
            return false;
          }

          context.report({
            message: t(messageId),
            range: [start, start + credential.length],
          });
          return true;
        }
      },
    };
  },
};
