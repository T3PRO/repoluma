# RepoLuma

Explore a whole repository — from a local folder or any Git URL — and every document in it, in one window: a holographic folder map, a constellation skill tree, a 3D code city, a git timeline, insights, **DOCS** (Markdown, PDF, Word, Excel, CSV and text analyzers in tabs) and **MODELS** (Django, SQLAlchemy and SQLModel models, SQL tables and Alembic migrations, with every field and relation). **Single files work without a repository**: open or drop a SQL file, a database, a document, a data file or a code file. An optional **AI assistant** uses the AI tool you choose from those installed on your computer; it is off until you turn it on.

RepoLuma was called **RepoAtlas** in 0.5 and **mdgraph** before that. Settings, AI settings, answers and downloaded repositories move over on the first start, and the `repoatlas` and `mdgraph` commands still work.

Start it with `repoluma` (start screen), `repoluma <folder>` or `repoluma <git url>` for a repository, or `repoluma <files>` for files. Add `--window` to open documents in their own window.

## Download and run

The [latest GitHub release](https://github.com/T3PRO/repoluma/releases/latest) has Linux
x86-64 (amd64) downloads. Git is needed for repository history and remote clones. The document
viewer and schema analyzers work without an AI account.

**Portable AppImage.** Download `RepoLuma.AppImage`, open a terminal in the download folder,
and run:

```sh
chmod +x RepoLuma.AppImage
./RepoLuma.AppImage
```

If FUSE is unavailable, run `./RepoLuma.AppImage --appimage-extract-and-run`.
See the [AppImage FUSE guide](https://docs.appimage.org/user-guide/troubleshooting/fuse.html)
for your distribution.

**Debian or Ubuntu.** Download `repoluma_*_amd64.deb` and run the following from its folder.
Use the exact downloaded filename if that folder contains more than one version.

```sh
sudo apt install ./repoluma_*_amd64.deb
repoluma
```

The package adds a **RepoLuma** entry to the desktop menu. Use `repoluma /path/to/repo`
to open a local repository, or `repoluma --window /path/to/document.pdf` for a separate
document window. The AppImage takes the same arguments.

To verify a download, save `SHA256SUMS.txt` next to it and run
`sha256sum --check --ignore-missing SHA256SUMS.txt`. Use the **Source code** archive on
the release page if you want a copy of the code without cloning it.

Try `examples/sample.md` for a guided first look. PostgreSQL custom-format dumps need
`pg_restore`, and older Word formats use LibreOffice Writer when installed.

## Open or drop files

**OPEN FILE** (top bar, start screen, `O` or `Ctrl+Alt+O`) is one selector for every file, from anywhere on the computer; choose several at once with `Ctrl` or `Shift`. Or **drag files or folders from the file manager onto the window**: a drop works on every view and tab. The field on the start screen takes a file path too, and the file manager offers RepoLuma under **Open With**. RepoLuma looks at what a file holds and shows it in the right place:

| File | Opens as |
| --- | --- |
| SQL with tables (`.sql`, `.ddl`, `.psql`, …), SQLite databases, PostgreSQL custom-format dumps (needs `pg_restore`), Python files with Django, SQLAlchemy or SQLModel models | tables and relations in **MODELS** |
| Markdown, PDF, Word, Excel, CSV, text and logs | the document analyzer, in a **DOCS** tab |
| SQL without tables (queries, inserts), JSON, YAML, TOML, INI, XML, Dockerfile, source code and any other text | a map of its parts in a **DOCS** tab, with the source in colours and the line numbers of the file |
| A folder | the repository analysis |

- **Several SQL files** opened together are drawn as one schema. Files opened later are shown alone, and the earlier ones stay in the **SQL FILES** list: tick the ones to draw, **ONLY** for one, **×** to take a file off the list.
- **With a repository open**, an opened SQL file joins the list, and **BOTH** compares it with the models of the repository.
- **Changes on disk** are read again by themselves; the diagram keeps its place.
- **Large dumps** (tested with 4.4 GB) are read without their rows: tables, keys and indexes are shown, and line numbers stay those of the file. The map of a `pg_dump` or `mysqldump` file groups its objects: tables, data, keys, indexes.
- Archives, pictures and other binary files are refused with the reason. Files are only read, never changed or run. Code and data files are never sent to the AI by themselves, because they may hold passwords.

## One window for code and documents

- **Views:** `1` Map · `2` Skill tree · `3` City · `4` Timeline · `5` Insights · `6` DOCS · `7` MODELS. Numbers next to DOCS and MODELS count what the repository holds.
- **DOCS** starts with a library of every document in the repository (search, filter by format, saved progress per document). Open one and it becomes a tab with the full document analyzer: map, skill tree, 3D, reader, questions and decisions. Up to five tabs stay loaded; hidden tabs are paused. **Open file** adds files from anywhere. The file inspector's **Analyze doc** or **Map** opens the file it shows.
- **Detach ⧉** moves a tab into its own window, keeping the view and the open section. That window's **Dock ⇲** puts it back as a tab. Both show the same document session, so answers stay in sync.
- Settings and themes apply at once in every window and tab.

## Document analyzers

Every format becomes the same tree of sections, so the map, skill tree, 3D view, reader, AI questions and decisions report work for all of them. The file itself is never changed; answers live under `~/.local/share/repoluma`.

- **Markdown** — one node per heading, as before.
- **PDF** — sections from the bookmarks (outline); without bookmarks, from heading font sizes or numbered headings; otherwise one section per page. Running headers, footers and page numbers are removed, paragraphs and lists are rebuilt and hyphenated words rejoined. The reader's **Pages** tab draws the real pages of a section. Scanned PDFs without text open page by page.
- **Word** (`.docx`; `.doc`, `.odt` and `.rtf` through LibreOffice when it is installed) — sections from Word's heading styles, with tables, lists and images in the reader, and **review comments** shown with their section (author, date, text).
- **Excel** (`.xlsx`, `.xlsm`, `.xls`, `.ods`) and **CSV/TSV** — workbook → sheets → tables (several tables on one sheet are found at blank rows, with their titles) → columns. Each column gets a profile: type, filled and empty values, distinct values, statistics, distribution, most common values, outliers, mixed types, inconsistent spellings and **possible personal data** (emails, phone numbers, card numbers, PAN, Aadhaar-like numbers). Tables get a 15–100 quality score with reasons, and a data grid that scrolls through 200,000 rows, sorts by a column and filters. Relations are found in the data itself: columns whose values match a key in another sheet, formulas that read other sheets, and numbers that rise and fall together. CSV files are read with their encoding and delimiter detected.
- **Text** (`.txt`, `.log`, `.rst`, `.adoc`, `.org`) — headings in every common plain-text style: Markdown, AsciiDoc, Org, underlined (RST/setext), numbered (`2.1 Scope`), ALL-CAPS and `Label:` lines; text without headings is split into parts. **Log files** are grouped by level and by message pattern, with counts, first and last lines and examples.

With the AI assistant on, **Analyze** adds a summary, questions and related sections to every section (see below). The AI knows the format; for data it asks about meaning, quality, keys and personal data. Very long documents are shortened fairly to fit the tool.

## AI assistant (optional)

The AI is **off when RepoLuma starts for the first time**, and RepoLuma then sends nothing to any AI. Turn it on in **Settings › AI assistant** (the **AI** button in the top bar, `Ctrl+,`, or the command palette). RepoLuma looks for the AI tools that are installed and signed in on this computer:

| Tool | Command | Notes |
| --- | --- | --- |
| Claude Code | `claude` | Models Fable, Opus, Sonnet (the default, as before), Haiku; effort low to max |
| Codex | `codex` | Models from Codex's own list; effort per model (medium by default) |
| Antigravity | `agy` | Models from `agy models`; runs in plan mode in its sandbox |
| Gemini CLI | `gemini` | Models Gemini 2.5 Pro, Flash and Flash-Lite |
| Ollama | `ollama` | Models on this computer: private and offline, but slow (minutes) |
| Jev | `jev` | Rates sections (clear, open, risk) but does not write; needs `jev auth set` |

When more than one is found, you choose the tool, then its **model** (or type any model name with **Other…**) and its **effort**. **Test connection** sends a tiny request and shows the answer time. **Analyze documents automatically** analyzes a document the first time it opens (not code and data files; those only when you press **Analyze**). Each tool runs read-only: an empty working folder, the material on stdin, tools and commands off, plan or read-only sandbox modes where the tool has them. RepoLuma never stores keys; it uses your own sign-in.

The AI does the same jobs whichever tool you choose, and every prompt tells it what RepoLuma is and where its answer appears:

- **Documents:** a summary, 0–6 questions (gap, decision, risk, clarify) and a status per section, plus relations between sections. The top bar shows which AI is working, with **Stop**; the sidebar shows which AI analyzed the document and when.
- **Files and folders:** **Explain** in the file inspector writes a brief: purpose, how it works, how it connects, what to watch, questions to ask.
- **Data models:** **Explain** in the MODELS inspector says what a model stores, how its relations and deletes behave, and what is risky in its keys, nulls and indexes, including differences between Django and SQL.

Briefs are kept for the session, per item and per tool. `REPOLUMA_AI_TOOLS=claude,codex` limits the tools RepoLuma looks for; `REPOLUMA_CLAUDE`, `REPOLUMA_CODEX`, `REPOLUMA_AGY`, `REPOLUMA_GEMINI`, `REPOLUMA_OLLAMA` and `REPOLUMA_JEV` point at a specific program. The last answer that was not in the expected shape is kept in `~/.cache/repoluma/last-ai-answer.txt`.

## Data models (MODELS)

RepoLuma reads **DB models** — Django (`models.py` files, `models/` packages and other files that subclass `models.Model`) and, for FastAPI and Flask projects, SQLAlchemy and SQLModel (declarative classes with `Mapped`/`mapped_column` or `Column`, mixins, `__table_args__`, relationships and association tables, SQLModel `table=True` classes, Core `Table(...)` objects) — and **SQL schemas**: `.sql` dumps, schema files and migrations (applied in migration order; PostgreSQL including `pg_dump` output, MySQL, SQLite and SQL Server) and **Alembic migrations** (`versions/*.py`, replayed in `down_revision` order: `create_table`, `add_column`, `alter_column`, `batch_alter_table`, indexes, keys, `rename_table`, `execute` — also inside loops over constant lists and helper functions). Nothing is run; models that are only made when the code runs (`type(...)`) are not shown, and a note says so.

- **Source switch: DB MODELS · SQL · BOTH.** Both shows them side by side: selecting a model also selects its table, and differences are marked on the cards (a field without a column, a column without a field, other types, lengths or nullability). The sidebar lists the models that drifted; its gauge shows how much is in sync.
- **Every field:** type, column and database type, primary keys, foreign keys with their target, unique, null, defaults, choices (also from `TextChoices` classes and constants), help text and SQL comments. Inherited fields from abstract models and from Django's `AbstractUser`, implicit `id` keys, many-to-many join tables, proxy and multi-table inheritance, and Django's own models (users, groups, permissions, content types) are all shown.
- **Choosing and checking SQL files:** **SQL FILES** in the MODELS bar lists every `.sql` file of the folder and every file you opened or dropped. Tick the ones to draw (or **ONLY** for one file) and press **CHECK**. The inspector lists what was found, with file and line: unclosed brackets, strings and comments, a comma before a closing bracket, unknown statements, a possibly missing semicolon, tables or columns defined twice, tables without a primary key, and foreign keys that point at something missing, not unique or of another type. A row opens the file at that line. These checks read the files; they do not run the SQL, so a database can still reject it.
- **The diagram:** apps (or schemas) as regions with their name on a tab; inside a large app, **modules** — models that are linked mostly to each other, found automatically and named after their main model (for example `OrderItem · 8 models`); each model a card with its fields, the key first, then its relations, its own fields and, dimmed, the fields it inherits. Relations run from the field's row to the key's row, with crow's-foot ends (many, one, optional), dashed when they may be empty; lines into the same key **join into one trunk** before they enter the card. Abstract parents (`extends`) show when you hover a model. Data particles flow along the relations of the focused model. Hover for details, drag cards to arrange them, pan with inertia.
- **Zoom levels:** far out, the apps and their modules with titles, model names where there is room, and one beam between two apps with the number of relations; in the middle, compact cards with their names and every relation line; close up, every field with its type. **Detail:** names, keys only or all fields.
- **Orbit** (double-click a card or ORBIT): the model in the middle, its direct relations on a ring, theirs on an outer ring.
- **Path** (Shift-click a second model): the chain of relations between two models, with the Django lookup (`a__b__c`) and the SQL joins.
- **Table search** (SEARCH TABLES in the bar, `Ctrl+F`): suggestions from the tables in the diagram while you type, by model name or table name (`order item`, `order_item` and `OrderItem` find the same table), the matched letters marked; `↑` `↓` and `Enter` or a click choose one. The diagram flies to it and highlights it: in focus with its relations, a gold frame that pings three times, a ring on the minimap. A table of a hidden app shows its app again; in BOTH the matching model or table on the other side is highlighted too. A click in the diagram or `Esc` lets go.
- **Inspector:** fields, what the model points at and what points at it (with reverse names), Meta (ordering, unique together, indexes, constraints), managers, properties and methods, a link to the source line, the model as approximate SQL — or a table as a Django model — and **Explain** with the AI assistant.
- **Export:** the diagram as PNG, a Mermaid ER diagram, DBML, SQL from the DB models, and DB models (Django code) from the SQL tables (like `inspectdb`).

## Repository views

Paste a URL (`https://github.com/owner/repo`, a GitHub or GitLab link to a branch or folder such as `…/tree/main/src`, `git@host:team/app.git`) or choose a folder; a sub-folder of a repository is analyzed on its own, with its own history.

- **Download.** Remote repositories are cloned once into `~/.cache/repoluma/repos` as a partial clone (history and folders first, file contents only when needed) with live progress, and fetched again on the next open or **Refresh**. Private repositories use your normal git credentials and SSH keys; git never prompts.
- **Map, Skill tree, City.** Folders and files on the holo map; each top-level folder as a constellation (skill level = module health); a 3D code city where districts are folders, building height is lines of code and files with **high change risk** carry red beacons. **Color** switches between activity, change risk, code age, ownership and language.
- **Change risk** means a file that is both large and changed often: the most likely place for bugs and the best place to refactor.
- **Timeline, Insights, Inspector, Search, Explain, Export** — commit graph, versions, branches, health, coupling, knowledge silos, people, tech stack, blame, diffs, version compare, code search, AI briefs for files and folders, and a repository report.

Nothing in a repository is executed, git runs without prompts, hooks or `ext::` transports, every path and revision from the window is checked before it reaches git, and symlinks are never followed.

## Settings

Open with the gear button or `Ctrl+,`. Two pages: **Appearance** and **AI assistant**. Appearance has interface and reading fonts (JetBrains Mono by default, all bundled), text sizes, **themes** (Arc Reactor, Hot Rod, Frost, Stealth, Emerald, Nebula, Crimson, White, Light, Silver, Paper, or Auto), effects (Full, Light, Off; "reduce motion" is respected) and skill-tree labels.

## Shortcuts

Workspace: `O` or `Ctrl+Alt+O` open files · `Ctrl+O` another source · `1`–`7` views · `/` find files · `Ctrl+Shift+F` search code · `Ctrl+R` refresh · `Ctrl+K` palette · `Esc` leaves an orbit, closes the inspector, then clears the highlight. In MODELS: drag to pan, scroll to zoom, arrows pan, `Enter` orbits the selected model, `Ctrl+F` searches the tables; `Esc` leaves an orbit, then lets go of the table found.

Documents: `O` open files · `Ctrl+K` palette · `/` search · `1` `2` `3` map / skill tree / 3D · arrow keys walk the tree · `[` `]` previous / next section · `R` fit · `F` focus · `T` topics panel · `Ctrl+Shift+A` analyze (opens the AI settings when AI is off).

## Keeping it smooth

Parsing (PDF, Word, spreadsheets, CSV, logs and data models) runs in a worker thread, never in the window. The data model canvas draws each card once into its own picture, at the scale it is shown at, and a frame only places those pictures, the lines and the labels: panning and zooming stay at 60 frames per second even without a GPU, and cards never appear late. Sharper pictures after a zoom, and pictures for cards just outside the window, are made in the background. Tables page their rows from the worker and only draw the visible ones. Hidden document tabs and views stop their animations; WebGL views are released when you leave them.

## Build from source

Use Linux x86-64 with [Node.js 24](https://nodejs.org/), npm, and Git.
Electron needs a graphical desktop to open its windows. On Ubuntu 22.04, install
`libgtk-3-0`, `libnss3`, and `libasound2` if Electron reports missing libraries.

```sh
git clone https://github.com/T3PRO/repoluma.git
cd repoluma
npm ci
npm test
npm start -- --window examples/sample.md
```

The test suite uses Electron's Node runtime. To build installers from the locked dependencies:

```sh
npm run dist -- --x64 --publish never      # dist/RepoLuma.AppImage
npm run dist:deb -- --x64 --publish never  # dist/repoluma_<version>_amd64.deb
```

After building the AppImage, `./install.sh` can also register it for your user account, including
the app menu, icons, file associations, and aliases for the previous app names.

## Development checks

Smoke checks use an isolated profile and data directory, never open dialogs and never call a real AI: the AI parts talk to a stand-in Claude (`scripts/fake-ai/claude`).

```sh
# Document window: brand, real mouse selection, panning and divider drags, reader, settings, palette, sky, export, 3D, AI off and on
REPOLUMA_SMOKE=1 REPOLUMA_SMOKE_SCRIPT=scripts/ui-check.js REPOLUMA_SMOKE_PROFILE=/tmp/rl-ui \
  node_modules/electron/dist/electron scripts/ui-smoke.cjs --window examples/sample.md

# Workspace: every repository view, the DOCS library and tabs (profile, grid, theme sync, detach and dock), MODELS, EXPLAIN
REPOLUMA_SMOKE=1 REPOLUMA_SMOKE_SCRIPT=scripts/code-check.js REPOLUMA_SMOKE_PROFILE=/tmp/rl-code \
  XDG_CACHE_HOME=/tmp/rl-code-cache XDG_DATA_HOME=/tmp/rl-code-data node_modules/electron/dist/electron scripts/code-smoke.cjs

# Files: real drag events with files and folders, the file selector, live updates, files next to a repository
# (REPOLUMA_OPEN_FILES=/a.sql:/b.yaml stands in for the choice in the file dialog)
REPOLUMA_SMOKE=1 REPOLUMA_SMOKE_SCRIPT=scripts/files-check.js REPOLUMA_SMOKE_PROFILE=/tmp/rl-files \
  XDG_CACHE_HOME=/tmp/rl-files-cache node_modules/electron/dist/electron scripts/files-smoke.cjs

# Formats: PDF pages, Word comments, spreadsheet grid and relations, text headings (one run per file)
REPOLUMA_SMOKE=1 REPOLUMA_SMOKE_SCRIPT=scripts/formats-check.js REPOLUMA_SMOKE_PROFILE=/tmp/rl-fmt \
  node_modules/electron/dist/electron . --window test/fixtures/docs/sales.xlsx

# MODELS frame timing: real animated pans and a zoom, rendered offscreen at 60 frames per second
REPOLUMA_SMOKE=1 REPOLUMA_SMOKE_FRAMES=1 REPOLUMA_SMOKE_SCRIPT=scripts/models-frames.js REPOLUMA_SMOKE_PROFILE=/tmp/rl-frames \
  node_modules/electron/dist/electron . test/fixtures
```

`REPOLUMA_SHOT=/tmp/x.png` saves a screenshot when a check finishes. Some Linux setups need `--no-sandbox` for a locally unpacked Electron.

## Source and third-party notices

RepoLuma's source is available here without an open-source license. Third-party components
retain their existing licenses. The Linux packages include notices for dependencies bundled
into the renderer and the document worker.
