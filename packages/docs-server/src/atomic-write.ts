import { randomUUID } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Effect } from "effect";

import { runFsPromise, tryFs } from "./fs-effect";

/** Writes `content` to `absPath` via write-temp-then-rename so a crash mid-write
 * never leaves a truncated file at `absPath`. The temp file lives in the same
 * directory as `absPath` (so the rename is same-filesystem, hence atomic on
 * POSIX). Ensures the parent directory exists first. */
export const atomicWriteFileEffect = Effect.fn("atomicWriteFile")(function* (absPath: string, content: string) {
  yield* tryFs(() => mkdir(dirname(absPath), { recursive: true }));

  const tempPath = `${absPath}.tmp-${randomUUID()}`;

  yield* tryFs(async () => {
    await writeFile(tempPath, content, "utf8");
    await rename(tempPath, absPath);
  }).pipe(
    // best-effort cleanup; a failed unlink is ignored and the write's own error stays.
    Effect.onError(() => Effect.ignore(tryFs(() => unlink(tempPath)))),
  );
});

/** The Promise facade of atomicWriteFileEffect: an I/O failure rejects with the original error. */
export function atomicWriteFile(absPath: string, content: string): Promise<void> {
  return runFsPromise(atomicWriteFileEffect(absPath, content));
}
