import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError, CliError, YuqueError, exitCodeForStatus } from '../../src/errors.js';
import { registerCatalogCommands, type BatchResultRecord } from '../../src/commands/catalog.js';
import type {
  BrowserResponse,
  BrowserSession,
  OpenSessionFn,
} from '../../src/client/ego-browser.js';

interface RecordedCall {
  method: 'GET' | 'PUT';
  path: string;
  body?: unknown;
}

function createFakeProgram(openSession: OpenSessionFn, sleepFn?: (ms: number) => Promise<void>) {
  const program = new Command('yuque');
  program.option('--host <host>').option('--json').option('--timeout <ms>').exitOverride();
  registerCatalogCommands(program, { openSession, sleepFn });
  return async (args: string[]): Promise<number> => {
    try {
      await program.parseAsync(['node', 'yuque', ...args]);
      return 0;
    } catch (error) {
      if (error instanceof CliError) {
        process.stderr.write(`yuque: ${error.message}\n`);
        return error.exitCode;
      }
      if (error instanceof YuqueError) {
        process.stderr.write(`yuque: ${error.message}\n`);
        return exitCodeForStatus(error.statusCode);
      }
      throw error;
    }
  };
}

let dir: string;
let stdout: string;
let stderr: string;
let calls: RecordedCall[];
let closeCount: number;
let openCount: number;

function makeSession(
  handler: (method: 'GET' | 'PUT', path: string, body?: unknown) => Promise<BrowserResponse>
): OpenSessionFn {
  return ({ host }) => {
    openCount += 1;
    const session: BrowserSession = {
      host,
      request(method, path, body) {
        calls.push({ method, path, body });
        return handler(method, path, body);
      },
      close() {
        closeCount += 1;
        return Promise.resolve();
      },
    };
    return Promise.resolve(session);
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yuque-catalog-'));
  stdout = '';
  stderr = '';
  calls = [];
  closeCount = 0;
  openCount = 0;
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('catalog list', () => {
  it('requests GET /api/catalog_nodes and prints uuid, level, parent_uuid, doc_id', async () => {
    const nodes = [
      {
        type: 'TITLE',
        title: 'Group A',
        uuid: 'grp-1',
        parent_uuid: null,
        level: 0,
        doc_id: null,
      },
      {
        type: 'DOC',
        title: 'Doc 1',
        uuid: 'doc-1',
        parent_uuid: 'grp-1',
        level: 1,
        doc_id: 101,
      },
    ];
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/catalog_nodes?book_id=87149257',
          contentType: 'application/json',
          json: { data: nodes },
        })
      )
    );

    expect(await run(['catalog', 'list', '87149257'])).toBe(0);
    expect(calls).toEqual([
      { method: 'GET', path: '/api/catalog_nodes?book_id=87149257', body: undefined },
    ]);
    expect(stdout).toContain('grp-1');
    expect(stdout).toContain('doc-1');
    expect(stdout).toContain('Group A');
    expect(stdout).toContain('Doc 1');
    expect(stdout).toContain('101');
    expect(closeCount).toBe(1);

    stdout = '';
    expect(await run(['catalog', 'list', '87149257', '--json'])).toBe(0);
    expect(JSON.parse(stdout)).toEqual(nodes);
    expect(closeCount).toBe(2);
  });

  it('rejects invalid book id with exit 2 without opening browser', async () => {
    const run = createFakeProgram(
      makeSession(() => Promise.reject(new Error('should not be called')))
    );
    expect(await run(['catalog', 'list', 'abc'])).toBe(2);
    expect(openCount).toBe(0);
    expect(stderr).toContain('positive integer');
  });

  it('returns exit 3 with clear message when not logged in and never prints cookies', async () => {
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 401,
          url: 'https://www.yuque.com/api/catalog_nodes?book_id=87149257',
          contentType: 'application/json',
          json: { message: 'Unauthorized' },
        })
      )
    );
    expect(await run(['catalog', 'list', '87149257'])).toBe(3);
    expect(stderr).toMatch(/Not logged in to Yuque in ego lite/i);
    expect(stderr).not.toContain('yuque_ctoken');
    expect(stdout).not.toContain('yuque_ctoken');
    expect(closeCount).toBe(1);
  });

  it('propagates AuthError when ego-browser session fails login check on open', async () => {
    const run = createFakeProgram(() =>
      Promise.reject(new AuthError('Not logged in to Yuque in ego lite for https://www.yuque.com.'))
    );
    expect(await run(['catalog', 'list', '87149257'])).toBe(3);
    expect(stderr).toContain('Not logged in to Yuque in ego lite');
  });
});

