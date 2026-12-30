---
name: yuque-web
description: "Organize Yuque catalogs, cross-book moves, batch moves, copies, renames, pins, Markdown exports, recycle bin restore, book stacks, and web login status through the `yuque` CLI without clicking the browser. Use when Open API / `yuque tool` cannot do the operation (such as cross-book move, copy, recycle bin restore, or checking web login status)."
license: MIT
compatibility: Requires the `yuque` CLI with `ego-browser` / ego lite logged in to Yuque (no YUQUE_TOKEN required for `catalog` / `web` commands)
metadata:
  author: yuque
  version: "1.0"
---

# Yuque Web Commands — Organize Catalogs Without Clicking

Official Yuque Open API (`YUQUE_TOKEN`) handles normal doc reading, writing, searching, and creating books. Web-only organization operations go through `yuque catalog` and `yuque web`, which reuse the existing ego lite login via `ego-browser` (cookies are never exported, saved, or printed).

## Choose the Right Command

| Task | Command | Channel |
| --- | --- | --- |
| Search docs/books, read/create/update docs, create/update books | `yuque search`, `yuque doc *`, `yuque book *`, `yuque tool *` | Open API (`YUQUE_TOKEN`) |
| Check web login status | `yuque web status` | Web session (`ego-browser`) |
| Save WeChat login QR code (when logged out) | `yuque web login --qr <path> --agree-terms` | Web session (`ego-browser`) |
| View personal book groups (read-only) | `yuque web stacks` | Web session (`ego-browser`) |
| Move book to a stack or reorder inside a stack (preserves other books) | `yuque web stack-move <book-id> <target-stack-id> [--before <id> \| --after <id> \| --position <n>]` | Web session (`ego-browser`) |
| Add or remove book from common-used list | `yuque web book-common <book-id> [--title <name>] [--remove]` | Web session (`ego-browser`) |
| List catalog nodes (uuid, level, parent, doc_id) | `yuque catalog list <book-id>` | Web session (`ego-browser`) |
| Move one doc (same or cross-book, child or sibling) | `yuque catalog move <book-id> <node-uuid> [--target-book <id>] [--target-uuid <uuid>] [--mode child\|sibling] [--with-children]` | Web session (`ego-browser`) |
| Batch move from JSON manifest (dry-run, resume, stop-on-fail) | `yuque catalog batch-move <manifest> [--dry-run] [--results <path>] [--delay <ms>]` | Web session (`ego-browser`) |
| Copy a doc (same or cross-book) | `yuque catalog copy <book-id> <node-uuid> [--target-book <id>] [--target-uuid <uuid>] [--mode child\|sibling] [--with-children]` | Web session (`ego-browser`) |
| Rename a catalog node / doc title | `yuque catalog rename <book-id> <node-uuid> <title> [--doc-id <id>]` | Web session (`ego-browser`) |
| Remove node from catalog (keeps doc in All Docs) | `yuque catalog remove <book-id> <node-uuid>` | Web session (`ego-browser`) |
| Replace pinned doc list (or clear all) | `yuque catalog pin <book-id> <doc-ids...>` / `--clear` | Web session (`ego-browser`) |
| Set doc/table public visibility without touching body | `yuque catalog public <doc-id> <0\|1>` | Web session (`ego-browser`) |
| Export Markdown via web route | `yuque catalog export <owner/book-slug> <doc-slug> [--out <path>]` | Web session (`ego-browser`) |
| Move doc to recycle bin (soft delete) | `yuque catalog trash <book-id> <node-uuid> [--with-children] --yes` | Web session (`ego-browser`) |
| List recycle bin items | `yuque catalog recycles <book-id> [--query <q>] [--limit <n>] [--offset <n>]` | Web session (`ego-browser`) |
| Restore recycled doc | `yuque catalog restore <book-id> <recycle-id> [--target-uuid <uuid>] [--mode child\|sibling]` | Web session (`ego-browser`) |

## Context-Saving Rules

- Default output is intentionally compact (1–2 summary lines or a small table). Add `--json` only when you need the full payload for scripts.
- For batch moves, always run `--dry-run` first to verify counts. Default output prints only `ok`, `skipped`, `failed`, and the stopped item if an error occurs.
- Prefer `--delay 300` or higher on large batches to reduce rate limits.

## Safety Rules

- `catalog trash` moves to the recycle bin only and requires `--yes` in non-interactive shells. Permanent delete, emptying the recycle bin, deleting books, and creating/renaming/deleting book stacks are intentionally not wrapped.
- `web stack-move` always fetches the current stack order first and repositions only the target book, keeping every other book's relative order intact.
- `web login` requires explicit `--agree-terms` confirmation from the user before saving the QR code. Never pass `--agree-terms` without the user's confirmation.
- Exit codes: `0` success, `1` error or ego-browser unavailable, `2` usage/validation error, `3` not logged in or CAPTCHA required, `4` not found, `5` rate limited (`429`).
- When exit code is `3` (not logged in or verification), stop and tell the user to scan the QR code or complete verification in ego lite directly.
