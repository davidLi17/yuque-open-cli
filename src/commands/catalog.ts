import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Command, Option } from 'commander';
import { resolveHost, resolveTimeoutMs } from '../config.js';
import { confirmDestructive } from '../confirm.js';
import { CliError, UsageError, YuqueError, exitCodeForStatus } from '../errors.js';
import { printJson, printOk, printTable } from '../output.js';
import {
  MOVE_MODE_TO_ACTION,
  copyCatalogNode,
  exportDocMarkdown,
  listCatalogNodes,
  listRecycleItems,
  moveCatalogNode,
  removeCatalogNode,
  renameCatalogNode,
  restoreRecycleItem,
  setBookPinnedDocs,
  setDocPublicStatus,
  trashCatalogNode,
  type MoveMode,
} from '../client/api/catalog.js';
import {
  openEgoBrowserSession,
  type CatalogMoveRequest,
  type CatalogNode,
  type OpenSessionFn,
} from '../client/ego-browser.js';

interface GlobalWebOptions {
  host?: string;
  timeout?: string;
  json?: boolean;
}

interface PlacementOptions {
  targetBook?: string;
  targetUuid?: string;
  mode?: MoveMode;
  action?: string;
  withChildren?: boolean;
}

interface RenameOptions {
  docId?: string;
}

interface PinOptions {
  clear?: boolean;
}

interface TrashOptions {
  yes?: boolean;
  withChildren?: boolean;
}

interface RecyclesOptions {
  query?: string;
  limit?: string;
  offset?: string;
}

interface RestoreOptions {
  targetUuid?: string;
  mode?: MoveMode;
  action?: string;
}

interface ExportOptions {
  out?: string;
}

interface BatchMoveOptions {
  results?: string;
  dryRun?: boolean;
  delay?: string;
}

export interface BatchMoveItem {
  key: string;
  index: number;
  request: CatalogMoveRequest;
}

export interface BatchResultRecord {
  key: string;
  index: number;
  status: 'ok' | 'failed';
  request: CatalogMoveRequest;
  status_code?: number;
  doc_ids?: number[];
  error?: string;
  exit_code?: number;
  timestamp: string;
}

function parsePositiveInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
    throw new UsageError(`${label} must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
}

function parseNonNegativeInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new UsageError(`${label} must be a non-negative integer, got "${raw}"`);
  }
  return Number(raw);
}

function requireNonEmpty(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') {
    throw new UsageError(`${label} must be a non-empty string`);
  }
  return trimmed;
}

function resolveAction(mode: MoveMode | undefined, action: string | undefined): string {
  if (action !== undefined) return requireNonEmpty(action, '--action');
  if (mode !== undefined) return MOVE_MODE_TO_ACTION[mode];
  return MOVE_MODE_TO_ACTION.child;
}

function normalizePositiveIntField(value: unknown, field: string, index: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new UsageError(`manifest item #${index + 1}: "${field}" must be a positive integer`);
  }
  return value;
}

