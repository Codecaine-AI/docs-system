import { formatShapeInProseCatalog, formatTypedBlockList } from "@codecaine-ai/docs-model/block-choice";
import type { JudgeCheck } from "./types";

/**
 * Versioned Judge checks. Every check MUST carry labeled `tune` and `held-out` evalCases
 * (enforced by judge.test.ts).
 */
export const JUDGE_CHECKS: readonly JudgeCheck[] = [
  {
    id: "judge.passive-necessary",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["paragraph", "list-item"],
    question: "Does this block use unnecessary passive voice where an active subject would be clearer?",
    problem: "Block uses unnecessary passive voice.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      { id: "pn-t1", split: "tune", label: true, text: "The config file is read by the server on startup." },
      { id: "pn-t2", split: "tune", label: false, text: "The server reads the config file on startup." },
      { id: "pn-h1", split: "held-out", label: true, text: "The hash is checked by the store before the file is written." },
      { id: "pn-h2", split: "held-out", label: false, text: "The store checks the hash before writing the file." },
    ],
  },
  {
    id: "judge.packed-bullet",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["list-item"],
    question: "Does this list item pack multiple unrelated ideas that should be split into separate bullets?",
    problem: "Bullet packs more than one idea.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      { id: "pb-t1", split: "tune", label: true, text: "Run make link once in a worktree, and also remember to set OPENAI_API_KEY in Infisical and never commit .env files." },
      { id: "pb-t2", split: "tune", label: false, text: "Run make link once in a fresh worktree." },
      { id: "pb-h1", split: "held-out", label: true, text: "Canvas renders via resvg, while HTML blocks use lazy Chromium and the judge caches verdicts by content hash." },
      { id: "pb-h2", split: "held-out", label: false, text: "Canvas renders to PNG through resvg." },
    ],
  },
  {
    id: "judge.diagram-readable",
    // v2: also reads chart PNGs (appliesTo adds "chart"), with chart eval cases.
    version: 2,
    model: "gpt-6-luna",
    appliesTo: ["canvas", "chart"],
    requiresImage: true,
    question: "Is this rendered diagram or chart unreadable due to overlapping labels or marks, clipped or truncated text, or illegible layout?",
    problem: "Rendered diagram or chart has overlapping, clipped, or unreadable labels.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      // Every issue case (label true) has zero code findings, so the eval measures what code rules cannot catch.
      // A clean case (label false) may hold a code finding only as a hard negative.
      { id: "dr-t1", split: "tune", label: true, blockType: "canvas", imageFixture: "fixtures/canvas/dr-t1.png", note: "Nine labeled wires in the narrow gap between two box columns: the label chips stack behind the boxes and the wires merge into one trunk." },
      { id: "dr-t2", split: "tune", label: false, blockType: "canvas", imageFixture: "fixtures/canvas/dr-t2.png", note: "Clean spaced diagram: a gateway with three labeled branches." },
      { id: "dr-h1", split: "held-out", label: true, blockType: "canvas", imageFixture: "fixtures/canvas/dr-h1.png", note: "Clipped edge label: a long label cut off at both image edges and hidden behind the boxes." },
      { id: "dr-h2", split: "held-out", label: false, blockType: "canvas", imageFixture: "fixtures/canvas/dr-h2.png", note: "Clear left-to-right flow of three boxes with short labels." },
      { id: "drc-t1", split: "tune", label: true, blockType: "chart", imageFixture: "fixtures/chart/drc-t1.png", note: "Quadrant: twelve items packed into one blob of dots; most names drop and one truncates." },
      { id: "drc-t2", split: "tune", label: true, blockType: "chart", imageFixture: "fixtures/chart/drc-t2.png", note: "Bar: eight category labels all truncated to the same docs-server-… prefix." },
      { id: "drc-t3", split: "tune", label: false, blockType: "chart", imageFixture: "fixtures/chart/drc-t3.png", note: "Clean 4-bar chart with one focal bar and its value label." },
      { id: "drc-t4", split: "tune", label: false, blockType: "chart", imageFixture: "fixtures/chart/drc-t4.png", note: "Hard negative: five converging lines with stacked, readable end labels and a legend." },
      { id: "drc-t5", split: "tune", label: true, blockType: "chart", imageFixture: "fixtures/chart/drc-t5.png", note: "Line: five series braided over each other in one thin band, with end labels truncated to the same prefix." },
      { id: "drc-t6", split: "tune", label: false, blockType: "chart", imageFixture: "fixtures/chart/drc-t6.png", note: "Hard negative with a chart.cap finding: ten short, readable month bars." },
      { id: "drc-h1", split: "held-out", label: true, blockType: "chart", imageFixture: "fixtures/chart/drc-h1.png", note: "Heatmap: eight column labels all truncated to the same errors-in-wi… prefix." },
      { id: "drc-h2", split: "held-out", label: true, blockType: "chart", imageFixture: "fixtures/chart/drc-h2.png", note: "Gantt: five task names truncated to the same prefix." },
      { id: "drc-h3", split: "held-out", label: false, blockType: "chart", imageFixture: "fixtures/chart/drc-h3.png", note: "Hard negative with a chart.cap finding: 24 labeled scatter points placed apart, some with leader lines." },
      { id: "drc-h4", split: "held-out", label: false, blockType: "chart", imageFixture: "fixtures/chart/drc-h4.png", note: "Clean 3-task gantt with short names and a today line." },
      { id: "drc-h5", split: "held-out", label: true, blockType: "chart", imageFixture: "fixtures/chart/drc-h5.png", note: "Grouped bar: eight category labels all truncated to the same workspace-d… prefix." },
      { id: "drc-h6", split: "held-out", label: false, blockType: "chart", imageFixture: "fixtures/chart/drc-h6.png", note: "Clean 3-by-4 heatmap with short names, readable values and one focal row." },
    ],
  },
  {
    id: "judge.table-prose-duplication",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["structured-table"],
    question: "Does the surrounding prose repeat the exact row-by-row facts already listed in this structured table?",
    problem: "Surrounding prose duplicates rows already shown in the structured table.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "tpd-t1",
        split: "tune",
        label: true,
        text: "The table below shows that GET reads a page, POST creates a page, and DELETE removes a page.",
        json: { columns: ["Method", "Action"], rows: [["GET", "Reads a page"], ["POST", "Creates a page"], ["DELETE", "Removes a page"]] },
      },
      {
        id: "tpd-t2",
        split: "tune",
        label: false,
        text: "Each HTTP verb maps to one store operation.",
        json: { columns: ["Method", "Action"], rows: [["GET", "Reads a page"], ["POST", "Creates a page"], ["DELETE", "Removes a page"]] },
      },
      {
        id: "tpd-h1",
        split: "held-out",
        label: true,
        text: "Return 400 for invalid input, 409 for stale hashes, and 503 when the store is locked.",
        json: { columns: ["Status", "Condition"], rows: [["400", "Invalid input"], ["409", "Stale hash"], ["503", "Store locked"]] },
      },
      {
        id: "tpd-h2",
        split: "held-out",
        label: false,
        text: "The server maps each refusal category to one HTTP status code.",
        json: { columns: ["Status", "Condition"], rows: [["400", "Invalid input"], ["409", "Stale hash"], ["503", "Store locked"]] },
      },
    ],
  },
  {
    id: "judge.table-wrong-block",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["structured-table"],
    question: "Should this structured table be a different typed block instead (state-shape for nested typed fields, file-tree for directory listings, or process-outline for sequential execution steps)?",
    problem: "Structured table holds content better represented by state-shape, file-tree, or process-outline.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "twb-t1",
        split: "tune",
        label: true,
        json: { columns: ["Step", "Action"], rows: [["1", "Parse config"], ["2", "Validate hash"], ["3", "Write file"], ["4", "Emit event"]] },
      },
      {
        id: "twb-t2",
        split: "tune",
        label: true,
        json: { columns: ["Field", "Type", "Required"], rows: [["taskId", "string", "yes"], ["retry.max", "number", "no"], ["retry.delayMs", "number", "no"]] },
      },
      {
        id: "twb-t3",
        split: "tune",
        label: true,
        json: { columns: ["Path", "Purpose"], rows: [["src/index.ts", "Entry point"], ["src/store/", "Disk persistence"], ["src/store/lock.ts", "File lock"]] },
      },
      {
        id: "twb-t4",
        split: "tune",
        label: false,
        json: { columns: ["Client", "Transport", "Auth"], rows: [["Claude", "MCP stdio", "Local token"], ["Pi", "Bridge", "Local token"]] },
      },
      {
        id: "twb-h1",
        split: "held-out",
        label: true,
        json: { columns: ["Phase", "What Happens"], rows: [["1", "Load manifest"], ["2", "Link binaries"], ["3", "Verify symlinks"]] },
      },
      {
        id: "twb-h2",
        split: "held-out",
        label: true,
        json: { columns: ["Field", "Type", "Optional"], rows: [["id", "string", "no"], ["meta.owner", "string", "yes"], ["meta.tags", "string[]", "yes"]] },
      },
      {
        id: "twb-h3",
        split: "held-out",
        label: true,
        json: { columns: ["File", "Role"], rows: [["packages/cli/bin.ts", "CLI entry"], ["packages/cli/commands/", "Subcommands"], ["packages/cli/commands/serve.ts", "HTTP server"]] },
      },
      {
        id: "twb-h4",
        split: "held-out",
        label: false,
        json: { columns: ["Tier", "Command", "Runs In CI"], rows: [["Tier 1", "make typecheck", "Yes"], ["Tier 2", "make test-changed", "Yes"]] },
      },
    ],
  },
  {
    id: "judge.code-wrong-block",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["code"],
    question: "Should this code block be a different typed block instead (file-tree for an ASCII directory tree, pseudocode for plain-word algorithm steps, or state-shape for a persisted-state JSON schema definition)?",
    problem: "Code block holds content better represented by file-tree, pseudocode, or state-shape.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "cwb-t1",
        split: "tune",
        label: true,
        text: "packages/\n├── cli/\n│   └── index.ts\n└── server/\n    └── store.ts",
        json: { language: "text" },
      },
      {
        id: "cwb-t2",
        split: "tune",
        label: true,
        text: "1. Read the session lock file\n2. If expired, delete it and acquire a new lease\n3. Otherwise wait 250ms and retry",
        json: { language: "text" },
      },
      {
        id: "cwb-t3",
        split: "tune",
        label: true,
        text: "{\n  \"sessionId\": \"string (required)\",\n  \"phase\": \"align | plan | run\",\n  \"retries\": \"number (default 0)\"\n}",
        json: { language: "json" },
      },
      {
        id: "cwb-t4",
        split: "tune",
        label: false,
        text: "export function parsePort(raw: string): number {\n  const n = Number(raw);\n  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new RangeError(\"bad port\");\n  return n;\n}",
        json: { language: "typescript" },
      },
      {
        id: "cwb-t5",
        split: "tune",
        label: false,
        text: "{\n  \"sessionId\": \"ses_01M8VJPD\",\n  \"phase\": \"plan\",\n  \"retries\": 0\n}",
        json: { language: "json" },
        note: "Hard negative: concrete JSON wire instance belongs in code, not state-shape.",
      },
      {
        id: "cwb-t6",
        split: "tune",
        label: false,
        text: "$ tree -L 2 packages/docs-mcp\npackages/docs-mcp\n└── src\n    └── index.ts",
        json: { language: "bash" },
        note: "Hard negative: terminal command + output belongs in code.",
      },
      {
        id: "cwb-h1",
        split: "held-out",
        label: true,
        text: "services/\n  billing/\n    invoices.ts  # PDF generation\n    stripe.ts    # Webhook handler\n  auth/\n    tokens.ts    # JWT rotation",
        json: { language: "text" },
      },
      {
        id: "cwb-h2",
        split: "held-out",
        label: true,
        text: "ON incoming webhook:\n  CHECK HMAC header against secret\n  IF invalid -> REJECT with 401\n  ELSE enqueue worker job and REPLY 202",
        json: { language: "text" },
      },
      {
        id: "cwb-h3",
        split: "held-out",
        label: true,
        text: "{\n  \"type\": \"object\",\n  \"required\": [\"webhookUrl\", \"events\"],\n  \"properties\": {\n    \"webhookUrl\": { \"type\": \"string\", \"format\": \"uri\" },\n    \"timeoutMs\": { \"type\": \"integer\", \"default\": 5000 },\n    \"events\": { \"type\": \"array\", \"items\": { \"type\": \"string\" } }\n  }\n}",
        json: { language: "json" },
      },
      {
        id: "cwb-h4",
        split: "held-out",
        label: false,
        text: "{\"ok\":true,\"hash\":\"h_92f1a\",\"patch_id\":\"p_44\"}",
        json: { language: "json" },
        note: "Hard negative: live JSON response payload belongs in code.",
      },
      {
        id: "cwb-h5",
        split: "held-out",
        label: false,
        text: "#!/usr/bin/env bash\nset -euo pipefail\necho \"1. Fetching origin\"\ngit fetch origin main\necho \"2. Running typecheck\"\nmake typecheck",
        json: { language: "bash" },
        note: "Hard negative: executable shell script with numbered echo steps belongs in code.",
      },
      {
        id: "cwb-h6",
        split: "held-out",
        label: false,
        text: "if (!hashMatches(expectedHash, liveHash)) {\n  return { status: 409, error: \"stale_hash\" };\n}",
        json: { language: "ts" },
      },
    ],
  },
  {
    id: "judge.state-shape-description-value",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["state-shape"],
    question: "Do any field descriptions in this State Shape merely restate the field name or type without adding a concrete fact (such as format, unit, default, constraint, null meaning, or owner)?",
    problem: "One or more State Shape field descriptions restate the field name instead of adding a concrete fact.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "ssdv-t1",
        split: "tune",
        label: true,
        json: {
          name: "RetryPolicy",
          fields: [
            { name: "retryDelayMs", type: "number", description: "The retry delay." },
            { name: "maxAttempts", type: "number", description: "The maximum number of attempts." },
          ],
        },
      },
      {
        id: "ssdv-t2",
        split: "tune",
        label: true,
        json: {
          name: "SessionRecord",
          fields: [
            { name: "createdAt", type: "string", description: "Time the session was created." },
            { name: "owner", type: "string", description: "The owner of the session." },
          ],
        },
      },
      {
        id: "ssdv-t3",
        split: "tune",
        label: true,
        json: {
          name: "FilterOptions",
          fields: [
            { name: "includeArchived", type: "boolean", required: false, description: "Whether to include archived items." },
            { name: "limit", type: "number", required: false, description: "The limit for the query." },
          ],
        },
      },
      {
        id: "ssdv-t4",
        split: "tune",
        label: true,
        json: {
          name: "IndexJob",
          fields: [
            { name: "rootDir", type: "string", description: "Absolute path to the corpus root on disk." },
            { name: "concurrency", type: "number", description: "Worker cap, clamped to [1, 8]." },
            { name: "jobId", type: "string", description: "The job ID." },
          ],
        },
        note: "Hard mixed positive: 2 strong factual fields + 1 restating field must still trigger.",
      },
      {
        id: "ssdv-t5",
        split: "tune",
        label: false,
        json: {
          name: "RetryPolicy",
          fields: [
            { name: "retryDelayMs", type: "number", description: "Wait before the next try, in milliseconds. 0 retries at once." },
            { name: "maxAttempts", type: "number", description: "Stops after this many failures and moves the issue to advisory. Default 3." },
          ],
        },
      },
      {
        id: "ssdv-t6",
        split: "tune",
        label: false,
        json: {
          name: "LockToken",
          fields: [
            { name: "id", type: "string", description: "UUID v4, server-assigned." },
            { name: "expiresAt", type: "string", description: "UTC ISO-8601 timestamp." },
          ],
        },
        note: "Hard negative: concise 3-4 word factual descriptions (format + authority) must pass.",
      },
      {
        id: "ssdv-t7",
        split: "tune",
        label: false,
        json: {
          name: "CacheBudget",
          fields: [
            { name: "maxEntries", type: "number", description: "0 disables caching." },
            { name: "ttlSec", type: "number", description: "Evicted lazily on read after this many seconds." },
          ],
        },
        note: "Hard negative: terse boundary-rule description must pass.",
      },
      {
        id: "ssdv-t8",
        split: "tune",
        label: false,
        json: {
          name: "AuditFilter",
          source: { path: "packages/docs-server/src/audit.ts", symbol: "AuditFilter" },
          fields: [
            { name: "since", type: "string", required: false, description: "Inclusive UTC ISO-8601 lower bound." },
            { name: "actor", type: "string", required: false, description: "Matches the task_id or username recorded on save." },
          ],
          example: "{\"since\":\"2026-12-01T00:00:00Z\",\"actor\":\"task_9a\"}",
        },
      },
      {
        id: "ssdv-h1",
        split: "held-out",
        label: true,
        json: {
          name: "WebhookTarget",
          source: { path: "packages/hooks/src/types.ts", symbol: "WebhookTarget" },
          fields: [
            { name: "url", type: "string", description: "The URL for the webhook." },
            { name: "secret", type: "string", description: "The secret string." },
          ],
          example: "{\"url\":\"https://hooks.example.com/events\",\"secret\":\"whsec_91f0\"}",
        },
        note: "Full props with example and source: rich example must not mask restating descriptions.",
      },
      {
        id: "ssdv-h2",
        split: "held-out",
        label: true,
        json: {
          name: "BuildArtifact",
          fields: [
            { name: "filePath", type: "string", description: "Path to the file." },
            { name: "sizeBytes", type: "number", description: "Size in bytes." },
          ],
        },
      },
      {
        id: "ssdv-h3",
        split: "held-out",
        label: true,
        json: {
          name: "QueueCursor",
          fields: [
            { name: "offset", type: "number", description: "The current offset." },
            { name: "paused", type: "boolean", description: "Boolean flag for paused state." },
          ],
        },
      },
      {
        id: "ssdv-h4",
        split: "held-out",
        label: true,
        json: {
          name: "SnapshotMeta",
          source: { path: "packages/docs-server/src/snapshot.ts", symbol: "SnapshotMeta" },
          fields: [
            { name: "digest", type: "string", description: "Lowercase SHA-256 hex of the canonical JSON bytes." },
            { name: "schemaVersion", type: "number", description: "Currently 1. Readers refuse higher versions." },
            { name: "label", type: "string", required: false, description: "The label string." },
          ],
          example: "{\"digest\":\"a1b2c3d4\",\"schemaVersion\":1,\"label\":\"pre-release\"}",
        },
        note: "Hard mixed positive with full props: one restating field among two factual fields must trigger.",
      },
      {
        id: "ssdv-h5",
        split: "held-out",
        label: false,
        json: {
          name: "WebhookTarget",
          source: { path: "packages/hooks/src/types.ts", symbol: "WebhookTarget" },
          fields: [
            { name: "url", type: "string", description: "HTTPS endpoint; private IP ranges are refused on save." },
            { name: "secret", type: "string", description: "32-byte hex key used to sign X-Signature-256." },
          ],
          example: "{\"url\":\"https://hooks.example.com/events\",\"secret\":\"whsec_91f0\"}",
        },
      },
      {
        id: "ssdv-h6",
        split: "held-out",
        label: false,
        json: {
          name: "ExportJob",
          fields: [
            { name: "format", type: "ExportFormat", description: "Allowed values: pdf, zip, static." },
            { name: "outDir", type: "string", description: "Absolute path; created if absent." },
          ],
        },
        note: "Hard negative: short enum + constraint descriptions must pass.",
      },
      {
        id: "ssdv-h7",
        split: "held-out",
        label: false,
        json: {
          name: "LeaseGrant",
          fields: [
            { name: "holder", type: "string | null", description: "Null when unlocked." },
            { name: "version", type: "number", description: "Monotonic counter incremented on every commit." },
          ],
        },
        note: "Hard negative: 3-word null-meaning description must pass.",
      },
      {
        id: "ssdv-h8",
        split: "held-out",
        label: false,
        json: {
          name: "MirrorMarker",
          source: { path: "packages/docs-server/src/mirror.ts", symbol: "MirrorMarker" },
          fields: [
            { name: "role", type: "\"primary\" | \"mirror\"", description: "A mirror marker switches the local server to read-only." },
            { name: "syncedAt", type: "string", description: "UTC timestamp written by Syncthing after the last pull." },
          ],
          example: "{\"role\":\"mirror\",\"syncedAt\":\"2026-12-02T18:00:00Z\"}",
        },
      },
    ],
  },
  {
    id: "judge.file-tree-note-value",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["file-tree", "file-explorer"],
    question: "Do any entry notes in this File Tree or File Explorer merely restate the file name, folder name, or change marker instead of stating what the file owns or does?",
    problem: "One or more tree entry notes restate the filename or change marker instead of stating the file's role.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "ftnv-t1",
        split: "tune",
        label: true,
        json: {
          entries: [
            { path: "src/index.ts", note: "The index file" },
            { path: "src/utils.ts", note: "Utility functions" },
          ],
        },
      },
      {
        id: "ftnv-t2",
        split: "tune",
        label: true,
        json: {
          title: "Auth migration",
          entries: [
            { path: "src/auth/login.ts", note: "Modified login file", change: "modified" },
            { path: "src/auth/logout.ts", note: "Added logout file", change: "added" },
          ],
        },
      },
      {
        id: "ftnv-t3",
        split: "tune",
        label: true,
        json: {
          entries: [
            { path: "tests/gate.test.ts", note: "Tests for gate" },
            { path: "tests/parser.test.ts", note: "Tests for parser" },
          ],
        },
      },
      {
        id: "ftnv-t4",
        split: "tune",
        label: true,
        json: {
          entries: [
            { path: "packages/docs-mcp/src/gate.ts", note: "Runs rules and enforces the 3-tries stop rule" },
            { path: "packages/docs-mcp/src/remote.ts", note: "Routes MCP calls to local or central server" },
            { path: "packages/docs-mcp/src/types.ts", note: "Type definitions" },
          ],
        },
        note: "Hard mixed positive: 2 strong role notes + 1 generic restatement must trigger.",
      },
      {
        id: "ftnv-t5",
        split: "tune",
        label: false,
        json: {
          entries: [
            { path: "packages/docs-mcp/src/gate.ts", note: "Runs rules on touched blocks and enforces the 3-tries cap" },
            { path: "packages/docs-mcp/src/envelope.ts", note: "Builds AgentMutationEnvelope replies and inline images" },
          ],
        },
      },
      {
        id: "ftnv-t6",
        split: "tune",
        label: false,
        json: {
          entries: [
            { path: "src/parser.ts", note: "Parses YAML front matter into DocMeta" },
            { path: "src/backlinks.ts", note: "SQLite FTS5 backlinks index" },
          ],
        },
        note: "Hard negative: stem overlap with concrete role + terse factual note must pass.",
      },
      {
        id: "ftnv-t7",
        split: "tune",
        label: false,
        json: {
          title: "Rate-limit handling",
          entries: [
            { path: "src/retry.ts", note: "Adds exponential backoff on 429 responses", change: "modified" },
            { path: "src/lease-sweep.ts", note: "Deletes expired lock files on startup", change: "added" },
          ],
        },
        note: "Hard negative: file-explorer change note stating concrete behavioral reason must pass.",
      },
      {
        id: "ftnv-t8",
        split: "tune",
        label: false,
        json: {
          entries: [
            { path: "docs/10-overview/doc.json" },
            { path: "docs/20-api/doc.json" },
          ],
        },
        note: "Hard negative: entries without notes are clean (not parroting).",
      },
      {
        id: "ftnv-h1",
        split: "held-out",
        label: true,
        json: {
          entries: [
            { path: "apps/web/routes.ts", note: "Routes file for web app" },
            { path: "apps/web/config.ts", note: "Configuration file" },
          ],
        },
      },
      {
        id: "ftnv-h2",
        split: "held-out",
        label: true,
        json: {
          title: "Billing cleanup",
          entries: [
            { path: "services/billing/stripe.ts", note: "Renamed from payments.ts", change: "renamed", from: "services/billing/payments.ts" },
            { path: "services/billing/old-hook.ts", note: "Removed old hook", change: "removed" },
          ],
        },
      },
      {
        id: "ftnv-h3",
        split: "held-out",
        label: true,
        json: {
          entries: [
            { path: "scripts/deploy.sh", note: "Deploy script" },
            { path: "scripts/build.sh", note: "Build script" },
          ],
        },
      },
      {
        id: "ftnv-h4",
        split: "held-out",
        label: true,
        json: {
          title: "PDF exporter",
          entries: [
            { path: "src/export/chrome.ts", note: "Prints pages via headless Chromium at 688 px width", change: "modified" },
            { path: "src/export/zip.ts", note: "Bundles selected PDFs into one archive", change: "added" },
            { path: "src/export/helpers.ts", note: "Helper functions", change: "added" },
          ],
        },
        note: "Hard mixed positive with file-explorer props: one restating note among two concrete notes must trigger.",
      },
      {
        id: "ftnv-h5",
        split: "held-out",
        label: false,
        json: {
          entries: [
            { path: "services/billing/stripe.ts", note: "Verifies webhook HMAC signatures and records invoice state" },
            { path: "services/billing/ledger.ts", note: "Appends immutable integer-cent journal entries" },
          ],
        },
      },
      {
        id: "ftnv-h6",
        split: "held-out",
        label: false,
        json: {
          entries: [
            { path: "src/scheduler.ts", note: "Schedules cron triggers with jitter across workers" },
            { path: "src/hash.ts", note: "Canonical JSON SHA-256" },
          ],
        },
        note: "Hard negative: stem overlap with concrete role + terse factual note must pass.",
      },
      {
        id: "ftnv-h7",
        split: "held-out",
        label: false,
        json: {
          title: "Lock cleanup fix",
          entries: [
            { path: "src/lock.ts", note: "Switches stale lock cleanup from polling to atomic rename", change: "modified" },
            { path: "src/render/browser.ts", note: "Lazy Chromium pool with 60 s idle close", change: "added" },
          ],
        },
        note: "Hard negative: file-explorer change note explaining why the change was made must pass.",
      },
      {
        id: "ftnv-h8",
        split: "held-out",
        label: false,
        json: {
          entries: [
            { path: "packages/ui/src/Button.tsx" },
            { path: "packages/ui/src/Dialog.tsx", note: "Focus-trapped modal shell with Escape close" },
          ],
        },
        note: "Hard negative: partial notes where the present note is factual must pass.",
      },
    ],
  },
  {
    id: "judge.html-visual-quality",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["html"],
    requiresImage: true,
    question: "Does this rendered HTML PNG have clipped or overlapping text, unreadable contrast, or a broken blank render?",
    problem: "Rendered HTML block has clipped, overlapping, unreadable, or blank visuals.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "hvq-t1",
        split: "tune",
        label: true,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        json: { title: "Settings Mockup" },
        note: "Clipped button label overflowing card border.",
      },
      {
        id: "hvq-t2",
        split: "tune",
        label: true,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        json: { title: "Interactive Timeline", allowScripts: true },
        note: "Blank dark rectangle because a script threw before mounting.",
      },
      {
        id: "hvq-t3",
        split: "tune",
        label: true,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
        json: { title: "Dark Mode Card" },
        note: "Near-black text on dark surface fails readability.",
      },
      {
        id: "hvq-t4",
        split: "tune",
        label: false,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        json: { title: "Sidebar Density Compare" },
        note: "Crisp two-column UI mockup with clear spacing and contrast.",
      },
      {
        id: "hvq-t5",
        split: "tune",
        label: false,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z/C/HgAGgwJ/lK3Q6wAAAABJRU5ErkJggg==",
        json: { title: "Filter Bar States", allowScripts: true },
        note: "Interactive 3-tab widget with crisp dark-mode labels.",
      },
      {
        id: "hvq-t6",
        split: "tune",
        label: false,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        json: { title: "GPIO Header Map" },
        note: "Annotated hardware pinout diagram with callout tags.",
      },
      {
        id: "hvq-h1",
        split: "held-out",
        label: true,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        json: { title: "Notification Stack" },
        note: "Two stacked cards overlap vertically and clip the lower header.",
      },
      {
        id: "hvq-h2",
        split: "held-out",
        label: true,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        json: { title: "Login Form Wireframe" },
        note: "White text rendered over white card surface hides inputs.",
      },
      {
        id: "hvq-h3",
        split: "held-out",
        label: true,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
        json: { title: "Empty Dashboard" },
        note: "Broken empty render with only outer frame.",
      },
      {
        id: "hvq-h4",
        split: "held-out",
        label: false,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        json: { title: "Mobile Checkout Sheet" },
        note: "Clean phone frame mockup with crisp spacing and contrast.",
      },
      {
        id: "hvq-h5",
        split: "held-out",
        label: false,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z/C/HgAGgwJ/lK3Q6wAAAABJRU5ErkJggg==",
        json: { title: "Responsive Grid Demo", allowScripts: true },
        note: "Interactive slider showing clean grid column reflow.",
      },
      {
        id: "hvq-h6",
        split: "held-out",
        label: false,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        json: { title: "Home Rack Layout" },
        note: "Physical rack elevation drawing labeling switches and ports.",
      },
    ],
  },
  {
    id: "judge.process-outline-quality",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["process-outline"],
    question: "Does this Process Outline list vague abstract noun phrases instead of concrete actions, or describe a static category inventory with no execution order?",
    problem: "Process Outline uses vague abstract labels or a static taxonomy instead of ordered concrete actions.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "poq-t1",
        split: "tune",
        label: true,
        json: {
          steps: [
            {
              text: "Docs System Components",
              steps: [
                { text: "Text Blocks", steps: [{ text: "Paragraph" }, { text: "Heading" }] },
                { text: "Diagram Blocks", steps: [{ text: "Canvas" }, { text: "Sequence" }] },
              ],
            },
          ],
        },
        note: "Static block taxonomy with no execution flow.",
      },
      {
        id: "poq-t2",
        split: "tune",
        label: true,
        json: {
          steps: [
            {
              text: "Request Handling",
              steps: [
                { text: "Input processing" },
                { text: "Data management" },
                { text: "Output handling" },
              ],
            },
          ],
        },
        note: "Vague abstract nouns instead of concrete actor-action steps.",
      },
      {
        id: "poq-t3",
        split: "tune",
        label: true,
        json: {
          steps: [
            {
              text: "Environment Settings",
              steps: [
                { text: "Port 4820 for local daemon" },
                { text: "Port 4870 for Knowledge server" },
                { text: "Read-only mode on Syncthing mirrors" },
              ],
            },
          ],
        },
        note: "Static configuration facts better represented as a table or bullet list.",
      },
      {
        id: "poq-t4",
        split: "tune",
        label: true,
        json: {
          steps: [
            {
              text: "Publish Release",
              steps: [
                { text: "Run typecheck and changed tests" },
                { text: "Release operations and stuff" },
                { text: "Push git tag to origin" },
              ],
            },
          ],
        },
        note: "Mixed positive: vague placeholder step inside an otherwise concrete workflow.",
      },
      {
        id: "poq-t5",
        split: "tune",
        label: false,
        json: {
          steps: [
            {
              text: "Save Document",
              steps: [
                { text: "Validate Preconditions", steps: [{ text: "Compare expected hash with live disk hash" }, { text: "If stale", steps: [{ text: "Return 409 without writing" }] }] },
                { text: "Persist Atomically", steps: [{ text: "Write temp file and rename over doc.json" }, { text: "Publish change event to subscribers" }] },
              ],
            },
          ],
        },
      },
      {
        id: "poq-t6",
        split: "tune",
        label: false,
        json: {
          steps: [
            {
              text: "Commit Patch",
              steps: [
                { text: "Flush journal" },
                { text: "Bump version" },
                { text: "Clear lock" },
              ],
            },
          ],
        },
        note: "Hard negative: terse 2-word imperative action steps must pass.",
      },
      {
        id: "poq-t7",
        split: "tune",
        label: false,
        json: {
          steps: [
            {
              text: "Drain Queue",
              steps: [
                {
                  text: "While queue is non-empty",
                  steps: [
                    { text: "Pop oldest job" },
                    { text: "On failure", steps: [{ text: "Requeue with exponential backoff" }, { text: "Max 3 attempts before dead-letter", kind: "note" }] },
                  ],
                },
              ],
            },
          ],
        },
        note: "Hard negative: loop/branch outline with note leaves must pass.",
      },
      {
        id: "poq-t8",
        split: "tune",
        label: false,
        json: {
          steps: [
            {
              text: "Webhook Ingest",
              steps: [
                { text: "HMAC check over raw body" },
                { text: "Atomic journal append" },
                { text: "HTTP 202 response" },
              ],
            },
          ],
        },
        note: "Hard negative: ordered concrete workflow with concise noun-phrase steps must pass.",
      },
      {
        id: "poq-h1",
        split: "held-out",
        label: true,
        json: {
          steps: [
            {
              text: "Home Network VLANs",
              steps: [
                { text: "Trusted LAN", steps: [{ text: "MacBooks" }, { text: "Phones" }] },
                { text: "IoT VLAN", steps: [{ text: "Smart plugs" }, { text: "Cameras" }] },
              ],
            },
          ],
        },
        note: "Static network hierarchy, not a process.",
      },
      {
        id: "poq-h2",
        split: "held-out",
        label: true,
        json: {
          steps: [
            {
              text: "Billing Lifecycle",
              steps: [
                { text: "Subscription management" },
                { text: "Payment processing layer" },
                { text: "Accounting integration" },
              ],
            },
          ],
        },
        note: "Vague noun phrases with no actor or action.",
      },
      {
        id: "poq-h3",
        split: "held-out",
        label: true,
        json: {
          steps: [
            {
              text: "Supported Formats",
              steps: [
                { text: "PDF single-page export" },
                { text: "ZIP bundle of PDFs" },
                { text: "Static HTML site" },
              ],
            },
          ],
        },
        note: "Feature list disguised as a process outline.",
      },
      {
        id: "poq-h4",
        split: "held-out",
        label: true,
        json: {
          steps: [
            {
              text: "Sync Replica",
              steps: [
                { text: "Fetch default branch from GitHub" },
                { text: "Internal synchronization logic" },
                { text: "Rebuild backlinks table" },
              ],
            },
          ],
        },
        note: "Mixed positive: one vague filler step inside an ordered sync flow.",
      },
      {
        id: "poq-h5",
        split: "held-out",
        label: false,
        json: {
          steps: [
            {
              text: "Verify Webhook",
              steps: [
                { text: "Check Signature", steps: [{ text: "Compute HMAC-SHA256 over raw body" }, { text: "If mismatch", steps: [{ text: "Reply 401 and drop payload" }] }] },
                { text: "Enqueue Job", steps: [{ text: "Insert row into jobs table" }, { text: "Reply 202 accepted" }] },
              ],
            },
          ],
        },
      },
      {
        id: "poq-h6",
        split: "held-out",
        label: false,
        json: {
          steps: [
            {
              text: "Rotate Key",
              steps: [
                { text: "Generate token" },
                { text: "Update secret" },
                { text: "Revoke old" },
              ],
            },
          ],
        },
        note: "Hard negative: concise 2-word imperative steps must pass.",
      },
      {
        id: "poq-h7",
        split: "held-out",
        label: false,
        json: {
          steps: [
            {
              text: "Export Site",
              steps: [
                {
                  text: "For each page in docs tree",
                  steps: [
                    { text: "Render static HTML bundle" },
                    { text: "Copy bundle assets beside output" },
                    { text: "Skips pages matching exclude patterns", kind: "note" },
                  ],
                },
                { text: "Write search index JSON" },
              ],
            },
          ],
        },
        note: "Hard negative: loop + note outline must pass.",
      },
      {
        id: "poq-h8",
        split: "held-out",
        label: false,
        json: {
          steps: [
            {
              text: "Recover Crash",
              steps: [
                { text: "Scan Journal", steps: [{ text: "Find uncommitted temp files" }] },
                { text: "Replay or Discard", steps: [{ text: "Delete partial writes missing checksums" }] },
                { text: "Resume normal writes" },
              ],
            },
          ],
        },
      },
    ],
  },
  {
    id: "judge.interaction-surface-kind-and-examples",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["interaction-surface"],
    question: "Does any operation in this Interaction Surface mislabel its kind (marking a mutating operation as query, a pure read as action, or a regular call as event) or use placeholder or undefined variables in exampleCall instead of concrete literals?",
    problem: "One or more Interaction Surface operations have a mismatched kind or placeholder exampleCall arguments.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "iske-t1",
        split: "tune",
        label: true,
        json: {
          operations: [
            { name: "DraftLock.acquire", kind: "query", description: "Creates or renews a lock lease on disk.", exampleCall: 'DraftLock.acquire({ page: "10-intro", ttlMs: 30000 })' },
          ],
        },
        note: "Mutating acquire marked as query.",
      },
      {
        id: "iske-t2",
        split: "tune",
        label: true,
        json: {
          operations: [
            { name: "DocsStore.save", kind: "action", description: "Saves doc.json when expectedHash matches.", exampleCall: "DocsStore.save(path, doc, expectedHash)" },
          ],
        },
        note: "Undefined placeholder identifiers instead of concrete literals.",
      },
      {
        id: "iske-t3",
        split: "tune",
        label: true,
        json: {
          operations: [
            { name: "Table.rowCount", kind: "action", description: "Returns the number of rows without mutating state.", exampleCall: "Table.rowCount()" },
          ],
        },
        note: "Pure read marked as action.",
      },
      {
        id: "iske-t4",
        split: "tune",
        label: true,
        json: {
          operations: [
            { name: "Cache.get", kind: "query", description: "Looks up a cached score by content hash.", exampleCall: 'Cache.get("sha256:a1b2")' },
            { name: "Cache.evict", kind: "action", description: "Removes all entries older than maxAgeMs.", exampleCall: "Cache.evict({ maxAgeMs: ... })" },
          ],
        },
        note: "Mixed positive: one valid operation + one placeholder ellipsis call.",
      },
      {
        id: "iske-t5",
        split: "tune",
        label: false,
        json: {
          operations: [
            { name: "DraftLock.acquire", kind: "action", description: "Creates or renews a lock lease on disk.", exampleCall: 'DraftLock.acquire({ page: "10-intro", ttlMs: 30000 })' },
            { name: "DraftLock.owner", kind: "query", description: "Returns the current holder or null without mutating.", exampleCall: 'DraftLock.owner("10-intro")' },
          ],
        },
      },
      {
        id: "iske-t6",
        split: "tune",
        label: false,
        json: {
          operations: [
            {
              name: 'docPeekReducer(state, { type: "open" })',
              kind: "query",
              description: "Pure reducer transition returning the next peek state.",
              exampleCall: 'docPeekReducer({ open: false, path: null }, { type: "open", path: "10-intro" })',
            },
          ],
        },
        note: "Hard negative: pure reducer marked query with concrete literal state and call-form name must pass.",
      },
      {
        id: "iske-t7",
        split: "tune",
        label: false,
        json: {
          operations: [
            {
              name: "DocsStore.onDocChange",
              kind: "event",
              description: "Fires after doc.json writes commit to disk.",
              exampleCall: 'DocsStore.onDocChange("10-intro", (ev) => console.log(ev.path))',
            },
          ],
        },
        note: "Hard negative: event callback subscription with concrete literal path must pass.",
      },
      {
        id: "iske-t8",
        split: "tune",
        label: false,
        json: {
          operations: [
            { name: "FileTree.addEntry", kind: "action", description: "Appends one path entry and validates format.", exampleCall: 'FileTree.addEntry({ path: "src/gate.ts", note: "Runs rules" })' },
          ],
        },
      },
      {
        id: "iske-h1",
        split: "held-out",
        label: true,
        json: {
          operations: [
            { name: "Queue.pruneExpired", kind: "query", description: "Deletes expired jobs from the SQLite queue.", exampleCall: "Queue.pruneExpired({ beforeEpochMs: 1796200000000 })" },
          ],
        },
        note: "Mutating prune marked as query.",
      },
      {
        id: "iske-h2",
        split: "held-out",
        label: true,
        json: {
          operations: [
            { name: "Webhook.register", kind: "action", description: "Stores a new webhook endpoint and signing key.", exampleCall: "Webhook.register(config)" },
          ],
        },
        note: "Bare placeholder variable config instead of literal object.",
      },
      {
        id: "iske-h3",
        split: "held-out",
        label: true,
        json: {
          operations: [
            { name: "Config.setTheme", kind: "event", description: "Writes the selected theme ID to config.json and returns the saved record.", exampleCall: 'Config.setTheme("midnight")' },
          ],
        },
        note: "Synchronous write operation mislabelled as event.",
      },
      {
        id: "iske-h4",
        split: "held-out",
        label: true,
        json: {
          operations: [
            { name: "Theme.list", kind: "query", description: "Lists installed theme IDs.", exampleCall: "Theme.list()" },
            { name: "Theme.apply", kind: "query", description: "Writes the active theme ID to config.json.", exampleCall: 'Theme.apply("midnight")' },
          ],
        },
        note: "Mixed positive: valid query paired with a mutating write mislabelled as query.",
      },
      {
        id: "iske-h5",
        split: "held-out",
        label: false,
        json: {
          operations: [
            { name: "Theme.list", kind: "query", description: "Lists installed theme IDs without writing.", exampleCall: "Theme.list()" },
            { name: "Theme.apply", kind: "action", description: "Writes the active theme ID to config.json.", exampleCall: 'Theme.apply("midnight")' },
          ],
        },
      },
      {
        id: "iske-h6",
        split: "held-out",
        label: false,
        json: {
          operations: [
            { name: "Cache.invalidate", description: "Deletes the cached entry for one content hash.", exampleCall: 'Cache.invalidate("sha256:a1b2")' },
          ],
        },
        note: "Hard negative: omitted kind defaults to action, matching a mutating operation.",
      },
      {
        id: "iske-h7",
        split: "held-out",
        label: false,
        json: {
          operations: [
            { name: "AuditLog.list", kind: "query", description: "Reads paginated audit records without mutating state.", exampleCall: 'AuditLog.list({ since: "2026-12-01", limit: 20 })' },
          ],
        },
        note: "Hard negative: query with concrete filter object and literal date string.",
      },
      {
        id: "iske-h8",
        split: "held-out",
        label: false,
        json: {
          operations: [
            { name: "SessionHub.onExpired", kind: "event", description: "Emits a payload when a task exceeds its 12-hour TTL.", exampleCall: 'SessionHub.onExpired("ses_42", (ev) => console.log(ev.reason))' },
          ],
        },
      },
    ],
  },
  {
    id: "judge.sequence-visual-quality",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["sequence"],
    requiresImage: true,
    question: "Does this rendered sequence diagram PNG have functional or clarity defects that structural lints miss: wrong arrow semantics (async -> answered by a return -->, or sync > used as a reply), merged outcomes before an alt branch (such as 200 or 409), code operators in guards, generic opaque participant names, plain-word joined calls on one arrow, or redundant notes that restate arrows or hide branch conditions?",
    problem: "Rendered sequence diagram has functional arrow, branch, naming, or note clarity defects.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "svq-t1",
        split: "tune",
        label: true,
        imageFixture: "fixtures/sequence/svq-t1.png",
        note: "Merged 200 or 409 reply before alt branch plus filler ok close arrows.",
      },
      {
        id: "svq-t2",
        split: "tune",
        label: true,
        imageFixture: "fixtures/sequence/svq-t2.png",
        note: "Wrong arrow types: async -> answered by return -->, and sync > used for reply.",
      },
      {
        id: "svq-t3",
        split: "tune",
        label: true,
        imageFixture: "fixtures/sequence/svq-t3.png",
        note: "Opaque names (SvcA, Box1), code-operator guard, and note hiding a branch condition.",
      },
      {
        id: "svq-t4",
        split: "tune",
        label: false,
        imageFixture: "fixtures/sequence/svq-t4.png",
        note: "Clean 3-participant login flow with alt replies inside branches and stereotype.",
      },
      {
        id: "svq-t5",
        split: "tune",
        label: false,
        imageFixture: "fixtures/sequence/svq-t5.png",
        note: "Hard negative: 5-participant docs edit with opt fragment and one factual refusal note.",
      },
      {
        id: "svq-t6",
        split: "tune",
        label: false,
        imageFixture: "fixtures/sequence/svq-t6.png",
        note: "Hard negative: 2-participant lease renewal with self-call and loop.",
      },
      {
        id: "svq-h1",
        split: "held-out",
        label: true,
        imageFixture: "fixtures/sequence/svq-h1.png",
        note: "Mixed positive: plain-word joined calls (validate then write) and publish: prefix.",
      },
      {
        id: "svq-h2",
        split: "held-out",
        label: true,
        imageFixture: "fixtures/sequence/svq-h2.png",
        note: "Unanswered failure alt branch plus async call followed by merged 200 or 429 return.",
      },
      {
        id: "svq-h3",
        split: "held-out",
        label: true,
        imageFixture: "fixtures/sequence/svq-h3.png",
        note: "Four cluttered notes repeating every adjacent arrow without adding new facts.",
      },
      {
        id: "svq-h4",
        split: "held-out",
        label: false,
        imageFixture: "fixtures/sequence/svq-h4.png",
        note: "Clean 3-participant webhook verification with self-call, async enqueue, and alt.",
      },
      {
        id: "svq-h5",
        split: "held-out",
        label: false,
        imageFixture: "fixtures/sequence/svq-h5.png",
        note: "Hard negative: 4-participant sync write plus async fan-out and concise latency note.",
      },
      {
        id: "svq-h6",
        split: "held-out",
        label: false,
        imageFixture: "fixtures/sequence/svq-h6.png",
        note: "Hard negative: 3-participant batch sync with nested opt inside loop and self-call.",
      },
    ],
  },
  {
    id: "judge.pseudocode-fidelity-and-clarity",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["pseudocode"],
    question: "Is this pseudocode block either verbatim source-language boilerplate (imports, type signatures, try/catch blocks, class definitions that belong in a code block) or unstructured prose narration with no algorithm steps or branch structure?",
    problem: "Pseudocode block contains verbatim source boilerplate (use code) or unstructured prose narration instead of condensed algorithm steps.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "pfc-t1",
        split: "tune",
        label: true,
        text: [
          'import { readFile } from "node:fs/promises"',
          "export async function loadConfig(dir: string): Promise<Config> {",
          "  const raw: string = await readFile(dir)",
          "  return JSON.parse(raw) as Config",
          "}",
        ].join("\n"),
        note: "Verbatim TypeScript imports, async signature, and type casts belong in a code block.",
      },
      {
        id: "pfc-t2",
        split: "tune",
        label: true,
        text: "When a user opens a page, the system checks whether a lock exists and then makes sure the file is saved safely so nobody loses edits while working in parallel.",
        note: "Unstructured prose paragraph pretending to be pseudocode.",
      },
      {
        id: "pfc-t3",
        split: "tune",
        label: true,
        text: [
          "class RetryQueue(BaseQueue):",
          "  def __init__(self, max_tries: int = 3) -> None:",
          "    super().__init__()",
          "    self._max_tries = max_tries",
        ].join("\n"),
        note: "Python class boilerplate with __init__ and type annotations.",
      },
      {
        id: "pfc-t4",
        split: "tune",
        label: true,
        text: [
          "saveDocument(path, expectedHash)",
          "  read current hash from doc.json",
          "  try {",
          "    await fs.rename(tmpPath, docPath)",
          "  } catch (err: unknown) {",
          "    throw new StoreWriteError(err)",
          "  }",
        ].join("\n"),
        note: "Mixed positive: starts as clean pseudocode then drops into raw TypeScript try/catch boilerplate.",
      },
      {
        id: "pfc-t5",
        split: "tune",
        label: false,
        text: [
          "annotationLineRuns(lineCount, annotations)",
          "  for each annotation in annotations, with its index",
          "    for each line in expandLineRange(annotation.range, lineCount)",
          "      record index on line",
        ].join("\n"),
        note: "Clean plain-word algorithm with real function names and indentation.",
      },
      {
        id: "pfc-t6",
        split: "tune",
        label: false,
        text: [
          "resolveRetries(config)                          // retries.ts:44",
          "  set limit to config.maxRetries ?? 3",
          "  if limit === 0 -> return immediate failure",
          "  repeat up to limit times -> call runAttempt()",
        ].join("\n"),
        note: "Boundary hard negative: clean algorithm with stray ?? and === owned by pseudocode.code-syntax, not this judge.",
      },
      {
        id: "pfc-t7",
        split: "tune",
        label: false,
        json: { diff: true },
        text: [
          " highlightCode(code, language)",
          "   grammar = resolveLanguage(code, language)",
          "   if grammar is null -> return escaped lines",
          "-  if grammar is pseudocode -> return plain lines",
          "+  if grammar is pseudocode -> highlightPseudocode(code)",
        ].join("\n"),
        note: "Hard negative: clean diff pseudocode explaining a logic change.",
      },
      {
        id: "pfc-t8",
        split: "tune",
        label: false,
        text: [
          "saveDocument(path, expectedHash)",
          "  read current hash from doc.json",
          "  try rename tmpPath to docPath",
          "  on failure -> raise StoreWriteError",
        ].join("\n"),
        note: "Boundary hard negative: plain-word try and failure steps without source try/catch syntax.",
      },
      {
        id: "pfc-h1",
        split: "held-out",
        label: true,
        text: [
          "pub fn verify_token(header: &str, secret: &[u8]) -> Result<Claims, AuthError> {",
          "  let token = header.strip_prefix(\"Bearer \").ok_or(AuthError::Missing)?",
          "  decode::<Claims>(token, secret)",
          "}",
        ].join("\n"),
        note: "Verbatim Rust signature, borrow types, and ? operator belong in a code block.",
      },
      {
        id: "pfc-h2",
        split: "held-out",
        label: true,
        text: "First we check if the cache entry is still fresh. After that we might fetch from upstream if needed, and finally we return whatever came back to the caller.",
        note: "Conversational prose sentences with no algorithm steps or symbol names.",
      },
      {
        id: "pfc-h3",
        split: "held-out",
        label: true,
        text: [
          "export const router = createRouter()",
          "router.use(corsMiddleware)",
          "router.get(\"/health\", handleHealth)",
          "router.post(\"/docs\", handleSaveDoc)",
        ].join("\n"),
        note: "Framework wiring code rather than algorithmic pseudocode.",
      },
      {
        id: "pfc-h4",
        split: "held-out",
        label: true,
        text: [
          "evictExpired(cache, now)",
          "  for each entry in cache",
          "    if entry.expiresAt is before now -> remove entry",
          "  const stats: EvictionMetrics = await telemetry.flush<EvictionMetrics>(count)",
        ].join("\n"),
        note: "Mixed positive: clean loop followed by raw TypeScript generic await line.",
      },
      {
        id: "pfc-h5",
        split: "held-out",
        label: false,
        text: [
          "planMove(tree, fromPath, toPath)",
          "  check fromPath exists and toPath is absent",
          "  collect all descendant pages under fromPath",
          "  rewrite inbound doc links pointing at moved paths",
          "  return preview with treeHash",
        ].join("\n"),
        note: "Clean multi-step algorithm using plain action verbs.",
      },
      {
        id: "pfc-h6",
        split: "held-out",
        label: false,
        text: [
          "Check that the lock file exists on disk.",
          "If the lease timestamp is older than now -> remove the stale lock.",
          "Write a new lock with a 30-second TTL and return its token.",
        ].join("\n"),
        note: "Boundary hard negative: stepwise sentences on separate lines with clear branch structure.",
      },
      {
        id: "pfc-h7",
        split: "held-out",
        label: false,
        json: { diff: true },
        text: [
          " filterFindings(findings, baseline)",
          "   for each finding in findings",
          "-    if finding.blockId is in baseline -> mark legacy",
          "+    if semantic key matches baseline -> mark legacy",
          "     otherwise -> mark introduced",
        ].join("\n"),
        note: "Hard negative: diff pseudocode showing semantic key matching change.",
      },
      {
        id: "pfc-h8",
        split: "held-out",
        label: false,
        text: "return items[0] if items is non-empty, otherwise return null",
        note: "Boundary hard negative: concise 1-line plain-word step with stray index owned by pseudocode.code-syntax.",
      },
    ],
  },
  {
    id: "judge.image-alt-quality",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["image", "image-grid"],
    question: "Does any image alt text in this block fail to describe what the image shows by using a raw filename, an empty filler phrase like 'Image showing the UI', or a bare label copied verbatim from a heading or caption?",
    problem: "Image alt text is a filename, filler phrase, or bare label instead of a factual visual description.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "iaq-t1",
        split: "tune",
        label: true,
        json: { src: "./assets/images/shot.png", alt: "CleanShot 2026-12-03 at 7.24.34 AM@2x.png" },
        note: "Raw screenshot filename used as alt text.",
      },
      {
        id: "iaq-t2",
        split: "tune",
        label: true,
        json: { src: "./assets/images/ui.png", alt: "Image showing the screen after the update" },
        note: "Filler phrase with zero concrete visual details.",
      },
      {
        id: "iaq-t3",
        split: "tune",
        label: true,
        json: {
          columns: 2,
          images: [
            { src: "./assets/images/before.png", heading: "Before", alt: "Before" },
            { src: "./assets/images/after.png", heading: "After", alt: "After" },
          ],
        },
        note: "Bare heading words copied verbatim as alt text.",
      },
      {
        id: "iaq-t4",
        split: "tune",
        label: true,
        json: {
          columns: 2,
          images: [
            { src: "./assets/images/a.png", heading: "Draft", alt: "Workbench editor with amber unsaved badge in top bar." },
            { src: "./assets/images/b.png", heading: "Saved", alt: "IMG_4821_final.jpg" },
          ],
        },
        note: "Mixed positive: one good alt paired with one raw camera filename.",
      },
      {
        id: "iaq-t5",
        split: "tune",
        label: false,
        json: { src: "./assets/images/two-renders.svg", alt: "A doc.json box with arrows to a doc render and an agent render." },
        note: "Clean factual diagram description.",
      },
      {
        id: "iaq-t6",
        split: "tune",
        label: false,
        json: { src: "./assets/images/login-err.png", alt: "Login modal showing red invalid password banner." },
        note: "Boundary hard negative: concise 7-word factual alt text.",
      },
      {
        id: "iaq-t7",
        split: "tune",
        label: false,
        json: {
          columns: 2,
          images: [
            { src: "./assets/images/swatch-1.jpg", alt: "Crosshatch square swatch in Black at 1.00 mm pitch, 56% coverage.", caption: "1.00 mm" },
            { src: "./assets/images/swatch-2.jpg", alt: "Crosshatch square swatch in Black at 0.50 mm pitch, 82% coverage.", caption: "0.50 mm" },
          ],
        },
        note: "Hard negative: dense measurement swatch grid with concrete visual attributes.",
      },
      {
        id: "iaq-t8",
        split: "tune",
        label: false,
        json: { src: "./assets/images/repo.png", alt: "GitHub file list for gh-pages branch showing assets, data, and index.html." },
        note: "Clean UI screenshot description naming visible elements.",
      },
      {
        id: "iaq-h1",
        split: "held-out",
        label: true,
        json: { src: "./assets/images/fig3.png", alt: "fig_03_arch_v2.svg" },
        note: "Raw file stem and extension used as alt text.",
      },
      {
        id: "iaq-h2",
        split: "held-out",
        label: true,
        json: { src: "./assets/images/result.png", alt: "Picture of the new design looking much better now" },
        note: "Vague subjective filler with no visual facts.",
      },
      {
        id: "iaq-h3",
        split: "held-out",
        label: true,
        json: { src: "./assets/images/step3.png", alt: "Step 3", caption: "Step 3" },
        note: "Bare step label copied verbatim from caption.",
      },
      {
        id: "iaq-h4",
        split: "held-out",
        label: true,
        json: {
          columns: 2,
          images: [
            { src: "./assets/images/light.png", heading: "Light", alt: "Settings dialog in light theme with blue primary Save button." },
            { src: "./assets/images/dark.png", heading: "Dark", alt: "Screenshot of the dark version" },
          ],
        },
        note: "Mixed positive: one concrete panel paired with one empty filler alt.",
      },
      {
        id: "iaq-h5",
        split: "held-out",
        label: false,
        json: { src: "./assets/images/editor.png", alt: "README.md open in VS Code beside the integrated terminal running bun test." },
        note: "Hard negative: mentions a filename on screen inside a concrete visual description.",
      },
      {
        id: "iaq-h6",
        split: "held-out",
        label: false,
        json: { src: "./assets/images/rail.png", alt: "Style rail panel with font size slider set to 16px." },
        note: "Boundary hard negative: short factual UI description.",
      },
      {
        id: "iaq-h7",
        split: "held-out",
        label: false,
        json: {
          columns: 2,
          images: [
            { src: "./assets/images/v1.png", heading: "v1", alt: "Three-column table scrolling horizontally past the right margin." },
            { src: "./assets/images/v2.png", heading: "v2", alt: "Three-column table wrapping inside the 1100px lane without scrolling." },
          ],
        },
        note: "Hard negative: before/after image-grid where headings are terse (v1/v2) but alts are concrete.",
      },
      {
        id: "iaq-h8",
        split: "held-out",
        label: false,
        json: { src: "./assets/images/board.png", alt: "Four-node architecture diagram connecting Browser, Gateway, Store, and SQLite." },
        note: "Clean diagram alt naming the nodes shown.",
      },
    ],
  },
  {
    id: "judge.stack-boundary-and-detail",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["stack"],
    question: "In this stack block, does any boundary rule describe a layer's output or generic action instead of stating a restriction or required interface (excluding 1 to 2 word stub labels), OR does any node detail merely restate its node name without adding a concrete fact such as a file path, export, or runtime role?",
    problem: "A stack boundary rule states a layer output instead of a restriction or required interface, or a node detail merely restates its name.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "sbd-t1",
        split: "tune",
        label: true,
        json: {
          nodes: [
            { name: "Parser", detail: "packages/model/parse.ts · parseDoc", uses: true },
            { name: "Renderer", detail: "packages/viewer/render.tsx · renderDoc" },
          ],
          boundaries: [
            { after: "Parser", rule: "Outputs a parsed document tree and emits timing metrics to the logger." },
          ],
        },
        note: "Boundary describes what the upper layer outputs instead of a restriction or required interface.",
      },
      {
        id: "sbd-t2",
        split: "tune",
        label: true,
        json: {
          nodes: [
            { name: "Auth Service", detail: "The service responsible for authentication", uses: true },
            { name: "Session Store", detail: "SQLite table storing active bearer tokens" },
          ],
          boundaries: [
            { after: "Auth Service", rule: "Callers validate tokens only through verifySession and never query SQLite directly." },
          ],
        },
        note: "Node detail merely restates the node name 'Auth Service' with zero new facts.",
      },
      {
        id: "sbd-t3",
        split: "tune",
        label: true,
        json: {
          nodes: [
            { name: "CLI", detail: "bin/docs · serve, export, check", uses: true },
            { name: "Workbench", detail: "Workbench layer for the app", uses: true },
            { name: "Core Model", detail: "packages/docs-model · schema, lint" },
          ],
          boundaries: [
            { after: "Workbench", rule: "Core Model imports no React or DOM APIs." },
          ],
        },
        note: "Mixed positive: two concrete nodes and one good boundary, but Workbench detail restates its name.",
      },
      {
        id: "sbd-t4",
        split: "tune",
        label: true,
        json: {
          nodes: [
            { name: "Indexer", detail: "packages/docs-index · buildIndex", uses: true },
            { name: "Search UI", detail: "packages/docs-workbench · SearchModal" },
          ],
          boundaries: [
            { after: "Indexer", rule: "Walks markdown files on disk and writes JSON entries into the cache folder." },
          ],
        },
        note: "Boundary narrates layer workflow activity instead of stating a restriction or interface contract.",
      },
      {
        id: "sbd-t5",
        split: "tune",
        label: false,
        json: {
          nodes: [
            { name: "Host apps", detail: "outside the framework", uses: true, children: [{ name: "Spectre", badge: "host", detail: "apps/frontend · mounts DocsViewer" }] },
            { name: "Docs framework", detail: "packages/docs-viewer · DocBlockRenderer" },
          ],
          boundaries: [
            { after: "Host apps", rule: "Framework code never imports host-app modules." },
          ],
        },
        note: "Clean architectural stack with real restriction boundary and concrete node details.",
      },
      {
        id: "sbd-t6",
        split: "tune",
        label: false,
        json: {
          nodes: [
            { name: "Vision box", detail: "Linux, RTX 5090 GPU", uses: "gaze rays" },
            { name: "Mac", detail: "M2 Max, macOS · AX tree snapper" },
          ],
          boundaries: [
            { after: "Vision box", rule: "Camera frames never leave the box." },
          ],
        },
        note: "Hard negative: terse 6-word boundary rule that still states a clear hardware restriction.",
      },
      {
        id: "sbd-t7",
        split: "tune",
        label: false,
        json: {
          nodes: [
            {
              name: "Clients",
              columns: 2,
              uses: "one endpoint",
              children: [
                { name: "Claude Code", detail: "CLI and Desktop" },
                { name: "T3 Code", detail: "Agent SDK client" },
              ],
            },
            { name: "Wrapper", detail: "Token Gateway, one Bun process" },
          ],
          boundaries: [
            { after: "Clients", rule: "Clients reach CPA only through the wrapper, which holds every instance key." },
          ],
        },
        note: "Hard negative: container node omits detail (valid) and boundary states a required interface.",
      },
      {
        id: "sbd-t8",
        split: "tune",
        label: false,
        json: {
          nodes: [
            { name: "Write Tool", detail: "packages/docs-mcp/src/tools.ts · apply", uses: true },
            { name: "Docs Store", detail: "packages/docs-server/src/store.ts · applyDocOps" },
          ],
          boundaries: [
            { after: "Write Tool", rule: "Lexical checks" },
          ],
        },
        note: "Overlap hard negative: 2-word stub boundary is owned by stack.vague-boundary-rule, not this judge.",
      },
      {
        id: "sbd-h1",
        split: "held-out",
        label: true,
        json: {
          nodes: [
            { name: "API Gateway", detail: "routes /v1/* over HTTPS", uses: true },
            { name: "Worker Pool", detail: "Bun workers running batch jobs" },
          ],
          boundaries: [
            { after: "API Gateway", rule: "Returns HTTP 200 JSON responses with request IDs to the client." },
          ],
        },
        note: "Boundary describes response output format instead of a boundary restriction or required interface.",
      },
      {
        id: "sbd-h2",
        split: "held-out",
        label: true,
        json: {
          nodes: [
            { name: "Cache Layer", detail: "Handles caching for the cache layer", uses: true },
            { name: "Origin DB", detail: "Postgres primary in us-west" },
          ],
          boundaries: [
            { after: "Cache Layer", rule: "Origin DB accepts reads only from Cache Layer on miss." },
          ],
        },
        note: "Tautological detail on Cache Layer adds no file, export, or runtime fact.",
      },
      {
        id: "sbd-h3",
        split: "held-out",
        label: true,
        json: {
          nodes: [
            { name: "00-foundation", detail: "Core system intent and invariants", uses: "anchors" },
            { name: "10-system-design", detail: "System design documents", uses: "governs" },
            { name: "30-implementation", detail: "Code mappings to packages/docs-*" },
          ],
          boundaries: [
            { after: "10-system-design", rule: "Never links down to implementation files or embeds code snippets." },
          ],
        },
        note: "Mixed positive: 10-system-design detail merely repeats its heading name.",
      },
      {
        id: "sbd-h4",
        split: "held-out",
        label: true,
        json: {
          nodes: [
            { name: "Telemetry Collector", detail: "packages/telemetry · ingestSpan", uses: true },
            { name: "Parquet Sink", detail: "writes hourly files to S3" },
          ],
          boundaries: [
            { after: "Telemetry Collector", rule: "Batches spans every five seconds and compresses them with zstd." },
          ],
        },
        note: "Boundary describes internal batching output behavior rather than a cross-layer restriction.",
      },
      {
        id: "sbd-h5",
        split: "held-out",
        label: false,
        json: {
          nodes: [
            { name: "Surfaces", detail: "Workbench, MCP tools, and CLI over one state", uses: true },
            { name: "Write Authority", detail: "packages/docs-server · atomic writes and recovery" },
          ],
          boundaries: [
            { after: "Surfaces", rule: "Surfaces never edit raw JSON on disk. Every write passes through a typed op." },
          ],
        },
        note: "Clean stack with strict write-authority restriction and concrete details.",
      },
      {
        id: "sbd-h6",
        split: "held-out",
        label: false,
        json: {
          nodes: [
            { name: "Plan mode", badge: "read-only", detail: "research and edit plans only", uses: true },
            { name: "Default mode", badge: "rw", detail: "workspace edits and shell commands" },
          ],
          boundaries: [
            { after: "Plan mode", rule: "Plan never escalates to default without user approval." },
          ],
        },
        note: "Hard negative: concise real mode-boundary rule with concrete details.",
      },
      {
        id: "sbd-h7",
        split: "held-out",
        label: false,
        json: {
          nodes: [
            { name: "Pure Model", badge: "stateless", detail: "@codecaine-ai/docs-model · schema, lint, diff", uses: true },
            { name: "Runtime Store", badge: "stateful", detail: "@codecaine-ai/docs-server · bundle IO, locks" },
          ],
          boundaries: [
            { after: "Pure Model", rule: "Data enters the store only through validated DocOp batches." },
          ],
        },
        note: "Hard negative: required-interface phrasing ('enters only through...') is a valid boundary rule.",
      },
      {
        id: "sbd-h8",
        split: "held-out",
        label: false,
        json: {
          nodes: [
            { name: "MCP Handler", detail: "packages/docs-mcp/src/tools.ts · registerTools", uses: true },
            { name: "Gate Engine", detail: "packages/docs-mcp/src/gate.ts · runWriteGate" },
          ],
          boundaries: [
            { after: "MCP Handler", rule: "Auth gate" },
          ],
        },
        note: "Overlap hard negative: 2-word boundary stub belongs to stack.vague-boundary-rule.",
      },
    ],
  },
  {
    id: "judge.shape-in-prose",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["paragraph", "list-item"],
    question: `Does this prose block (or its surrounding sibling bullet run) spell out a clear structured shape that belongs in a typed block from the block-choice map (${formatShapeInProseCatalog()}) rather than short orientation prose or a plain list of facts?`,
    problem: `Prose or sibling bullets spell out a structured shape that belongs in a typed block from the block-choice map (${formatTypedBlockList()}).`,
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      {
        id: "sip-t1",
        split: "tune",
        label: true,
        text: "id (string, required): unique session identifier.\n\nBefore:\nSessionRecord fields:\n\nAfter:\ntitle (string, required): human-readable title.\nphase (enum): align, plan, run, review, document, or done.\nexpectedVersion (string): optimistic concurrency token.",
        note: "Sibling bullet run spelling out schema fields that belong in a state-shape block.",
      },
      {
        id: "sip-t2",
        split: "tune",
        label: true,
        text: "POST /api/docs accepts path and title and returns { hash, id }; DELETE /api/docs accepts path and expectedHash and returns { deleted: true }; GET /api/docs accepts path and returns the full DocDocument.",
        note: "API operations with parameters and return shapes crammed into prose instead of interaction-surface.",
      },
      {
        id: "sip-t3",
        split: "tune",
        label: true,
        text: "The client sends POST /save to the gateway, the gateway calls validateDoc on the server, the server writes a temp file and renames it on disk, then returns 200 OK to the gateway which forwards the new hash to the client, or returns 409 Conflict if the hash is stale.",
        note: "Multi-participant request/response/error flow written in prose instead of a sequence block.",
      },
      {
        id: "sip-t4",
        split: "tune",
        label: true,
        text: "The Orchestrator dispatches jobs to the Worker Pool over gRPC, the Worker Pool reads templates from the Asset Store and streams logs to the Telemetry Collector, and the Web UI subscribes to both the Orchestrator and Telemetry Collector.",
        note: "System architecture graph with cross-cutting connections belongs in a canvas block.",
      },
      {
        id: "sip-t5",
        split: "tune",
        label: false,
        text: "The write gate runs deterministic rules on every save and returns blocking issues in the envelope.",
        note: "Clean 1-sentence orientation lead before a typed block.",
      },
      {
        id: "sip-t6",
        split: "tune",
        label: false,
        text: "Run make link once in a fresh worktree before running typecheck or Bun tests.",
        note: "Hard negative: concise human instruction belongs in prose or a numbered list, not process-outline.",
      },
      {
        id: "sip-t7",
        split: "tune",
        label: false,
        text: "Keep packages/docs-model pure with no React, DOM, or filesystem imports so browser and server bundles share one model.",
        note: "Hard negative: single path mention stating a design constraint does not need a file-tree or stack.",
      },
      {
        id: "sip-t8",
        split: "tune",
        label: false,
        text: "Three consecutive writes that fail the same check suppress the issue from write replies.\n\nBefore:\nRules run deterministically on every write.\n\nAfter:\nSuppressed issues remain visible in docs_check.advisory.",
        note: "Hard negative: sibling bullet run listing 3 plain behavioral facts belongs in a bullet list.",
      },
      {
        id: "sip-h1",
        split: "held-out",
        label: true,
        text: "packages/docs-model owns pure schemas and lints.\n\nAfter:\npackages/docs-server owns bundle IO and judge checks.\npackages/docs-viewer owns React renderers.\npackages/docs-workbench owns the web app.\npackages/docs-mcp owns agent tools.",
        note: "Sibling bullet run listing directory ownership belongs in a file-tree block.",
      },
      {
        id: "sip-h2",
        split: "held-out",
        label: true,
        text: "Compare the three providers: claudeAgent runs claude-opus-5-5 at medium effort for $15/M; codex runs gpt-6.2-sol on priority tier for $10/M; antigravity_tg runs gemini-4-neon at high thought_level for $8/M.",
        note: "Repeated uniform row/column comparison belongs in a structured-table block.",
      },
      {
        id: "sip-h3",
        split: "held-out",
        label: true,
        text: "SessionPage renders StatusBlock, PhaseTree, and ReadingColumn, and inside ReadingColumn when view.kind is plan it renders PlanView, otherwise it renders CheckpointView with DiffPanel and ReviewRail.",
        note: "UI render hierarchy with conditional branch belongs in a component-tree block.",
      },
      {
        id: "sip-h4",
        split: "held-out",
        label: true,
        text: "At the top sits Host Apps which never import internal store files, below that sits Docs Workbench which only talks to Docs Server through typed APIs, and at the bottom sits Docs Model which never imports React or DOM libraries.",
        note: "Vertical architectural layers with explicit boundary rules belong in a stack block.",
      },
      {
        id: "sip-h5",
        split: "held-out",
        label: false,
        text: "The table below compares each check engine by latency, determinism, and failure mode.",
        note: "Clean 1-sentence orientation lead introducing a structured-table.",
      },
      {
        id: "sip-h6",
        split: "held-out",
        label: false,
        text: "Call docs_begin once per edit task to receive a task_id and the Layer 1 XML authoring guide.",
        note: "Single tool call fact does not warrant an interaction-surface block.",
      },
      {
        id: "sip-h7",
        split: "held-out",
        label: false,
        text: "Click Style in the top bar to open the theme panel and adjust font size or color tokens.",
        note: "Hard negative: brief UI interaction step belongs in prose or an ordered list, not component-tree.",
      },
      {
        id: "sip-h8",
        split: "held-out",
        label: false,
        text: "Legacy pages keep their existing findings advisory until an agent edits the affected block.",
        note: "Plain conceptual rule with no structured shape.",
      },
    ],
  },
];
