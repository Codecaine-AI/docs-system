Typography assigns font families by reading role: body, heading, code, and numeric. Stock defaults set body and headings in Inter and code in IBM Plex Mono, the two families the workbench bundles. Shared reading metrics control size, line height, and tracking for the document column. Theme loading details live in Theming: Overview.

## Structure

Four CSS tokens bind each reading role, and three metrics control prose rhythm.

| Reading role | Token | Default theme | Stylesheet default |
| --- | --- | --- | --- |
| Body | --font-tx02 | Inter | Inter |
| Heading | --font-display + --style-heading-font | Inter | Inter |
| Code | --docs-font-code | IBM Plex Mono | IBM Plex Mono |
| Numeric | --docs-font-numeric | Body font | Body font |

| Reading metric | Stock Default | Repo Default | Style Rail Range |
| --- | --- | --- | --- |
| Font size | 18px | 18px | 12 to 28px (0.5px step) |
| Line height | 1.5 (27px pitch) | 1.45 (about 26px pitch) | 1.1 to 2.1 (0.05 step) |
| Letter spacing | 0em | 0em | -0.02 to 0.08em (0.005em step) |

## Role Rules

Every surface reads its font from a role token rather than picking a local font family.

- **Body**

  - Paragraphs and the main reading surface use the body token.

- **Heading**

  - Document titles and headings share the heading role.

- **Code**

  - Code blocks, inline code, and keyboard labels share the code token.

- **Numeric**

  - List markers and ordered counters use the numeric token, which inherits body by default.

The style rail exposes all four family roles plus font size, line height, and letter spacing. A theme manifest can supply any CSS stack for each role.

## Font Sources

The workbench bundles Inter 3.19 and IBM Plex Mono 2.5 through `@codecaine-ai/design-system/fonts.css` imported by `index.css`. Those faces match the layout lint metrics in `@codecaine-ai/text-measure`. `main.ts` calls `loadDocsFonts()` from `docs-fonts.ts` at startup without blocking the first render.

Each reading role takes its family from the first of three sources that sets it:

1. A style-rail pick wins when it differs from the rail's stock choice, because the rail sets the role's token inline on the page.

2. The active theme's `fonts` block comes next. The Default theme sets Inter and IBM Plex Mono there.

3. The `:root` defaults in `read-surface.css` come last. They set Inter for prose and IBM Plex Mono for code when a theme omits `fonts`.

Stock stacks resolve to `Inter, ui-sans-serif, system-ui, sans-serif` and `"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`. Serif and Mono use host stacks, and saved Fira Code values map to IBM Plex Mono.

> **Boundary** — Layout lints measure exact widths only when pages paint the bundled Inter and IBM Plex Mono faces. Custom font picks paint as configured, so layout findings become approximate, as detailed in Text Measurement.

## Reference Book

Reading defaults adapt the proportions of *Building a Second Brain* by Tiago Forte (US Letter PDF, 612 by 792pt). The workbench sets 18px Inter at 1.5 stock line height (1.45 in `themes/default`). That yields a 26 to 27px line pitch across about 79 characters per line.

| Metric | Reference Book | Workbench |
| --- | --- | --- |
| Body face | EB Garamond | Inter |
| Font size | 15pt (20px) | `18px` |
| Leading | 19.5pt (26px, 1.3 ratio) | `1.5` stock (27px), `1.45` repo default (26px) |
| Measure | About 80 characters (624px) | `60ch` (675px), about 79 characters |
| Headings | Roboto Medium, 17pt (23px) | Inter |
| Paragraph rhythm | No vertical gap, 18pt indent, justified | 0.75rem vertical gap, no indent, left-aligned |

Inter's `0` is 0.625em wide, so `1ch` at 18px equals 11.25px and a `60ch` lane is 675px. Setting the lane in `ch` keeps roughly 79 Inter characters per line as font size scales. The width control spans 40ch to 140ch.

> **Limitation: Paragraph metrics are hard-coded** — Paragraph spacing, first-line indent, and alignment are not theme settings. `PARAGRAPH_CLASSES` applies `my-3` to every paragraph, so paragraphs keep 0.75rem above and below and stay left-aligned.

Two choices keep long-form reading steady across themes.

## Design Rationale

- **Reading roles are explicit seams**

  - A theme can separate code or numerals without changing prose, headings, or individual components.

- **Metrics follow a book that reads well**

  - Stock metrics preserve comfortable long-session reading proportions across every project that uses the Global theme.

  - An 18px size with 1.45 to 1.5 line height matches the book's 26 to 27px baseline pitch.

  - The measure is set in `ch`, so a line keeps about 79 Inter characters when the font size changes.