export function parseBatchManifest(filePath: string): BatchMoveItem[] {
  let rawText: string;
  try {
    rawText = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new UsageError(`cannot read manifest ${filePath}: ${reason}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new UsageError(`manifest must be valid JSON: ${reason}`);
  }

  if (!Array.isArray(parsed)) {
    throw new UsageError('manifest must be a JSON array of move items');
  }

  const seenKeys = new Set<string>();
  return parsed.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new UsageError(`manifest item #${index + 1} must be an object`);
    }
    const obj = entry as Record<string, unknown>;
    const bookId = normalizePositiveIntField(obj.book_id, 'book_id', index);
    if (typeof obj.node_uuid !== 'string' || obj.node_uuid.trim() === '') {
      throw new UsageError(`manifest item #${index + 1}: "node_uuid" must be a non-empty string`);
    }
    const nodeUuid = obj.node_uuid.trim();

    const targetBookId =
      obj.target_book_id === undefined
        ? bookId
        : normalizePositiveIntField(obj.target_book_id, 'target_book_id', index);

    let targetUuid: string | null = null;
    if (obj.target_uuid !== undefined && obj.target_uuid !== null) {
      if (typeof obj.target_uuid !== 'string' || obj.target_uuid.trim() === '') {
        throw new UsageError(
          `manifest item #${index + 1}: "target_uuid" must be a non-empty string or null`
        );
      }
      targetUuid = obj.target_uuid.trim();
    }

    let action: string | undefined;
    if (obj.mode !== undefined) {
      if (obj.mode !== 'child' && obj.mode !== 'sibling') {
        throw new UsageError(`manifest item #${index + 1}: "mode" must be "child" or "sibling"`);
      }
      action = MOVE_MODE_TO_ACTION[obj.mode];
    }
    if (obj.action !== undefined) {
      if (typeof obj.action !== 'string' || obj.action.trim() === '') {
        throw new UsageError(`manifest item #${index + 1}: "action" must be a non-empty string`);
      }
      action = obj.action.trim();
    }

    let withChildren = false;
    if (obj.with_children !== undefined) {
      if (typeof obj.with_children !== 'boolean') {
        throw new UsageError(`manifest item #${index + 1}: "with_children" must be a boolean`);
      }
      withChildren = obj.with_children;
    }

    let insertToCatalog = true;
    if (obj.insert_to_catalog !== undefined) {
      if (typeof obj.insert_to_catalog !== 'boolean') {
        throw new UsageError(`manifest item #${index + 1}: "insert_to_catalog" must be a boolean`);
      }
      insertToCatalog = obj.insert_to_catalog;
    }

    let key = `${bookId}:${nodeUuid}`;
    if (obj.id !== undefined) {
      if (typeof obj.id !== 'string' || obj.id.trim() === '') {
        throw new UsageError(`manifest item #${index + 1}: "id" must be a non-empty string`);
      }
      key = obj.id.trim();
    }

    if (seenKeys.has(key)) {
      throw new UsageError(
        `manifest item #${index + 1}: duplicate key "${key}" — provide distinct "id" fields or remove duplicates`
      );
    }
    seenKeys.add(key);

    return {
      key,
      index,
      request: {
        book_id: bookId,
        node_uuid: nodeUuid,
        target_uuid: targetUuid,
        action: action ?? MOVE_MODE_TO_ACTION.child,
        target_book_id: targetBookId,
        with_children: withChildren,
        insert_to_catalog: insertToCatalog,
      },
    };
  });
}

export function readCompletedKeys(resultsPath: string): Set<string> {
  const completed = new Set<string>();
  if (!existsSync(resultsPath)) return completed;

  const content = readFileSync(resultsPath, 'utf8');
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new UsageError(`corrupted JSONL in results file ${resultsPath}:${i + 1}: ${reason}`);
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw new UsageError(
        `corrupted JSONL in results file ${resultsPath}:${i + 1}: expected an object`
      );
    }
    const record = parsed as Partial<BatchResultRecord>;
    if (record.status === 'ok' && typeof record.key === 'string') {
      completed.add(record.key);
    }
  }
  return completed;
}

function appendResultRecord(resultsPath: string, record: BatchResultRecord): void {
  appendFileSync(resultsPath, `${JSON.stringify(record)}\n`, 'utf8');
}

function printCatalogTable(nodes: CatalogNode[]): void {
  printTable(nodes, [
    { key: 'level', header: 'LEVEL', format: (n) => String(n.level ?? 0) },
    { key: 'type', header: 'TYPE', format: (n) => String(n.type ?? '') },
    {
      key: 'title',
      header: 'TITLE',
      format: (n) => `${'  '.repeat(Math.max(0, Number(n.level ?? 0)))}${n.title ?? ''}`,
    },
    { key: 'uuid', header: 'UUID' },
    { key: 'parent_uuid', header: 'PARENT', format: (n) => String(n.parent_uuid ?? '') },
    { key: 'doc_id', header: 'DOC_ID', format: (n) => String(n.doc_id ?? '') },
  ]);
}

