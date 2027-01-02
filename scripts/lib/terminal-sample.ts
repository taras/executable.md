/** Distinct strings a terminal runtime must measure without sharing a width cache entry. */
export const SHORT = "synthetic sample synthetic sample synthetic sample 022aa2";
export const LONG =
  "synthetic sample synthetic sample synthetic sample synthetic sample synthetic sample 01fda4";

export const TERMINAL_MEASUREMENT = { errors: 0, short: 57, long: 91, key: "keydown" };

/** Bytes only the producer inputs hold: the patch, recipe, encoder and host. */
export const PRODUCER_MARKERS = [
  "clayterm_copy_text_key",
  "codeload.github.com/bombshell-dev/tty",
  "xmd-tty-brotli-encoder",
  "unexpected encoder parameters",
];
