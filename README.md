<div align="center">

<a href="https://www.yuque.com/"><img src="https://avatars.githubusercontent.com/u/34602419?s=200&v=4" width="96" alt="Yuque logo"></a>

<h1>Yuque CLI</h1>

A scriptable toolkit for the [Yuque (语雀)](https://www.yuque.com/) Open API —<br>search, read, write, and manage docs from scripts, pipelines, and agents.

[![CI][ci-image]][ci-url] [![npm version][npm-image]][npm-url] [![npm downloads][download-image]][download-url] [![License][license-image]][license-url]

[Quick Start](#quick-start) · [Commands](#commands-51) · [Scripting](#output--scripting) · [Troubleshooting](#troubleshooting) · [中文文档](./README.zh-CN.md)

</div>

Once authenticated, your knowledge base is one command away:

```bash
yuque search "canary release" --type doc          # find that doc you half-remember
yuque doc get team/handbook onboarding > onboarding.md
yuque doc create team/notes --title "Weekly sync" --body-file weekly.md
yuque book list my-team --group --all --json | jq '.[].name'
```

## Quick Start

**1. Get a token** — create one at [Yuque Developer Settings](https://www.yuque.com/settings/tokens). If you use a team token bound to a Yuque space, also note the space host (e.g. `https://your-space.yuque.com`) — you will pass it as `--host` or `YUQUE_HOST`.

**2. Install and sign in:**

```bash
npm install -g yuque-open-cli
export YUQUE_TOKEN=YOUR_TOKEN
yuque auth status
```

<details>
<summary><b>Run without installing (npx)</b></summary>

```bash
YUQUE_TOKEN=YOUR_TOKEN npx yuque-open-cli auth status
```

</details>

**3. Start exploring** — `yuque book list your-login`, then `yuque doc list <book>`.

## Configuration

| Setting              | Env var / CLI flag        | Description                                                                                                                          |
| -------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Token **(required)** | `YUQUE_TOKEN` / `--token` | Personal or team Yuque API token (also reads `YUQUE_PERSONAL_TOKEN` as a compatibility fallback, e.g. shared with @yuque/mcp-server) |
| Host (optional)      | `YUQUE_HOST` / `--host`   | Site or space host, e.g. `https://your-space.yuque.com` — required for space-bound team tokens and private deployments               |
| Timeout (optional)   | `YUQUE_TIMEOUT_MS` / `--timeout` | API request timeout in milliseconds — default `30000`                                                                         |

Flags win over env vars, so a one-off `--token` override always works. Site roots are normalized (`/api/v2` is appended automatically); when unset, the host defaults to `https://www.yuque.com`.

## Commands (51)

Each command except `tool`, `catalog *`, and `web *` maps to the [Yuque OpenAPI](https://www.yuque.com/yuque/developer/api) — the mapping is locked by a contract test against the vendored spec.

| Category   | Command                              | Description                                                                        |
| ---------- | ------------------------------------ | ---------------------------------------------------------------------------------- |
| **Auth**   | `ping`                               | Verify connectivity to the Yuque API                                               |
|            | `auth status`                        | Show who you are signed in as                                                      |
| **User**   | `user info`                          | Show the authenticated user                                                        |
|            | `user groups <user>`                 | List groups a user belongs to                                                      |
| **Search** | `search <query>`                     | Search docs or books, with paging                                                  |
| **Books**  | `book list <login>`                  | List books (知识库) of a user or `--group`                                         |
|            | `book get <book>`                    | Show a book by id or `owner/slug`                                                  |
|            | `book create <login>`                | Create a book                                                                      |
|            | `book update <book>`                 | Update name, slug, description, visibility, or TOC                                 |
|            | `book delete <book>`                 | Delete a book — asks for confirmation                                              |
| **Docs**   | `doc list <book>`                    | List docs in a book, `--all` drains paging                                         |
|            | `doc get <book> <doc>`               | Print a doc's markdown body; also takes a global `<doc-id>`, `--meta` for metadata |
|            | `doc create <book>`                  | Create a doc from `--body` or `--body-file`                                        |
|            | `doc update <book> <doc>`            | Update a doc's body or metadata                                                    |
|            | `doc delete <book> <doc>`            | Delete a doc — asks for confirmation                                               |
|            | `doc versions <doc-id>`              | List a doc's version history                                                       |
|            | `doc version <version-id>`           | Show one version's content                                                         |
| **Notes**  | `note list`                          | List notes (小记), with `--all` support                                            |
|            | `note get <id>`                      | Show a note with its full content                                                  |
|            | `note create`                        | Create a note from `--body` or `--body-file`                                       |
|            | `note update <id>`                   | Update note source, HTML, abstract, and status                                     |
| **Boards** | `resource get <src>`                 | Read a structured board from a document                                            |
|            | `resource create`                    | Create a mind map, flowchart, or architecture diagram                             |
|            | `resource update <src>`              | Update a board from text or JSON DSL                                               |
| **TOC**    | `toc get <book>`                     | Print a book's table of contents as a tree                                         |
|            | `toc update <book>`                  | Append, prepend, edit, or remove a TOC node                                        |
| **Catalog**| `catalog list <book-id>`             | List catalog nodes (uuid, level, parent) via ego-browser web login                 |
|            | `catalog move <book-id> <node-uuid>` | Move a doc across books or position (`--mode child` / `sibling`)                   |
|            | `catalog copy <book-id> <node-uuid>` | Copy a doc within or across books                                                  |
|            | `catalog rename <book-id> <node-uuid> <title>` | Rename a catalog node or doc title                                       |
|            | `catalog remove <book-id> <node-uuid>` | Remove a node from the catalog (keeps doc in All Docs)                           |
|            | `catalog pin <book-id> [doc-ids...]` | Replace pinned doc ids (or `--clear` to unpin all)                                 |
|            | `catalog public <doc-id> <level>`    | Set doc/table visibility (`0` private, `1` public) without touching body           |
|            | `catalog trash <book-id> <node-uuid>` | Move a doc to the recycle bin (requires `--yes`)                                  |
|            | `catalog recycles <book-id>`         | List items in a book recycle bin                                                   |
|            | `catalog restore <book-id> <recycle-id>` | Restore a recycled doc into the catalog                                        |
|            | `catalog export <book-path> <doc-slug>` | Export Markdown via the web export route                                        |
|            | `catalog batch-move <manifest>`      | Batch move from a JSON manifest with dry-run, resume, and stop-on-failure          |
| **Web**    | `web status`                         | Check ego lite web login status (minimal identity output)                          |
|            | `web login`                          | Save WeChat login QR code image when logged out (requires `--agree-terms`)         |
|            | `web stacks`                         | List personal book stacks/groups (read-only)                                       |
|            | `web stack-move <book-id> <target-stack-id>` | Move or reorder a book across/within stacks (preserves other books)       |
|            | `web book-common <book-id>`          | Add or `--remove` a book from the common-used list                                 |
| **Groups** | `group members <login>`              | List members of a group                                                            |
|            | `group member set <login> <user>`    | Add a member or change their role                                                  |
|            | `group member remove <login> <user>` | Remove a member — asks for confirmation                                            |
| **Stats**  | `stats group <login>`                | Group-level statistics                                                             |
|            | `stats members <login>`              | Per-member statistics                                                              |
|            | `stats books <login>`                | Per-book statistics                                                                |
|            | `stats docs <login>`                 | Per-doc statistics                                                                 |
| **Tools**  | `tool [name] [args]`                 | Call a yuque-mcp tool in-process, no MCP server needed                             |

Books (知识库) accept either a numeric id or an `owner/slug` namespace everywhere. For data-table docs, `doc get` accepts `--page` and `--page-size` to page the content. Run `yuque <command> --help` for all flags.

## Using yuque-mcp tools

`yuque tool` runs the tools from [yuque-mcp](https://github.com/yuque/yuque-mcp-server) inside the CLI. Use it for what the commands above do not cover: YMD rich text, section edits, archiving a note by id, and creating a doc that is added to the TOC.

```bash
yuque tool                                  # list tools
yuque tool update-doc --schema              # show a tool's arguments
yuque tool get-doc '{"repo_id":"team/handbook","doc_id":"onboarding"}'
yuque tool update-doc '{"repo_id":"team/handbook","doc_id":123}' --body-file draft.md
```

Arguments can also come from `--args-file <path>`; both file flags accept `-` for stdin. Results are always JSON on stdout. Tools never ask for confirmation, and requests are not retried.

Six agent skills built on these tools are in [skills/](./skills), adapted from the official [Yuque AI Ecosystem](https://yuque.github.io/yuque-ecosystem/) skills to call the CLI instead of MCP.

## Web-session catalog commands

The official Open API does not cover cross-book moves, copies, pins, recycle bin restore, book stacks, or web login checks. `yuque catalog` and `yuque web` reuse your existing ego lite web login via `ego-browser` (no API token needed, and cookies are never exported, saved, or printed). See [docs/web-operations.md](./docs/web-operations.md) for the full web-UI inventory and [skills/yuque-web/SKILL.md](./skills/yuque-web/SKILL.md) for agent usage guidance.

```bash
yuque web status
yuque web login --qr login-qr.png --agree-terms
yuque web stacks
yuque web stack-move 87149374 41161165
yuque web stack-move 87149374 39229542 --before 87149375
yuque web book-common 87149374
yuque web book-common 87149374 --remove
yuque catalog list 87149257
yuque catalog move 58402406 ZEkZnErf8R1FsAse --target-book 56684116 --target-uuid <uuid> --mode sibling --with-children
yuque catalog copy 87149374 8UcLQjOb3n_9B2Lf --target-book 87149375
yuque catalog rename 87149374 k8jOydryZ2T-VxU1 "New title" --doc-id 297112717
yuque catalog remove 87149374 P0gaTkbNyk60j9xR
yuque catalog pin 87149374 297112725
yuque catalog public 297115861 1
yuque catalog export david_li/cli-test-book-1 bysw7wup7nsc8iep --out doc.md
yuque catalog trash 87149374 0oNS3Be8QyM9BBte --yes
yuque catalog recycles 87149374
yuque catalog restore 87149374 105045806 --mode child
yuque catalog batch-move plan.json --dry-run
yuque catalog batch-move plan.json --results plan.results.jsonl --delay 500
```

Move/copy `--mode child` maps to `prependChild` and `--mode sibling` maps to `moveAfter`. Default output is kept compact (1–2 summary lines or a small table); add `--json` for the complete API payload.

Each item in the batch JSON array manifest accepts `book_id` and `node_uuid` (required), plus optional `id`, `target_book_id` (defaults to `book_id`), `target_uuid` (defaults to `null` for book root), `mode` (`child` or `sibling`), `action` (overrides `mode`), `with_children` (defaults to `false`), and `insert_to_catalog` (defaults to `true`).

- `--dry-run` validates the manifest and reports pending/skipped counts without opening the browser or writing results.
- Results are appended line by line to `<manifest>.results.jsonl` (or `--results`). Re-running skips completed items (`status: "ok"`) and retries unfinished or failed ones.
- On error, rate limit (`429`, exit `5`), or missing login / verification (`401`/`403`/redirect, exit `3`), the command stops immediately and reports the stopped item and counts so you can resume safely.
- Permanent delete, emptying the recycle bin, and deleting books are intentionally not wrapped.

## Output & scripting

Human-readable tables and records by default; add `--json` to any command for the full API payload:

```bash
yuque doc list team/handbook --all --json | jq -r '.[].slug'
```

Exit codes are stable, so scripts can branch on them:

| Code | Meaning              |
| ---- | -------------------- |
| `0`  | Success              |
| `1`  | API or unknown error |
| `2`  | Usage error          |
| `3`  | Authentication error |
| `4`  | Not found            |
| `5`  | Rate limited         |

Colors are disabled automatically when piping, or force-off with `NO_COLOR=1`. Rate-limited and transient errors are retried with backoff before failing.

## Write access

`create`, `update`, and `delete` commands modify real content, and the CLI can do whatever your token can do. Destructive commands prompt for confirmation on a TTY and require `--yes` in scripts. Keep the token secret, and prefer a space-scoped team token (with `YUQUE_HOST`) when you only work within one space.

## Troubleshooting

| Error                                              | Solution                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `A Yuque API token is required`                    | Set `YUQUE_TOKEN=YOUR_TOKEN` or pass `--token=YOUR_TOKEN`                                      |
| `token invalid or expired` (exit `3`)              | [Regenerate the token](https://www.yuque.com/settings/tokens) or fix `YUQUE_TOKEN` / `--token` |
| `rate limited by the Yuque API` (exit `5`)         | The CLI retries automatically; slow down `--all` loops                                         |
| `the requested resource does not exist` (exit `4`) | Check the book id / `owner/slug` namespace and the doc slug                                    |
| `npm` command not found                            | Install [Node.js](https://nodejs.org/) v20 or later                                            |

## Development

```bash
git clone https://github.com/yuque/yuque-open-cli.git
cd yuque-open-cli
npm install
npm test              # unit tests
npm run build         # compile TypeScript
npm run test:e2e      # build, then run the binary against a mock Yuque API
npm run dev -- --help # run from source
```

The command surface is pinned to [spec/yuque-openapi.yaml](./spec/yuque-openapi.yaml) by [tests/spec-coverage.test.ts](./tests/spec-coverage.test.ts); `npm run check` is the merge gate (lint, formatting, type checking, coverage-enforced unit tests, one build, dist smoke, and functional e2e).

## Links

- [Yuque API docs](https://www.yuque.com/yuque/developer/api)
- [yuque-mcp-server](https://github.com/yuque/yuque-mcp-server) — the same knowledge base for AI assistants, via MCP
- [Yuque AI Ecosystem](https://yuque.github.io/yuque-ecosystem/)

## License

[MIT](./LICENSE)

[ci-image]: https://img.shields.io/github/actions/workflow/status/yuque/yuque-open-cli/ci.yml?style=flat-square&label=CI
[ci-url]: https://github.com/yuque/yuque-open-cli/actions/workflows/ci.yml
[npm-image]: https://img.shields.io/npm/v/yuque-open-cli?style=flat-square
[npm-url]: https://www.npmjs.com/package/yuque-open-cli
[download-image]: https://img.shields.io/npm/dm/yuque-open-cli?style=flat-square
[download-url]: https://www.npmjs.com/package/yuque-open-cli
[license-image]: https://img.shields.io/github/license/yuque/yuque-open-cli?style=flat-square
[license-url]: ./LICENSE
