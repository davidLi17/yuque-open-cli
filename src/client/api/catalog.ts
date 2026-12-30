import { YuqueError, statusHint } from '../../errors.js';
import {
  detectAuthOrCaptcha,
  formatAuthOrCaptchaError,
  type BrowserResponse,
  type BrowserSession,
  type CatalogMoveRequest,
  type CatalogMoveResponse,
  type CatalogNode,
} from '../ego-browser.js';

function extractErrorMessage(response: BrowserResponse, method: string, path: string): string {
  const json = response.json as { message?: unknown; error?: unknown } | undefined;
  const serverMsg =
    typeof json?.message === 'string' && json.message.trim() !== ''
      ? json.message.trim()
      : typeof json?.error === 'string' && json.error.trim() !== ''
        ? json.error.trim()
        : undefined;
  const base = `${method} ${path} failed with HTTP ${response.status}`;
  const hint = statusHint(response.status);
  if (serverMsg && hint) return `${base}: ${serverMsg} (${hint})`;
  if (serverMsg) return `${base}: ${serverMsg}`;
  if (hint) return `${base} (${hint})`;
  return base;
}

function assertOkJson(
  response: BrowserResponse,
  session: BrowserSession,
  method: string,
  path: string
): unknown {
  const authIssue = detectAuthOrCaptcha(response);
  if (authIssue) {
    throw formatAuthOrCaptchaError(authIssue, session.host);
  }
  if (response.status >= 400) {
    throw new YuqueError(extractErrorMessage(response, method, path), response.status);
  }
  if (response.json === undefined) {
    throw new YuqueError(
      `${method} ${path} returned a non-JSON response (HTTP ${response.status}). Ensure you are signed in to ${session.host} in ego lite.`,
      response.status
    );
  }
  return response.json;
}

/**
 * List catalog nodes for a book using the web login session (`GET /api/catalog_nodes`).
 */
export async function listCatalogNodes(
  session: BrowserSession,
  bookId: number
): Promise<CatalogNode[]> {
  const path = `/api/catalog_nodes?book_id=${encodeURIComponent(String(bookId))}`;
  const response = await session.request('GET', path);
  const payload = assertOkJson(response, session, 'GET', path) as { data?: unknown };
  if (!Array.isArray(payload.data)) {
    throw new YuqueError(
      `GET ${path} returned unexpected payload: missing data array`,
      response.status
    );
  }
  return payload.data as CatalogNode[];
}

/**
 * Move a catalog node (within or across books) using the web login session
 * (`PUT /api/catalog_nodes/move`). Returns the full API payload including `meta.docIds`.
 */
export async function moveCatalogNode(
  session: BrowserSession,
  body: CatalogMoveRequest
): Promise<CatalogMoveResponse> {
  const path = '/api/catalog_nodes/move';
  const response = await session.request('PUT', path, body);
  return assertOkJson(response, session, 'PUT', path) as CatalogMoveResponse;
}
