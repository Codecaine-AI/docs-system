import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Isolate test tool calls from the shared logs before any test module loads.
const dir = mkdtempSync(join(tmpdir(), "docs-test-logs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
process.env.CODECAINE_ACTION_LOG = join(dir, "action-log.sqlite");
process.env.CODECAINE_DOCS_CALL_TIMINGS_FILE = join(dir, "call-timings.jsonl");
