import { UsageError, YuqueError } from '../../errors.js';
import { assertOkJson } from './catalog.js';
import type { BrowserSession } from '../ego-browser.js';

export interface WebUserSummary {
  id: number;
  login: string;
  name: string;
}

export interface BookStackBook {
  id: number;
  name?: string;
  slug?: string;
  [key: string]: unknown;
}

export interface BookStackItem {
  id: number;
  name: string;
  rank: number | null;
  is_default: boolean | null;
  display_type?: number;
  doc_order_type?: number;
  books?: BookStackBook[];
  [key: string]: unknown;
}

export interface StackMovePayload {
  sourceStackId: number;
  targetStackId: number;
  sourceBookIds: number[];
  targetBookIds: number[];
}

export interface StackMoveOptions {
  bookId: number;
  targetStackId: number;
  beforeBookId?: number;
  afterBookId?: number;
  position?: number;
}

/**
 * Fetch minimal authenticated web user summary (`GET /api/mine`).
 * Only projects non-sensitive identity fields (id, login, name).
 */
export async function getWebAuthStatus(session: BrowserSession): Promise<WebUserSummary> {
  const path = '/api/mine';
  const response = await session.request('GET', path);
  const payload = assertOkJson(response, session, 'GET', path) as {
    data?: { id?: unknown; login?: unknown; name?: unknown };
  };
  const data = payload.data;
  if (
    !data ||
    typeof data.id !== 'number' ||
    typeof data.login !== 'string' ||
    typeof data.name !== 'string'
  ) {
    throw new YuqueError(`GET ${path} returned unexpected user payload`, response.status);
  }
  return { id: data.id, login: data.login, name: data.name };
}

/** Fetch personal book stacks / groups (`GET /api/mine/book_stacks`). */
export async function listBookStacks(session: BrowserSession): Promise<BookStackItem[]> {
  const path = '/api/mine/book_stacks';
  const response = await session.request('GET', path);
  const payload = assertOkJson(response, session, 'GET', path) as { data?: unknown };
  if (!Array.isArray(payload.data)) {
    throw new YuqueError(
      `GET ${path} returned unexpected payload: missing data array`,
      response.status
    );
  }
  return payload.data as BookStackItem[];
}

/**
 * Compute full `sourceBookIds` and `targetBookIds` arrays from current stacks,
 * moving only `bookId` while keeping every other book's exact relative order.
 */
export function computeStackMovePayload(
  stacks: BookStackItem[],
  opts: StackMoveOptions
): StackMovePayload {
  const sourceStack = stacks.find((stack) =>
    (stack.books ?? []).some((book) => book.id === opts.bookId)
  );
  if (!sourceStack) {
    throw new YuqueError(`Book ${opts.bookId} was not found in any book stack`, 404);
  }
  const targetStack = stacks.find((stack) => stack.id === opts.targetStackId);
  if (!targetStack) {
    throw new YuqueError(`Target book stack ${opts.targetStackId} was not found`, 404);
  }

  const sameStack = sourceStack.id === targetStack.id;
  const sourceRemaining = (sourceStack.books ?? [])
    .map((book) => book.id)
    .filter((id) => id !== opts.bookId);
  const targetBase = sameStack
    ? [...sourceRemaining]
    : (targetStack.books ?? []).map((book) => book.id).filter((id) => id !== opts.bookId);

  let insertIndex = targetBase.length;
  if (opts.beforeBookId !== undefined) {
    const idx = targetBase.indexOf(opts.beforeBookId);
    if (idx === -1) {
      throw new UsageError(
        `--before book ${opts.beforeBookId} is not in target stack ${targetStack.id}`
      );
    }
    insertIndex = idx;
  } else if (opts.afterBookId !== undefined) {
    const idx = targetBase.indexOf(opts.afterBookId);
    if (idx === -1) {
      throw new UsageError(
        `--after book ${opts.afterBookId} is not in target stack ${targetStack.id}`
      );
    }
    insertIndex = idx + 1;
  } else if (opts.position !== undefined) {
    insertIndex = Math.max(0, Math.min(opts.position, targetBase.length));
  }

  targetBase.splice(insertIndex, 0, opts.bookId);

  return {
    sourceStackId: sourceStack.id,
    targetStackId: targetStack.id,
    sourceBookIds: sameStack ? targetBase : sourceRemaining,
    targetBookIds: targetBase,
  };
}

/** Move or reorder a book within/across stacks (`PUT /api/mine/book_stack/move`). */
export async function moveBookInStacks(
  session: BrowserSession,
  payload: StackMovePayload
): Promise<unknown> {
  const path = '/api/mine/book_stack/move';
  const response = await session.request('PUT', path, payload);
  return assertOkJson(response, session, 'PUT', path);
}

/** Pin a book into the dashboard common-used list (`POST /api/quick_links`). */
export async function addBookCommonUsed(
  session: BrowserSession,
  bookId: number,
  title: string
): Promise<unknown> {
  const path = '/api/quick_links';
  const body = {
    title,
    url: `/go/book/${bookId}`,
    target_id: bookId,
    type: 'Book',
    target_type: 'Book',
    ref_id: 'dashboard_books',
  };
  const response = await session.request('POST', path, body);
  return assertOkJson(response, session, 'POST', path);
}

/** Remove a book from the dashboard common-used list (`DELETE /api/quick_links`). */
export async function removeBookCommonUsed(
  session: BrowserSession,
  bookId: number
): Promise<unknown> {
  const path = '/api/quick_links';
  const body = {
    target_id: bookId,
    target_type: 'Book',
  };
  const response = await session.request('DELETE', path, body);
  return assertOkJson(response, session, 'DELETE', path);
}
