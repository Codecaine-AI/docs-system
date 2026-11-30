---
covers: How to create new documentation — the production workflow for new features and components.
concepts: [produce, create, new-feature, scaffold, interview, write, annotate]
---

# Produce: Creating New Documentation

Create documentation for new features, components, or projects. Read existing docs with `docs render` or `docs grep`. Follow the `workflow` topic from `docs_guidance` to create and edit pages with Docs System MCP.

---

## The Production Workflow

```
Scaffold (structure) → Interview (extract) → Write (generate) → Annotate (embed)
```

Interview and Write are layer-aware — they produce different output per target layer (Foundation, Design, Implementation).

### Step 1: Scaffold (if needed)

- Use `docs_create` to create each missing page bundle when you know its path and title. Follow the host corpus structure and numbering standards.

### Step 2: Interview

- **Load by layer:**
  - Foundation (intent/vision): `../30-workflows/30-interview-foundation.md`
  - Design (system architecture): `../30-workflows/35-interview-design.md`
  - Implementation (code specifics): `../30-workflows/40-interview-codebase.md`
- **Output:** Interview notes in `docs/.drafts/`, ready for Write.

### Step 3: Write

- Follow the `workflow` and `style` topics from `docs_guidance`. Write the section and concept pages through the Docs System authoring tools.
- **When:** After an interview, after implementing a feature (with implementation notes), or when knowledge needs formalizing.
- **Output:** L2 (section overview) and L3 (concept) docs.

### Step 4: Annotate

- Follow the host corpus standard at `docs/10-system-design/10-doc-standards/50-in-code-docs` for source headers and docstrings.
- **When:** New code files lack headers, functions lack docstrings, after L2/L3 docs establish context.
- **Output:** Source files with L4 headers and L5 docstrings.

## Workflow Selection

| Scenario | Steps |
|----------|-------|
| New project with a registered docs root | Scaffold → Interview (foundation) → Write |
| New system behavior or data flow | Interview (design) → Write (design) |
| New feature area | Scaffold → Interview (codebase) → Write → Annotate |
| New files in existing area | Annotate only |
| Missing architectural docs | Interview (design or codebase) → Write |
| After implementing a feature | Write (with implementation notes) → Annotate |

## Quality Checklist

- [ ] L2 overview exists for the section and links every L3 doc
- [ ] L3 docs cover the key concepts, one per doc
- [ ] L4 headers exist in all source files; L5 docstrings on public functions
- [ ] Every doc has a specific title and opening paragraph
- [ ] Code references link docs to implementation
- [ ] `docs links check` passes
