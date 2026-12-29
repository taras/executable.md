/**
 * What tells this program from another build of the same XMD release.
 *
 * A copy that answers for a carried provider itself names the worker it expects
 * in the launch it writes, and answers no other launch. A release cannot say
 * that on its own: two builds of one release can carry different workers, and a
 * process started by the second would otherwise answer the first one's launch —
 * which is what happens when the executable is replaced while a session runs.
 *
 * The standalone build states the digest of the files its workers are compiled
 * from in place of this value, and refuses to publish an executable that states
 * nothing. A source host launches no worker and reads it as the source it is.
 *
 * It covers the worker's own source rather than every module that source
 * imports, which is the bound this launch identity has always had.
 */
export const BRIDGE_PROGRAM = "source";
