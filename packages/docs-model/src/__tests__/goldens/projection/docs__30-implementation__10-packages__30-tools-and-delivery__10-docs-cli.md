This terminal CLI exposes the corpus to people, scripts, and agents as one command dialect. Source lives in packages/docs-cli and runs through `bun run docs <command>`.

## Governed By

Two design pages govern the agent text output and layout measurement behavior of the CLI.

- Translation Layer defines the rendered Markdown surface that `render` and `grep` print.

- Text Measurement governs HarfBuzz loading for linting commands.

## Decisions

### Single Command Dialect

Ten commands live in packages/docs-cli/src/index.ts. Keeping one binary prevents scripts and agent skills from drifting across separate tools.

| Command | Purpose |
| --- | --- |
| `render <path>` | Print the Markdown projection of one page bundle. |
| `grep <term> [prefix]` | Search rendered corpus text across matching paths. |
| `backlinks rescan` | Rebuild the derived SQLite backlinks database from bundles. |
| `links check` | Report stale page or source references and exit non-zero on error. |
| `audit [docsRoot]` | Validate tree health, block lints, and text-measure backend status. |
| `style lint|sweep|report|stage` | Run prose-style sweeps and stage review proposals through docs-style. |
| `migrate [repoRoot]` | Convert Markdown or MDX twins into doc.json bundles safely. |
| `serve [options]` | Connect to the central Docs service or start a standalone workbench. |
| `export --out <dir>` | Build a static HTML site from one docs root. |
| `code-theme <action>` | Import, list, activate, or inspect stored code syntax themes. |

### Thin Leaf Package and Explicit Side Effects

The CLI sits at the top of the workspace graph and imports `docs-model`, `docs-index`, `docs-style`, and `docs-workbench`. No other package imports `docs-cli`.

- Read commands (`render`, `grep`, `audit`) never write to disk. `links check` refreshes `<docsRoot>/.index/backlinks.db` without changing `doc.json` files.

- Commands that write disk state name that action explicitly in their verb, such as `rescan`, `migrate`, or `export`.

- `serve` forwards to the installed Docs service unless you pass `--standalone`, and binds loopback unless `--host` is set.

### Non-Destructive Migration and Exact Text Measurement

Migration under packages/docs-cli/src/migrate writes `doc.json` bundles beside existing Markdown sources without deleting them. Two safeguards protect migration and linting runs.

- To delete Markdown twins, you must pass both `--retire-twins` and `--yes-delete-markdown`, unless `--dry-run` previews the plan.

- Commands in `LINTING_COMMANDS` (`audit`, `style`, `serve`, `export`, `migrate`) load HarfBuzz before dispatch.

- If HarfBuzz fails to load, the CLI prints one warning on stderr and audit.ts reports the approximate backend.
