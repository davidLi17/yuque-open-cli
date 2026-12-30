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

export type MoveMode = 'child' | 'sibling';

export const MOVE_MODE_TO_ACTION: Record<MoveMode, string> = {
  child: 'prependChild',
  sibling: 'moveAfter',
};

export interface RecycleItem {
  id: number;
  target_id: number;
  target_type?: string;
  book_id: number;
  created_at?: string;
  updated_at?: string;
  params?: {
    doc?: {
      id?: number;
      title?: string;
      slug?: string;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface RecycleListResponse {
  data?: {
    data?: RecycleItem[];
    total?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface CatalogNodeMutationResponse {
  meta?: {
    toc_updated_at?: string;
    node_uuid?: string | null;
    deletedDocIds?: number[];
    book_id?: number;
    [key: string]: unknown;
  };
  data?: CatalogNode[];
  [key: string]: unknown;
}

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

export function assertOkJson(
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

/** List catalog nodes for a book (`GET /api/catalog_nodes`). */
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

/** Move a catalog node (`PUT /api/catalog_nodes/move`). Returns full `{ meta, data }`. */
export async function moveCatalogNode(
  session: BrowserSession,
  body: CatalogMoveRequest
): Promise<CatalogMoveResponse> {
  const path = '/api/catalog_nodes/move';
  const response = await session.request('PUT', path, body);
  return assertOkJson(response, session, 'PUT', path) as CatalogMoveResponse;
}

/** Copy a catalog node (`PUT /api/catalog_nodes/copy`). Returns full `{ meta, data }`. */
export async function copyCatalogNode(
  session: BrowserSession,
  body: CatalogMoveRequest
): Promise<CatalogMoveResponse> {
  const path = '/api/catalog_nodes/copy';
  const response = await session.request('PUT', path, body);
  return assertOkJson(response, session, 'PUT', path) as CatalogMoveResponse;
}

/** Rename a catalog node / document title (`PUT /api/catalog_nodes` action=edit). */
export async function renameCatalogNode(
  session: BrowserSession,
  params: { bookId: number; nodeUuid: string; title: string; docId?: number }
): Promise<CatalogNodeMutationResponse> {
  const path = '/api/catalog_nodes';
  const body: Record<string, unknown> = {
    book_id: params.bookId,
    format: 'list',
    node_uuid: params.nodeUuid,
    action: 'edit',
    title: params.title,
    ...(params.docId !== undefined && { doc_id: params.docId }),
  };
  const response = await session.request('PUT', path, body);
  return assertOkJson(response, session, 'PUT', path) as CatalogNodeMutationResponse;
}

/** Remove a node from the catalog without deleting the doc (`action=remove`). */
export async function removeCatalogNode(
  session: BrowserSession,
  bookId: number,
  nodeUuid: string
): Promise<CatalogNodeMutationResponse> {
  const path = '/api/catalog_nodes';
  const body = {
    book_id: bookId,
    format: 'list',
    node_uuid: nodeUuid,
    action: 'remove',
  };
  const response = await session.request('PUT', path, body);
  return assertOkJson(response, session, 'PUT', path) as CatalogNodeMutationResponse;
}

/** Move a doc/node to the recycle bin (`action=destroyWithChildren`). Not permanent delete. */
export async function trashCatalogNode(
  session: BrowserSession,
  bookId: number,
  nodeUuid: string,
  withChildren: boolean
): Promise<CatalogNodeMutationResponse> {
  const path = '/api/catalog_nodes';
  const body = {
    book_id: bookId,
    format: 'list',
    node_uuid: nodeUuid,
    action: 'destroyWithChildren',
    has_child: withChildren,
  };
  const response = await session.request('PUT', path, body);
  return assertOkJson(response, session, 'PUT', path) as CatalogNodeMutationResponse;
}

/** Set pinned doc ids for a book (`PUT /api/books/<book_id>`). */
export async function setBookPinnedDocs(
  session: BrowserSession,
  bookId: number,
  pinnedDocIds: number[]
): Promise<Record<string, unknown>> {
  const path = `/api/books/${encodeURIComponent(String(bookId))}`;
  const response = await session.request('PUT', path, { pinned_doc_ids: pinnedDocIds });
  return assertOkJson(response, session, 'PUT', path) as Record<string, unknown>;
}

/** List recycle bin items for a book (`GET /api/books/<book_id>/recycles`). */
export async function listRecycleItems(
  session: BrowserSession,
  bookId: number,
  opts: { offset?: number; limit?: number; query?: string } = {}
): Promise<RecycleListResponse> {
  const params = new URLSearchParams({
    offset: String(opts.offset ?? 0),
    q: opts.query ?? '',
    limit: String(opts.limit ?? 50),
  });
  const path = `/api/books/${encodeURIComponent(String(bookId))}/recycles?${params.toString()}`;
  const response = await session.request('GET', path);
  return assertOkJson(response, session, 'GET', path) as RecycleListResponse;
}

/** Restore a recycled doc back into the book catalog. */
export async function restoreRecycleItem(
  session: BrowserSession,
  params: { bookId: number; recycleId: number; targetNodeUuid: string | null; action: string }
): Promise<Record<string, unknown>> {
  const path = `/api/books/${encodeURIComponent(String(params.bookId))}/recycles/${encodeURIComponent(String(params.recycleId))}/restore`;
  const body = {
    target_node_uuid: params.targetNodeUuid,
    action: params.action,
    insert_to_catalog: true,
  };
  const response = await session.request('PUT', path, body);
  return assertOkJson(response, session, 'PUT', path) as Record<string, unknown>;
}

/** Export a document as Markdown using Yuque's web export route. */
export async function exportDocMarkdown(
  session: BrowserSession,
  bookPath: string,
  docSlug: string
): Promise<string> {
  const cleanBook = bookPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const path = `/${cleanBook}/${encodeURIComponent(docSlug)}/markdown?attachment=true&latexcode=false&anchor=false&linebreak=false`;
  const response = await session.request('GET', path, undefined, { rawText: true });
  const authIssue = detectAuthOrCaptcha(response);
  if (authIssue) {
    throw formatAuthOrCaptchaError(authIssue, session.host);
  }
  if (response.status >= 400) {
    throw new YuqueError(extractErrorMessage(response, 'GET', path), response.status);
  }
  if (typeof response.text !== 'string') {
    throw new YuqueError(
      `GET ${path} did not return markdown text (HTTP ${response.status})`,
      response.status
    );
  }
  return response.text;
}

/** Update a document's public visibility via web session (`PUT /api/docs/<doc_id>`). */
export async function setDocPublicStatus(
  session: BrowserSession,
  docId: number,
  publicLevel: 0 | 1
): Promise<{ data?: { id?: number; public?: number; type?: string; [key: string]: unknown } }> {
  const path = `/api/docs/${encodeURIComponent(String(docId))}`;
  const response = await session.request('PUT', path, { public: publicLevel });
  return assertOkJson(response, session, 'PUT', path) as {
    data?: { id?: number; public?: number; type?: string; [key: string]: unknown };
  };
}
