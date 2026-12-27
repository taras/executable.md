/** Bytes a build carries, and the identity they prove before use. */
export interface EmbeddedArchive {
  readonly sha256: string;
  readonly byteLength: number;
  readonly base64: string;
}

/** One adapter and the identity its bytes prove before execution. */
export interface EmbeddedAdapterSnapshot extends EmbeddedArchive {
  readonly provider: string;
  readonly package: string;
  readonly version: string;
  /**
   * The packages the adapter imports from beside itself, each under its own
   * name. Absent when the adapter imports none. Not part of its identity.
   */
  readonly dependencies?: EmbeddedArchive;
}