function exitCodeForError(error: unknown): {
  exitCode: number;
  statusCode?: number;
  message: string;
} {
  if (error instanceof CliError) {
    return { exitCode: error.exitCode, message: error.message };
  }
  if (error instanceof YuqueError) {
    return {
      exitCode: exitCodeForStatus(error.statusCode),
      statusCode: error.statusCode,
      message: error.message,
    };
  }
  return {
    exitCode: 1,
    message: error instanceof Error ? error.message : String(error),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function addPlacementOptions(cmd: Command): Command {
  return cmd
    .option('--target-book <id>', 'target book numeric id (defaults to source <book-id>)')
    .option('--target-uuid <uuid>', 'target group or doc uuid (omit for book root)')
    .addOption(
      new Option(
        '--mode <mode>',
        'placement relative to --target-uuid: child (prependChild) or sibling (moveAfter)'
      ).choices(['child', 'sibling'])
    )
    .option('--action <action>', 'explicit API action override (prependChild, moveAfter, ...)')
    .option('--with-children', 'also include child nodes (default: false)', false);
}

function buildMovePayload(
  bookId: number,
  nodeUuid: string,
  localOpts: PlacementOptions
): CatalogMoveRequest {
  const targetBookId =
    localOpts.targetBook === undefined
      ? bookId
      : parsePositiveInt(localOpts.targetBook, '--target-book');
  const targetUuid =
    localOpts.targetUuid === undefined
      ? null
      : requireNonEmpty(localOpts.targetUuid, '--target-uuid');
  const action = resolveAction(localOpts.mode, localOpts.action);
  return {
    book_id: bookId,
    node_uuid: nodeUuid,
    target_uuid: targetUuid,
    action,
    target_book_id: targetBookId,
    with_children: Boolean(localOpts.withChildren),
    insert_to_catalog: true,
  };
}

export function registerCatalogCommands(
  program: Command,
  deps: { openSession?: OpenSessionFn; sleepFn?: (ms: number) => Promise<void> } = {}
): void {
  const openSession = deps.openSession ?? openEgoBrowserSession;
  const sleepFn = deps.sleepFn ?? sleep;

  const catalog = program
    .command('catalog')
    .description('Manage book catalogs and recycle bins via ego-browser web login (no API token)');

  const list = catalog
    .command('list')
    .description('List catalog nodes of a book with uuid, level, parent_uuid, and doc_id')
    .argument('<book-id>', 'numeric Yuque book id')
    .action(async (bookIdArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const opts = list.optsWithGlobals<GlobalWebOptions>();
      const session = await openSession({
        host: resolveHost(opts.host),
        timeoutMs: resolveTimeoutMs(opts.timeout),
      });
      try {
        const nodes = await listCatalogNodes(session, bookId);
        if (opts.json) {
          printJson(nodes);
          return;
        }
        printCatalogTable(nodes);
      } finally {
        await session.close();
      }
    });

  const move = addPlacementOptions(
    catalog
      .command('move')
      .description('Move a catalog node to another book or position')
      .argument('<book-id>', 'source book numeric id')
      .argument('<node-uuid>', 'source catalog node uuid (from `yuque catalog list`)')
  );
  move.action(async (bookIdArg: string, nodeUuidArg: string) => {
    const bookId = parsePositiveInt(bookIdArg, '<book-id>');
    const nodeUuid = requireNonEmpty(nodeUuidArg, '<node-uuid>');
    const localOpts = move.opts<PlacementOptions>();
    const globalOpts = move.optsWithGlobals<GlobalWebOptions>();
    const payload = buildMovePayload(bookId, nodeUuid, localOpts);

    const session = await openSession({
      host: resolveHost(globalOpts.host),
      timeoutMs: resolveTimeoutMs(globalOpts.timeout),
    });
    try {
      const result = await moveCatalogNode(session, payload);
      if (globalOpts.json) {
        printJson(result);
        return;
      }
      const movedIds = result.meta?.docIds;
      const idSuffix =
        Array.isArray(movedIds) && movedIds.length > 0 ? ` (docIds: ${movedIds.join(', ')})` : '';
      const targetDesc =
        payload.target_uuid === null
          ? `book ${payload.target_book_id} root`
          : `book ${payload.target_book_id} ${payload.action} ${payload.target_uuid}`;
      printOk(`Moved ${nodeUuid} -> ${targetDesc}${idSuffix}`);
    } finally {
      await session.close();
    }
  });

  const copy = addPlacementOptions(
    catalog
      .command('copy')
      .description('Copy a catalog node (within or across books)')
      .argument('<book-id>', 'source book numeric id')
      .argument('<node-uuid>', 'source catalog node uuid')
  );
  copy.action(async (bookIdArg: string, nodeUuidArg: string) => {
    const bookId = parsePositiveInt(bookIdArg, '<book-id>');
    const nodeUuid = requireNonEmpty(nodeUuidArg, '<node-uuid>');
    const localOpts = copy.opts<PlacementOptions>();
    const globalOpts = copy.optsWithGlobals<GlobalWebOptions>();
    const payload = buildMovePayload(bookId, nodeUuid, localOpts);

    const session = await openSession({
      host: resolveHost(globalOpts.host),
      timeoutMs: resolveTimeoutMs(globalOpts.timeout),
    });
    try {
      const result = await copyCatalogNode(session, payload);
      if (globalOpts.json) {
        printJson(result);
        return;
      }
      const copiedIds = result.meta?.docIds;
      const idSuffix =
        Array.isArray(copiedIds) && copiedIds.length > 0
          ? ` (docIds: ${copiedIds.join(', ')})`
          : '';
      printOk(`Copied ${nodeUuid} -> book ${payload.target_book_id}${idSuffix}`);
    } finally {
      await session.close();
    }
  });

  const rename = catalog
    .command('rename')
    .description('Rename a catalog node (doc or group title)')
    .argument('<book-id>', 'numeric Yuque book id')
    .argument('<node-uuid>', 'catalog node uuid')
    .argument('<title>', 'new title')
    .option('--doc-id <id>', 'numeric doc id (recommended when renaming a DOC node)')
    .action(async (bookIdArg: string, nodeUuidArg: string, titleArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const nodeUuid = requireNonEmpty(nodeUuidArg, '<node-uuid>');
      const title = requireNonEmpty(titleArg, '<title>');
      const localOpts = rename.opts<RenameOptions>();
      const globalOpts = rename.optsWithGlobals<GlobalWebOptions>();
      const docId =
        localOpts.docId === undefined ? undefined : parsePositiveInt(localOpts.docId, '--doc-id');

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const result = await renameCatalogNode(session, { bookId, nodeUuid, title, docId });
        if (globalOpts.json) {
          printJson(result);
          return;
        }
        printOk(`Renamed ${nodeUuid} -> ${title}`);
      } finally {
        await session.close();
      }
    });

  const remove = catalog
    .command('remove')
    .description('Remove a node from the catalog (keeps the doc in All Docs)')
    .argument('<book-id>', 'numeric Yuque book id')
    .argument('<node-uuid>', 'catalog node uuid')
    .action(async (bookIdArg: string, nodeUuidArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const nodeUuid = requireNonEmpty(nodeUuidArg, '<node-uuid>');
      const globalOpts = remove.optsWithGlobals<GlobalWebOptions>();

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const result = await removeCatalogNode(session, bookId, nodeUuid);
        if (globalOpts.json) {
          printJson(result);
          return;
        }
        printOk(`Removed ${nodeUuid} from book ${bookId} catalog`);
      } finally {
        await session.close();
      }
    });

  const pin = catalog
    .command('pin')
    .description("Replace a book's pinned doc list (or --clear to unpin all)")
    .argument('<book-id>', 'numeric Yuque book id')
    .argument('[doc-ids...]', 'numeric doc ids to pin')
    .option('--clear', 'clear all pinned docs', false)
    .action(async (bookIdArg: string, docIdArgs: string[]) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const localOpts = pin.opts<PinOptions>();
      const globalOpts = pin.optsWithGlobals<GlobalWebOptions>();
      if (localOpts.clear && docIdArgs.length > 0) {
        throw new UsageError('--clear cannot be combined with <doc-ids>');
      }
      if (!localOpts.clear && docIdArgs.length === 0) {
        throw new UsageError('pass one or more <doc-ids>, or use --clear to unpin all');
      }
      const pinnedDocIds = localOpts.clear
        ? []
        : docIdArgs.map((raw) => parsePositiveInt(raw, '<doc-id>'));

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const result = await setBookPinnedDocs(session, bookId, pinnedDocIds);
        if (globalOpts.json) {
          printJson(result);
          return;
        }
        printOk(
          pinnedDocIds.length === 0
            ? `Cleared pinned docs for book ${bookId}`
            : `Pinned ${pinnedDocIds.length} doc(s) in book ${bookId}: ${pinnedDocIds.join(', ')}`
        );
      } finally {
        await session.close();
      }
    });

  const pub = catalog
    .command('public')
    .description(
      'Set doc/table public visibility (0 private, 1 public) via web session without touching body'
    )
    .argument('<doc-id>', 'numeric Yuque doc or table id')
    .argument('<level>', 'visibility level: 0 (private) or 1 (public)')
    .action(async (docIdArg: string, levelArg: string) => {
      const docId = parsePositiveInt(docIdArg, '<doc-id>');
      if (levelArg !== '0' && levelArg !== '1') {
        throw new UsageError(`<level> must be 0 (private) or 1 (public), got "${levelArg}"`);
      }
      const level = Number(levelArg) as 0 | 1;
      const globalOpts = pub.optsWithGlobals<GlobalWebOptions>();

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const result = await setDocPublicStatus(session, docId, level);
        const actual = result.data?.public;
        if (actual !== undefined && actual !== level) {
          throw new CliError(
            `Yuque returned public=${actual} for doc ${docId} instead of ${level}. ` +
              (level === 1
                ? 'Making a regular doc internet-public may require real-name verification in Yuque.'
                : 'Visibility update did not take effect.'),
            1
          );
        }
        if (globalOpts.json) {
          printJson(result);
          return;
        }
        printOk(`Set doc ${docId} public=${actual ?? level}`);
      } finally {
        await session.close();
      }
    });

  const trash = catalog
    .command('trash')
    .description('Move a catalog doc to the recycle bin (not permanent delete; requires --yes)')
    .argument('<book-id>', 'numeric Yuque book id')
    .argument('<node-uuid>', 'catalog node uuid')
    .option('--with-children', 'also move child nodes to recycle bin (default: false)', false)
    .option('--yes', 'skip confirmation prompt', false)
    .action(async (bookIdArg: string, nodeUuidArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const nodeUuid = requireNonEmpty(nodeUuidArg, '<node-uuid>');
      const localOpts = trash.opts<TrashOptions>();
      const globalOpts = trash.optsWithGlobals<GlobalWebOptions>();

      await confirmDestructive(
        `move node ${nodeUuid} in book ${bookId} to recycle bin`,
        Boolean(localOpts.yes)
      );

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const result = await trashCatalogNode(
          session,
          bookId,
          nodeUuid,
          Boolean(localOpts.withChildren)
        );
        if (globalOpts.json) {
          printJson(result);
          return;
        }
        const ids = result.meta?.deletedDocIds;
        const suffix = Array.isArray(ids) && ids.length > 0 ? ` (docIds: ${ids.join(', ')})` : '';
        printOk(`Moved ${nodeUuid} to recycle bin in book ${bookId}${suffix}`);
      } finally {
        await session.close();
      }
    });

  const recycles = catalog
    .command('recycles')
    .description('List items in a book recycle bin')
    .argument('<book-id>', 'numeric Yuque book id')
    .option('--query <q>', 'search keyword', '')
    .option('--limit <n>', 'page size (default: 50)', '50')
    .option('--offset <n>', 'offset (default: 0)', '0')
    .action(async (bookIdArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const localOpts = recycles.opts<RecyclesOptions>();
      const globalOpts = recycles.optsWithGlobals<GlobalWebOptions>();
      const limit = parsePositiveInt(localOpts.limit ?? '50', '--limit');
      const offset = parseNonNegativeInt(localOpts.offset ?? '0', '--offset');

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const result = await listRecycleItems(session, bookId, {
          query: localOpts.query ?? '',
          limit,
          offset,
        });
        if (globalOpts.json) {
          printJson(result);
          return;
        }
        const items = result.data?.data ?? [];
        printTable(items, [
          { key: 'id', header: 'RECYCLE_ID' },
          { key: 'target_id', header: 'DOC_ID' },
          { key: 'title', header: 'TITLE', format: (r) => String(r.params?.doc?.title ?? '') },
          { key: 'created_at', header: 'DELETED_AT', format: (r) => String(r.created_at ?? '') },
        ]);
      } finally {
        await session.close();
      }
    });

  const restore = catalog
    .command('restore')
    .description('Restore an item from a book recycle bin into the catalog')
    .argument('<book-id>', 'numeric Yuque book id')
    .argument('<recycle-id>', 'recycle item id (from `yuque catalog recycles`)')
    .option('--target-uuid <uuid>', 'target node uuid (omit for book root)')
    .addOption(
      new Option('--mode <mode>', 'placement relative to --target-uuid').choices([
        'child',
        'sibling',
      ])
    )
    .option('--action <action>', 'explicit API action override (prependChild, moveAfter, ...)')
    .action(async (bookIdArg: string, recycleIdArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const recycleId = parsePositiveInt(recycleIdArg, '<recycle-id>');
      const localOpts = restore.opts<RestoreOptions>();
      const globalOpts = restore.optsWithGlobals<GlobalWebOptions>();
      const targetNodeUuid =
        localOpts.targetUuid === undefined
          ? null
          : requireNonEmpty(localOpts.targetUuid, '--target-uuid');
      const action = resolveAction(localOpts.mode, localOpts.action);

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const result = await restoreRecycleItem(session, {
          bookId,
          recycleId,
          targetNodeUuid,
          action,
        });
        if (globalOpts.json) {
          printJson(result);
          return;
        }
        printOk(`Restored recycle item ${recycleId} into book ${bookId}`);
      } finally {
        await session.close();
      }
    });

  const exp = catalog
    .command('export')
    .description('Export a document as Markdown via the web export route')
    .argument('<book-path>', 'owner/book-slug path, e.g. david_li/cli-test-book-1')
    .argument('<doc-slug>', 'document slug')
    .option('--out <path>', 'write markdown to a file instead of stdout')
    .action(async (bookPathArg: string, docSlugArg: string) => {
      const bookPath = requireNonEmpty(bookPathArg, '<book-path>');
      const docSlug = requireNonEmpty(docSlugArg, '<doc-slug>');
      const localOpts = exp.opts<ExportOptions>();
      const globalOpts = exp.optsWithGlobals<GlobalWebOptions>();

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const markdown = await exportDocMarkdown(session, bookPath, docSlug);
        if (localOpts.out) {
          writeFileSync(localOpts.out, markdown, 'utf8');
          if (globalOpts.json) {
            printJson({ out: localOpts.out, bytes: Buffer.byteLength(markdown, 'utf8') });
            return;
          }
          printOk(`Saved ${Buffer.byteLength(markdown, 'utf8')} bytes to ${localOpts.out}`);
          return;
        }
        if (globalOpts.json) {
          printJson({ book_path: bookPath, slug: docSlug, markdown });
          return;
        }
        process.stdout.write(markdown);
      } finally {
        await session.close();
      }
    });

  const batchMove = catalog
    .command('batch-move')
    .description('Batch move catalog nodes from a JSON manifest with dry-run and resume')
    .argument('<manifest>', 'path to JSON array manifest of move items')
    .option('--results <path>', 'JSONL results file path (default: <manifest>.results.jsonl)')
    .option('--dry-run', 'print planned count without executing moves', false)
    .option('--delay <ms>', 'delay in ms between consecutive moves', '0')
    .action(async (manifestArg: string) => {
      const localOpts = batchMove.opts<BatchMoveOptions>();
      const globalOpts = batchMove.optsWithGlobals<GlobalWebOptions>();
      const delayMs = parseNonNegativeInt(localOpts.delay ?? '0', '--delay');
      const resultsPath = localOpts.results ?? `${manifestArg}.results.jsonl`;

      const items = parseBatchManifest(manifestArg);
      const completedKeys = readCompletedKeys(resultsPath);
      const skipped = items.filter((item) => completedKeys.has(item.key));
      const pending = items.filter((item) => !completedKeys.has(item.key));

      if (localOpts.dryRun) {
        const plan = {
          dry_run: true,
          manifest: manifestArg,
          results_file: resultsPath,
          total: items.length,
          skipped: skipped.length,
          pending: pending.length,
          items: pending.map((item) => ({
            key: item.key,
            index: item.index,
            request: item.request,
          })),
        };
        if (globalOpts.json) {
          printJson(plan);
          return;
        }
        printOk(
          `Dry run: ${pending.length} pending, ${skipped.length} skipped, ${items.length} total`
        );
        return;
      }

      if (pending.length === 0) {
        const summary = {
          status: 'ok',
          manifest: manifestArg,
          results_file: resultsPath,
          total: items.length,
          skipped: skipped.length,
          succeeded: 0,
          failed: 0,
          remaining: 0,
        };
        if (globalOpts.json) {
          printJson(summary);
          return;
        }
        printOk(`0 moved, ${skipped.length} skipped, 0 failed`);
        return;
      }

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      let succeeded = 0;

      try {
        for (let i = 0; i < pending.length; i += 1) {
          const item = pending[i];
          if (i > 0 && delayMs > 0) {
            await sleepFn(delayMs);
          }

          try {
            const response = await moveCatalogNode(session, item.request);
            const docIds = Array.isArray(response.meta?.docIds) ? response.meta.docIds : [];
            appendResultRecord(resultsPath, {
              key: item.key,
              index: item.index,
              status: 'ok',
              request: item.request,
              status_code: 200,
              doc_ids: docIds,
              timestamp: new Date().toISOString(),
            });
            succeeded += 1;
          } catch (error) {
            const info = exitCodeForError(error);
            const remaining = pending.length - succeeded;
            appendResultRecord(resultsPath, {
              key: item.key,
              index: item.index,
              status: 'failed',
              request: item.request,
              ...(info.statusCode !== undefined && { status_code: info.statusCode }),
              error: info.message,
              exit_code: info.exitCode,
              timestamp: new Date().toISOString(),
            });

            if (globalOpts.json) {
              printJson({
                status: 'stopped',
                manifest: manifestArg,
                results_file: resultsPath,
                total: items.length,
                skipped: skipped.length,
                succeeded,
                failed: 1,
                remaining,
                stopped_at: {
                  index: item.index,
                  key: item.key,
                  book_id: item.request.book_id,
                  node_uuid: item.request.node_uuid,
                  target_book_id: item.request.target_book_id,
                  ...(info.statusCode !== undefined && { status_code: info.statusCode }),
                  error: info.message,
                  exit_code: info.exitCode,
                },
              });
            }

            throw new CliError(
              `Stopped at #${item.index + 1}/${items.length} (${item.key}): ${info.message} | ok=${succeeded} skipped=${skipped.length} failed=1 remaining=${remaining} | results=${resultsPath}`,
              info.exitCode
            );
          }
        }
      } finally {
        await session.close();
      }

      const summary = {
        status: 'ok',
        manifest: manifestArg,
        results_file: resultsPath,
        total: items.length,
        skipped: skipped.length,
        succeeded,
        failed: 0,
        remaining: 0,
      };
      if (globalOpts.json) {
        printJson(summary);
        return;
      }
      printOk(`${succeeded} moved, ${skipped.length} skipped, 0 failed (results: ${resultsPath})`);
    });
}