describe('catalog move', () => {
  it('sends PUT /api/catalog_nodes/move with exact payload and preserves meta.docIds in --json', async () => {
    const responsePayload = { meta: { docIds: [201, 202] }, data: [] };
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/catalog_nodes/move',
          contentType: 'application/json',
          json: responsePayload,
        })
      )
    );

    expect(
      await run([
        'catalog',
        'move',
        '58402406',
        'ZEkZnErf8R1FsAse',
        '--target-book',
        '56684116',
        '--target-uuid',
        'grp-target',
        '--with-children',
        '--json',
      ])
    ).toBe(0);

    expect(calls).toEqual([
      {
        method: 'PUT',
        path: '/api/catalog_nodes/move',
        body: {
          book_id: 58402406,
          node_uuid: 'ZEkZnErf8R1FsAse',
          target_uuid: 'grp-target',
          action: 'prependChild',
          target_book_id: 56684116,
          with_children: true,
          insert_to_catalog: true,
        },
      },
    ]);
    expect(JSON.parse(stdout)).toEqual(responsePayload);
    expect(closeCount).toBe(1);
  });

  it('defaults target_book_id to source, target_uuid to null, and with_children to false', async () => {
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/catalog_nodes/move',
          contentType: 'application/json',
          json: { meta: { docIds: [301] }, data: [] },
        })
      )
    );

    expect(await run(['catalog', 'move', '58402406', 'node-1'])).toBe(0);
    expect(calls[0].body).toEqual({
      book_id: 58402406,
      node_uuid: 'node-1',
      target_uuid: null,
      action: 'prependChild',
      target_book_id: 58402406,
      with_children: false,
      insert_to_catalog: true,
    });
    expect(stdout).toContain('301');
  });
});

