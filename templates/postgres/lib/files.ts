import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BlobStore } from "@chroline/board/backend-postgres";

/**
 * The board's attachments as files under `dir`: a disk every instance that serves the board
 * mounts. Swap in a store of your own (S3, R2, …) with the same `put` and `get`.
 */
export function diskFiles(dir: string): BlobStore {
  const path = (key: string) => join(dir, ...key.split("/"));
  return {
    async put(key, data, contentType) {
      await mkdir(dirname(path(key)), { recursive: true });
      await writeFile(path(key), data);
      await writeFile(`${path(key)}.type`, contentType);
    },
    async get(key) {
      try {
        const [data, contentType] = await Promise.all([readFile(path(key)), readFile(`${path(key)}.type`, "utf8")]);
        return { data: new Uint8Array(data), contentType };
      } catch {
        return null;
      }
    },
  };
}
