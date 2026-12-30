import { CliError, UsageError } from '../errors.js';

export interface GuardableDoc {
  type?: unknown;
  format?: unknown;
  body?: unknown;
  body_lake?: unknown;
  word_count?: unknown;
  slug?: unknown;
}

export interface PreservedBody {
  body: string;
  format: string;
  field: 'body_lake' | 'body';
}

const UNSUPPORTED_TYPES = new Set(['table', 'sheet', 'board', 'thread']);
const UNSUPPORTED_FORMATS = new Set([
  'laketable',
  'lakesheet',
  'lakeboard',
  'table',
  'sheet',
  'board',
]);

function normalizeToken(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * Prepare a metadata-only doc update so Yuque's Open API does not wipe body/body_lake.
 * Refuses non-writable doc types (Table/Sheet/Board/Thread) and unreadable bodies.
 */
export function prepareMetadataOnlyUpdate(doc: GuardableDoc, label: string): PreservedBody {
  const docType = normalizeToken(doc.type);
  const docFormat = normalizeToken(doc.format);

  if (UNSUPPORTED_TYPES.has(docType) || UNSUPPORTED_FORMATS.has(docFormat)) {
    const kind = docType || docFormat;
    throw new UsageError(
      `Refusing metadata-only update for ${kind} doc ${label}: Yuque Open API clears content when body is omitted and cannot rewrite ${kind} bodies. ` +
        `Use \`yuque catalog public\` (visibility) or \`yuque catalog rename\` (title) via web session instead.`
    );
  }

  if (typeof doc.body_lake === 'string' && doc.body_lake !== '') {
    return { body: doc.body_lake, format: 'lake', field: 'body_lake' };
  }

  if (typeof doc.body === 'string' && doc.body !== '') {
    const format = docFormat === 'html' ? 'html' : docFormat === 'lake' ? 'lake' : 'markdown';
    return { body: doc.body, format, field: 'body' };
  }

  const wordCount = typeof doc.word_count === 'number' ? doc.word_count : 0;
  const hasReadableEmptyBody =
    wordCount === 0 && (typeof doc.body_lake === 'string' || typeof doc.body === 'string');
  if (hasReadableEmptyBody) {
    if (typeof doc.body_lake === 'string') {
      return { body: '', format: 'lake', field: 'body_lake' };
    }
    const format = docFormat === 'html' ? 'html' : docFormat === 'lake' ? 'lake' : 'markdown';
    return { body: '', format, field: 'body' };
  }

  throw new CliError(
    `Refusing metadata-only update for ${label}: could not read original body/body_lake, so aborting to avoid wiping document content.`,
    1
  );
}

/**
 * Verify that the re-read document body after a metadata-only update matches
 * the original content verbatim.
 */
export function assertBodyPreserved(
  updatedDoc: GuardableDoc,
  preserved: PreservedBody,
  label: string
): void {
  const actualRaw =
    preserved.field === 'body_lake' ? (updatedDoc.body_lake ?? updatedDoc.body) : updatedDoc.body;
  const actual = typeof actualRaw === 'string' ? actualRaw : '';
  if (actual !== preserved.body) {
    throw new CliError(
      `Post-update verification failed for ${label}: ${preserved.field} changed after metadata update ` +
        `(expected ${preserved.body.length} chars, got ${actual.length} chars).`,
      1
    );
  }
}