describe('catalog batch-move', () => {
  const sampleManifest = [
    { book_id: 1, node_uuid: 'n1', target_book_id: 2, with_children: true },
    { book_id: 1, node_uuid: 'n2', target_book_id: 2, target_uuid: 'grp-2' },
    { id: 'custom-3', book_id: 1, node_uuid: 'n3', target_book_id: 3 },
  ];

  function writeManifest(items: unknown = sampleManifest): string {
    const path = join(dir, 'manifest.json');
    writeFileSync(path, JSON.stringify(items, null, 2), 'utf8');
    return path;
  }

  function readResults(path: string): BatchResultRecord[] {
    return readFileSync(path, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as BatchResultRecord);
  }

  it('supports --dry-run without opening browser or writing results', async () => {
    const manifestPath = writeManifest();
    const resultsPath = join(dir, 'out.jsonl');
    const run = createFakeProgram(
      makeSession(() => Promise.reject(new Error('should not open browser')))
    );

    expect(
      await run([
        'catalog',
        'batch-move',
        manifestPath,
        '--results',
        resultsPath,
        '--dry-run',
        '--json',
      ])
    ).toBe(0);

    expect(openCount).toBe(0);
    expect(existsSync(resultsPath)).toBe(false);
    const plan = JSON.parse(stdout) as { dry_run: boolean; pending: number; skipped: number };
    expect(plan).toMatchObject({ dry_run: true, total: 3, pending: 3, skipped: 0 });
  });

  it('records each item, stops on 429 rate limit, and resumes skipping completed items', async () => {
    const manifestPath = writeManifest();
    const resultsPath = join(dir, 'results.jsonl');
    const sleepCalls: number[] = [];
    let attempt = 0;

    // First run: item 1 succeeds, item 2 hits 429 -> stop immediately before item 3.
    const run1 = createFakeProgram(
      makeSession((_method, _path, body) => {
        attempt += 1;
        const req = body as { node_uuid: string };
        if (req.node_uuid === 'n2') {
          return Promise.resolve({
            status: 429,
            url: 'https://www.yuque.com/api/catalog_nodes/move',
            contentType: 'application/json',
            json: { message: 'too many requests' },
          });
        }
        return Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/catalog_nodes/move',
          contentType: 'application/json',
          json: { meta: { docIds: [attempt * 10] }, data: [] },
        });
      }),
      (ms) => {
        sleepCalls.push(ms);
        return Promise.resolve();
      }
    );

    expect(
      await run1([
        'catalog',
        'batch-move',
        manifestPath,
        '--results',
        resultsPath,
        '--delay',
        '50',
        '--json',
      ])
    ).toBe(5);

    expect(calls.map((c) => (c.body as { node_uuid: string }).node_uuid)).toEqual(['n1', 'n2']);
    expect(sleepCalls).toEqual([50]);
    expect(closeCount).toBe(1);
    expect(stderr).toContain('item #2/3');
    expect(stderr).toContain('1:n2');
    expect(stderr).toContain('too many requests');

    const stoppedSummary = JSON.parse(stdout) as {
      status: string;
      succeeded: number;
      remaining: number;
      stopped_at: { key: string; status_code: number };
    };
    expect(stoppedSummary).toMatchObject({
      status: 'stopped',
      succeeded: 1,
      skipped: 0,
      remaining: 2,
      stopped_at: { key: '1:n2', status_code: 429 },
    });

    const recordsAfterRun1 = readResults(resultsPath);
    expect(recordsAfterRun1.map((r) => [r.key, r.status])).toEqual([
      ['1:n1', 'ok'],
      ['1:n2', 'failed'],
    ]);

    // Second run: skips n1, retries n2 and executes n3.
    calls = [];
    stdout = '';
    stderr = '';
    closeCount = 0;

    const run2 = createFakeProgram(
      makeSession((_method, _path, body) => {
        const req = body as { node_uuid: string };
        return Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/catalog_nodes/move',
          contentType: 'application/json',
          json: { meta: { docIds: [req.node_uuid === 'n2' ? 20 : 30] }, data: [] },
        });
      })
    );

    expect(await run2(['catalog', 'batch-move', manifestPath, '--results', resultsPath])).toBe(0);
    expect(calls.map((c) => (c.body as { node_uuid: string }).node_uuid)).toEqual(['n2', 'n3']);
    expect(stdout).toContain('2 moved, 1 skipped, 3 total');
    expect(closeCount).toBe(1);

    // Third run: everything completed -> does not even open browser.
    openCount = 0;
    stdout = '';
    expect(await run2(['catalog', 'batch-move', manifestPath, '--results', resultsPath])).toBe(0);
    expect(openCount).toBe(0);
    expect(stdout).toContain('already completed');
  });

  it('rejects duplicate keys and corrupted results JSONL with exit 2', async () => {
    const dupManifest = writeManifest([
      { book_id: 1, node_uuid: 'n1' },
      { book_id: 1, node_uuid: 'n1' },
    ]);
    const run = createFakeProgram(makeSession(() => Promise.reject(new Error('should not open'))));
    expect(await run(['catalog', 'batch-move', dupManifest])).toBe(2);
    expect(stderr).toContain('duplicate key');

    stderr = '';
    const goodManifest = writeManifest();
    const badResults = join(dir, 'bad.jsonl');
    writeFileSync(badResults, '{not valid json\n', 'utf8');
    expect(await run(['catalog', 'batch-move', goodManifest, '--results', badResults])).toBe(2);
    expect(stderr).toContain('corrupted JSONL');
    expect(openCount).toBe(0);
  });
});
