import { loadDocBundle } from "../../bundle";
import { invariant } from "../../lib/invariant";

/** The current content hash of a page, as a reader sends it with its next write. */
export async function pageHash(docsRoot: string, path: string): Promise<string> {
  const loaded = await loadDocBundle(docsRoot, path);
  // A test reads the hash of a page its setup wrote: a page that does not load is a broken test.
  invariant(!("error" in loaded), `the test page ${path} loads: ${"error" in loaded ? loaded.error.detail : ""}`);
  return loaded.docHash;
}
