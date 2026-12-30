import { YuqueError } from '../../errors.js';
import { assertOkJson } from './catalog.js';
import type { BrowserSession } from '../ego-browser.js';

export interface WebUserSummary {
  id: number;
  login: string;
  name: string;
}

export interface BookStackItem {
  id: number;
  name: string;
  rank: number | null;
  is_default: boolean | null;
  display_type?: number;
  doc_order_type?: number;
  books?: unknown[];
  [key: string]: unknown;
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
