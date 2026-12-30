import { Command } from 'commander';
import { resolveHost, resolveTimeoutMs } from '../config.js';
import { UsageError, YuqueError } from '../errors.js';
import { printJson, printOk, printTable } from '../output.js';
import {
  addBookCommonUsed,
  computeStackMovePayload,
  getWebAuthStatus,
  listBookStacks,
  moveBookInStacks,
  removeBookCommonUsed,
} from '../client/api/web.js';
import {
  captureEgoLoginQr,
  openEgoBrowserSession,
  type CaptureQrFn,
  type OpenSessionFn,
} from '../client/ego-browser.js';

interface GlobalWebOptions {
  host?: string;
  timeout?: string;
  json?: boolean;
}

interface WebLoginOptions {
  qr?: string;
  agreeTerms?: boolean;
}

interface StackMoveCmdOptions {
  before?: string;
  after?: string;
  position?: string;
}

interface BookCommonCmdOptions {
  title?: string;
  remove?: boolean;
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

export function registerWebCommands(
  program: Command,
  deps: { openSession?: OpenSessionFn; captureQr?: CaptureQrFn } = {}
): void {
  const openSession = deps.openSession ?? openEgoBrowserSession;
  const captureQr = deps.captureQr ?? captureEgoLoginQr;

  const web = program
    .command('web')
    .description('Web-session status, QR login, and book stack commands via ego-browser');

  const status = web
    .command('status')
    .description('Check whether ego lite is logged in to Yuque')
    .action(async () => {
      const globalOpts = status.optsWithGlobals<GlobalWebOptions>();
      const host = resolveHost(globalOpts.host);
      const session = await openSession({
        host,
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const user = await getWebAuthStatus(session);
        if (globalOpts.json) {
          printJson({ logged_in: true, ...user, host });
          return;
        }
        printOk(`Logged in as ${user.name} (${user.login}, id=${user.id})`);
      } finally {
        await session.close();
      }
    });

  const login = web
    .command('login')
    .description('Save the WeChat login QR code image when logged out (requires --agree-terms)')
    .option('--qr <path>', 'output path for the WeChat login QR code PNG image')
    .option('--agree-terms', 'explicitly confirm Yuque terms of service before showing QR', false)
    .action(async () => {
      const localOpts = login.opts<WebLoginOptions>();
      const globalOpts = login.optsWithGlobals<GlobalWebOptions>();
      if (!localOpts.qr || localOpts.qr.trim() === '') {
        throw new UsageError('--qr <path> is required to save the login QR code image');
      }
      if (!localOpts.agreeTerms) {
        throw new UsageError(
          'You must pass --agree-terms to confirm Yuque terms of service before displaying or saving the login QR code.'
        );
      }

      const result = await captureQr({
        host: resolveHost(globalOpts.host),
        qrPath: localOpts.qr.trim(),
        agreeTerms: true,
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      if (globalOpts.json) {
        printJson(result);
        return;
      }
      if (result.status === 'already_logged_in') {
        printOk('Already logged in to Yuque in ego lite (no QR code needed)');
        return;
      }
      printOk(`Saved login QR code to ${result.qrPath} — scan with WeChat on your phone`);
    });

  const stacks = web
    .command('stacks')
    .description('List personal book stacks/groups (read-only)')
    .action(async () => {
      const globalOpts = stacks.optsWithGlobals<GlobalWebOptions>();
      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const items = await listBookStacks(session);
        if (globalOpts.json) {
          printJson(items);
          return;
        }
        printTable(items, [
          { key: 'id', header: 'ID' },
          { key: 'name', header: 'NAME' },
          { key: 'books', header: 'BOOKS', format: (s) => String((s.books ?? []).length) },
          { key: 'rank', header: 'RANK', format: (s) => String(s.rank ?? '') },
          { key: 'is_default', header: 'DEFAULT', format: (s) => (s.is_default ? 'yes' : '') },
        ]);
      } finally {
        await session.close();
      }
    });

  const stackMove = web
    .command('stack-move')
    .description('Move a book to a stack or reorder it inside its stack (preserves other books)')
    .argument('<book-id>', 'numeric book id to move or reorder')
    .argument('<target-stack-id>', 'numeric target stack id (same stack id to reorder in place)')
    .option('--before <book-id>', 'place before this book id in the target stack')
    .option('--after <book-id>', 'place after this book id in the target stack')
    .option('--position <index>', '0-based target index in the target stack')
    .action(async (bookIdArg: string, targetStackIdArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const targetStackId = parsePositiveInt(targetStackIdArg, '<target-stack-id>');
      const localOpts = stackMove.opts<StackMoveCmdOptions>();
      const globalOpts = stackMove.optsWithGlobals<GlobalWebOptions>();

      const placementFlags = [localOpts.before, localOpts.after, localOpts.position].filter(
        (v) => v !== undefined
      );
      if (placementFlags.length > 1) {
        throw new UsageError('--before, --after, and --position are mutually exclusive');
      }
      const beforeBookId =
        localOpts.before === undefined ? undefined : parsePositiveInt(localOpts.before, '--before');
      const afterBookId =
        localOpts.after === undefined ? undefined : parsePositiveInt(localOpts.after, '--after');
      const position =
        localOpts.position === undefined
          ? undefined
          : parseNonNegativeInt(localOpts.position, '--position');

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const currentStacks = await listBookStacks(session);
        const payload = computeStackMovePayload(currentStacks, {
          bookId,
          targetStackId,
          beforeBookId,
          afterBookId,
          position,
        });
        await moveBookInStacks(session, payload);
        if (globalOpts.json) {
          printJson(payload);
          return;
        }
        const index = payload.targetBookIds.indexOf(bookId);
        if (payload.sourceStackId === payload.targetStackId) {
          printOk(`Reordered book ${bookId} inside stack ${targetStackId} -> index ${index}`);
        } else {
          printOk(
            `Moved book ${bookId} from stack ${payload.sourceStackId} -> stack ${targetStackId} (index ${index})`
          );
        }
      } finally {
        await session.close();
      }
    });

  const bookCommon = web
    .command('book-common')
    .description('Add or remove a book from the dashboard common-used list')
    .argument('<book-id>', 'numeric book id')
    .option('--title <name>', 'book title (defaults to name from book stacks when adding)')
    .option('--remove', 'remove from common-used list instead of adding', false)
    .action(async (bookIdArg: string) => {
      const bookId = parsePositiveInt(bookIdArg, '<book-id>');
      const localOpts = bookCommon.opts<BookCommonCmdOptions>();
      const globalOpts = bookCommon.optsWithGlobals<GlobalWebOptions>();

      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        if (localOpts.remove) {
          const result = await removeBookCommonUsed(session, bookId);
          if (globalOpts.json) {
            printJson(result);
            return;
          }
          printOk(`Removed book ${bookId} from common-used list`);
          return;
        }

        let title = localOpts.title?.trim();
        if (!title) {
          const currentStacks = await listBookStacks(session);
          const found = currentStacks
            .flatMap((stack) => stack.books ?? [])
            .find((book) => book.id === bookId);
          if (!found || typeof found.name !== 'string' || found.name.trim() === '') {
            throw new YuqueError(`Book ${bookId} not found in stacks — pass --title <name>`, 404);
          }
          title = found.name;
        }

        const result = await addBookCommonUsed(session, bookId, title);
        if (globalOpts.json) {
          printJson(result);
          return;
        }
        printOk(`Added book ${bookId} (${title}) to common-used list`);
      } finally {
        await session.close();
      }
    });
}
