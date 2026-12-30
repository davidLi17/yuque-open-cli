import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { Command } from 'commander';
import { resolveHost, resolveTimeoutMs } from '../config.js';
import { CliError, UsageError, YuqueError, exitCodeForStatus } from '../errors.js';
import { printJson, printOk, printTable } from '../output.js';
import { listCatalogNodes, moveCatalogNode } from '../client/api/catalog.js';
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

interface CatalogMoveOptions {
  targetBook?: string;
  targetUuid?: string;
  action?: string;
  withChildren?: boolean;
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

    let action = 'prependChild';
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
        action,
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

export function registerCatalogCommands(
  program: Command,
  deps: { openSession?: OpenSessionFn; sleepFn?: (ms: number) => Promise<void> } = {}
): void {
  const openSession = deps.openSession ?? openEgoBrowserSession;
  const sleepFn = deps.sleepFn ?? sleep;

  const catalog = program
    .command('catalog')
    .description('Read and move book catalog nodes via ego-browser web login (no API token)');

  const list = catalog
    .command('list')
    .description('List catalog nodes of a book with uuid, level, parent_uuid, and doc_id')
    .argument('<book-id>', 'numeric Yuque book id')
    .action(async (bookIdArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const opts = list.optsWithGlobals<GlobalWebOptions>();
      const host = resolveHost(opts.host);
      const timeoutMs = resolveTimeoutMs(opts.timeout);

      const session = await openSession({ host, timeoutMs });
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

  const move = catalog
    .command('move')
    .description('Move a single catalog node to another book or parent node')
    .argument('<book-id>', 'source book numeric id')
    .argument('<node-uuid>', 'source catalog node uuid (from `yuque catalog list`)')
    .option('--target-book <id>', 'target book numeric id (defaults to source <book-id>)')
    .option('--target-uuid <uuid>', 'target group or doc uuid (omit to move to book root)')
    .option('--action <action>', 'move action (default: prependChild)', 'prependChild')
    .option('--with-children', 'also move child nodes (default: false)', false)
    .action(async (bookIdArg: string, nodeUuidArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const nodeUuid = requireNonEmpty(nodeUuidArg, '<node-uuid>');
      const localOpts = move.opts<CatalogMoveOptions>();
      const globalOpts = move.optsWithGlobals<GlobalWebOptions>();

      const targetBookId =
        localOpts.targetBook === undefined
          ? bookId
          : parsePositiveInt(localOpts.targetBook, '--target-book');
      const targetUuid =
        localOpts.targetUuid === undefined
          ? null
          : requireNonEmpty(localOpts.targetUuid, '--target-uuid');
      const action = requireNonEmpty(localOpts.action ?? 'prependChild', '--action');

      const host = resolveHost(globalOpts.host);
      const timeoutMs = resolveTimeoutMs(globalOpts.timeout);
      const payload: CatalogMoveRequest = {
        book_id: bookId,
        node_uuid: nodeUuid,
        target_uuid: targetUuid,
        action,
        target_book_id: targetBookId,
        with_children: Boolean(localOpts.withChildren),
        insert_to_catalog: true,
      };

      const session = await openSession({ host, timeoutMs });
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
          targetUuid === null
            ? `book ${targetBookId} root`
            : `book ${targetBookId} target ${targetUuid}`;
        printOk(`Moved ${nodeUuid} from book ${bookId} to ${targetDesc}${idSuffix}`);
      } finally {
        await session.close();
      }
    });

  const batchMove = catalog
    .command('batch-move')
    .description('Batch move catalog nodes from a JSON manifest with dry-run and resume')
    .argument('<manifest>', 'path to JSON array manifest of move items')
    .option('--results <path>', 'JSONL results file path (default: <manifest>.results.jsonl)')
    .option('--dry-run', 'print planned requests without executing moves', false)
    .option('--delay <ms>', 'delay in ms between consecutive moves (default: 0)', '0')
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
          `Dry run: ${pending.length} to move, ${skipped.length} already completed, ${items.length} total`
        );
        printTable(
          pending.map((item) => ({
            index: item.index + 1,
            key: item.key,
            book_id: item.request.book_id,
            node_uuid: item.request.node_uuid,
            target_book_id: item.request.target_book_id,
            target_uuid: item.request.target_uuid ?? '',
            with_children: String(item.request.with_children),
          })),
          [
            { key: 'index', header: '#' },
            { key: 'key', header: 'KEY' },
            { key: 'book_id', header: 'BOOK' },
            { key: 'node_uuid', header: 'NODE_UUID' },
            { key: 'target_book_id', header: 'TARGET_BOOK' },
            { key: 'target_uuid', header: 'TARGET_UUID' },
            { key: 'with_children', header: 'CHILDREN' },
          ]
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
        printOk(`Nothing to move: all ${items.length} items are already completed`);
        return;
      }

      const host = resolveHost(globalOpts.host);
      const timeoutMs = resolveTimeoutMs(globalOpts.timeout);
      const session = await openSession({ host, timeoutMs });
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
              `Batch move stopped at item #${item.index + 1}/${items.length} (key=${item.key}, ` +
                `book=${item.request.book_id}, node=${item.request.node_uuid}, target_book=${item.request.target_book_id}): ` +
                `${info.message}. Succeeded: ${succeeded}, skipped: ${skipped.length}, remaining: ${remaining}. ` +
                `Results saved to ${resultsPath}; re-run the same command to resume.`,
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
      printOk(
        `Batch move complete: ${succeeded} moved, ${skipped.length} skipped, ${items.length} total (results: ${resultsPath})`
      );
    });
}
