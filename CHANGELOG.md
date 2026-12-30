# Changelog

## Unreleased

- Fixed a data-loss issue in `yuque doc update` and `yuque tool update-doc`:
  metadata-only updates (title/slug/public without a body) now read the
  original document first, refuse `Table`/`Sheet`/`Board`/`Thread` docs and
  empty or unreadable bodies (to protect unpublished web drafts), resend the
  original `body_lake` (with `format: "lake"`) or `body` in the same PUT
  request, and re-read after writing to verify the body is unchanged.
- Added `yuque catalog public <doc-id> <0|1>` to change document/table public
  visibility via web session without touching content, verifying the returned
  `data.public` value.
- Added `yuque catalog` web-session commands via `ego-browser` (no API token,
  cookies never exported/saved/printed): `list`, `move` (with `--mode
  child|sibling` mapped to `prependChild` / `moveAfter`), `copy`, `rename`,
  `remove`, `pin` (incl. `--clear`), `trash` (soft delete to recycle bin,
  requires `--yes`), `recycles`, `restore`, `export` (Markdown), and resumable
  `batch-move` (`--dry-run`, JSONL per-item log, resume, stop on failure/429).
- Added `yuque web` commands: `status` (minimal user identity), `login` (saves
  WeChat QR image, gated behind `--agree-terms`), `stacks` (read-only),
  `stack-move` (moves or reorders a book while preserving every other book's
  relative order), and `book-common` (add or `--remove` common-used books).
- Added `docs/web-operations.md` (web UI operation inventory) and
  `skills/yuque-web/SKILL.md` (agent command-selection guide).
- Added `yuque tool [name] [args]`, which runs the yuque-mcp tools in-process:
  YMD rich text, section edits, note archiving, and TOC-aware doc creation.

## 1.2.0

- Added `note list/get/create/update` for Yuque notes (小记), including
  `has_more` pagination, file-backed Markdown input, and the API's non-standard
  create/update response envelopes.
- Added `resource get/create/update` for structured boards (mind maps,
  flowcharts, and architecture diagrams), with document locator validation and
  text/file DSL input.
- Extended the vendored OpenAPI contract, generated types, command/spec locks,
  unit coverage, and always-on mock-server e2e coverage for all seven commands.

## 1.1.0

Knowledge bases are now `book` across the CLI surface, aligning with Yuque's
own terminology (知识库 = book, matching the API's `V2Book`/`book_id`). The
`repo` command group from 1.0.0 (released the same day) is replaced by `book`:

- `repo list/get/create/update/delete` → `book list/get/create/update/delete`;
  `<repo>` arguments are now `<book>`.
- `search --type` takes `doc|book` (`repo` still accepted as a compatibility
  alias; the wire value is unchanged).
- Help text and READMEs updated accordingly. HTTP paths (`/repos/...`) and env
  variables (`YUQUE_E2E_REPO`) are unchanged.

## 1.0.0

Initial release of `yuque-open-cli` — a spec-driven, scriptable command-line
interface for Yuque:

- 26 noun-verb commands covering all 38 operations of the Yuque OpenAPI —
  auth/ping, user, search, repos, docs (incl. version history), TOC, group
  members, and team statistics; repos accept a numeric id or `owner/slug`
  everywhere.
- Token auth via `YUQUE_TOKEN` / `--token` (flag wins; `YUQUE_PERSONAL_TOKEN`
  compatibility fallback); custom hosts via `YUQUE_HOST` / `--host`; timeouts
  via `YUQUE_TIMEOUT_MS` / `--timeout`.
- Human-readable output with `--json` full-payload mode, stable exit codes
  (0/1/2/3/4/5), `--all` pagination, automatic backoff on rate limits (writes
  are never silently replayed), and confirmation gates on destructive commands.
- Command surface locked 1:1 against the vendored OpenAPI spec by contract
  tests; functional e2e suite drives the built binary in CI.
