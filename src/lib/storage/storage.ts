export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Deletes the object; a missing one is not an error. */
  remove(key: string): Promise<void>;
}
