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
    expect(stderr).toContain('#2/3');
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
    expect(stdout).toContain('2 moved, 1 skipped, 0 failed');
    expect(closeCount).toBe(1);

    // Third run: everything completed -> does not even open browser.
    openCount = 0;
    stdout = '';
    expect(await run2(['catalog', 'batch-move', manifestPath, '--results', resultsPath])).toBe(0);
    expect(openCount).toBe(0);
    expect(stdout).toContain('0 moved, 3 skipped, 0 failed');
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

describe('extended catalog commands', () => {
  it('maps --mode sibling to moveAfter and --mode child to prependChild', async () => {
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/catalog_nodes/move',
          contentType: 'application/json',
          json: { meta: { docIds: [] }, data: [] },
        })
      )
    );

    expect(
      await run(['catalog', 'move', '1', 'n1', '--target-uuid', 't1', '--mode', 'sibling'])
    ).toBe(0);
    expect(calls[0].body).toMatchObject({ action: 'moveAfter', target_uuid: 't1' });

    expect(
      await run(['catalog', 'move', '1', 'n1', '--target-uuid', 't1', '--mode', 'child'])
    ).toBe(0);
    expect(calls[1].body).toMatchObject({ action: 'prependChild', target_uuid: 't1' });
  });

  it('supports copy, rename, remove, and pin/--clear', async () => {
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/catalog_nodes',
          contentType: 'application/json',
          json: { meta: { docIds: [99], deletedDocIds: [] }, data: [] },
        })
      )
    );

    expect(
      await run([
        'catalog',
        'copy',
        '10',
        'u1',
        '--target-book',
        '20',
        '--mode',
        'sibling',
        '--target-uuid',
        'u2',
      ])
    ).toBe(0);
    expect(calls[0]).toEqual({
      method: 'PUT',
      path: '/api/catalog_nodes/copy',
      body: {
        book_id: 10,
        node_uuid: 'u1',
        target_uuid: 'u2',
        action: 'moveAfter',
        target_book_id: 20,
        with_children: false,
        insert_to_catalog: true,
      },
    });

    expect(await run(['catalog', 'rename', '10', 'u1', 'New Name', '--doc-id', '77'])).toBe(0);
    expect(calls[1]).toEqual({
      method: 'PUT',
      path: '/api/catalog_nodes',
      body: {
        book_id: 10,
        format: 'list',
        node_uuid: 'u1',
        action: 'edit',
        title: 'New Name',
        doc_id: 77,
      },
    });

    expect(await run(['catalog', 'remove', '10', 'u1'])).toBe(0);
    expect(calls[2]).toEqual({
      method: 'PUT',
      path: '/api/catalog_nodes',
      body: { book_id: 10, format: 'list', node_uuid: 'u1', action: 'remove' },
    });

    expect(await run(['catalog', 'pin', '10', '1', '2'])).toBe(0);
    expect(calls[3]).toEqual({
      method: 'PUT',
      path: '/api/books/10',
      body: { pinned_doc_ids: [1, 2] },
    });

    expect(await run(['catalog', 'pin', '10', '--clear'])).toBe(0);
    expect(calls[4]).toEqual({
      method: 'PUT',
      path: '/api/books/10',
      body: { pinned_doc_ids: [] },
    });

    expect(await run(['catalog', 'pin', '10'])).toBe(2);
    expect(await run(['catalog', 'pin', '10', '1', '--clear'])).toBe(2);
  });

  it('requires --yes for trash and supports recycles + restore', async () => {
    const run = createFakeProgram(
      makeSession((_method, path) => {
        if (path.startsWith('/api/books/10/recycles?')) {
          return Promise.resolve({
            status: 200,
            url: `https://www.yuque.com${path}`,
            contentType: 'application/json',
            json: {
              data: {
                data: [
                  {
                    id: 500,
                    target_id: 88,
                    book_id: 10,
                    created_at: '2026-12-30T09:00:00.000Z',
                    params: { doc: { title: 'Deleted Doc' } },
                  },
                ],
              },
            },
          });
        }
        return Promise.resolve({
          status: 200,
          url: `https://www.yuque.com${path}`,
          contentType: 'application/json',
          json: { meta: { deletedDocIds: [88] }, data: {} },
        });
      })
    );

    expect(await run(['catalog', 'trash', '10', 'u1'])).toBe(2);
    expect(openCount).toBe(0);
    expect(stderr).toContain('--yes');

    expect(await run(['catalog', 'trash', '10', 'u1', '--yes'])).toBe(0);
    expect(calls[0]).toEqual({
      method: 'PUT',
      path: '/api/catalog_nodes',
      body: {
        book_id: 10,
        format: 'list',
        node_uuid: 'u1',
        action: 'destroyWithChildren',
        has_child: false,
      },
    });

    stdout = '';
    expect(await run(['catalog', 'recycles', '10'])).toBe(0);
    expect(stdout).toContain('500');
    expect(stdout).toContain('Deleted Doc');

    expect(
      await run(['catalog', 'restore', '10', '500', '--mode', 'sibling', '--target-uuid', 'u9'])
    ).toBe(0);
    expect(calls[2]).toEqual({
      method: 'PUT',
      path: '/api/books/10/recycles/500/restore',
      body: { target_node_uuid: 'u9', action: 'moveAfter', insert_to_catalog: true },
    });
  });

  it('exports markdown to stdout or --out file', async () => {
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/u/b/s/markdown',
          contentType: 'text/markdown; charset=utf-8',
          text: '# Hello\n\nBody\n',
        })
      )
    );

    expect(await run(['catalog', 'export', 'u/b', 's'])).toBe(0);
    expect(stdout).toBe('# Hello\n\nBody\n');
    expect(calls[0].path).toBe(
      '/u/b/s/markdown?attachment=true&latexcode=false&anchor=false&linebreak=false'
    );

    const outPath = join(dir, 'doc.md');
    stdout = '';
    expect(await run(['catalog', 'export', 'u/b', 's', '--out', outPath])).toBe(0);
    expect(readFileSync(outPath, 'utf8')).toBe('# Hello\n\nBody\n');
    expect(stdout).toContain(outPath);
  });

  it('sets doc/table public visibility, validates level, and errors on mismatch', async () => {
    const run = createFakeProgram(
      makeSession((_method, path, body) => {
        const req = body as { public: number };
        if (path.endsWith('/999')) {
          return Promise.resolve({
            status: 200,
            url: `https://www.yuque.com${path}`,
            contentType: 'application/json',
            json: { data: { id: 999, public: 0 } },
          });
        }
        return Promise.resolve({
          status: 200,
          url: `https://www.yuque.com${path}`,
          contentType: 'application/json',
          json: { data: { id: 123, public: req.public } },
        });
      })
    );

    expect(await run(['catalog', 'public', '123', '2'])).toBe(2);
    expect(openCount).toBe(0);

    expect(await run(['catalog', 'public', '123', '1'])).toBe(0);
    expect(calls[0]).toEqual({
      method: 'PUT',
      path: '/api/docs/123',
      body: { public: 1 },
    });
    expect(stdout).toContain('public=1');

    expect(await run(['catalog', 'public', '999', '1'])).toBe(1);
    expect(stderr).toContain('public=0');
    expect(stderr).toContain('real-name verification');
  });

  it('reports non-JSON, missing data, server error, and export failure responses cleanly', async () => {
    const run = createFakeProgram(
      makeSession((_method, path) => {
        if (path.includes('book_id=1')) {
          return Promise.resolve({
            status: 200,
            url: `https://www.yuque.com${path}`,
            contentType: 'application/json',
            json: { not_data: true },
          });
        }
        if (path.includes('book_id=2')) {
          return Promise.resolve({
            status: 200,
            url: `https://www.yuque.com${path}`,
            contentType: 'text/plain',
            text: 'unexpected',
          });
        }
        if (path.includes('book_id=3')) {
          return Promise.resolve({
            status: 500,
            url: `https://www.yuque.com${path}`,
            contentType: 'application/json',
            json: { error: 'server boom' },
          });
        }
        if (path.includes('/markdown')) {
          return Promise.resolve({
            status: 404,
            url: `https://www.yuque.com${path}`,
            contentType: 'application/json',
            json: { message: 'missing doc' },
          });
        }
        return Promise.resolve({
          status: 401,
          url: `https://www.yuque.com${path}`,
          contentType: 'application/json',
          json: {},
        });
      })
    );

    expect(await run(['catalog', 'list', '1'])).toBe(1);
    expect(stderr).toContain('missing data array');
    stderr = '';
    expect(await run(['catalog', 'list', '2'])).toBe(1);
    expect(stderr).toContain('non-JSON');
    stderr = '';
    expect(await run(['catalog', 'list', '3'])).toBe(1);
    expect(stderr).toContain('server boom');
    stderr = '';
    expect(await run(['catalog', 'export', 'u/b', 'missing'])).toBe(4);
    expect(stderr).toContain('missing doc');
  });

  it('rejects malformed batch manifests with exit 2', async () => {
    const run = createFakeProgram(makeSession(() => Promise.reject(new Error('should not open'))));
    const cases: Array<[unknown, string]> = [
      [{}, 'JSON array'],
      [['not-object'], 'must be an object'],
      [[{ book_id: 0, node_uuid: 'n1' }], 'positive integer'],
      [[{ book_id: 1, node_uuid: '  ' }], 'non-empty string'],
      [[{ book_id: 1, node_uuid: 'n1', target_uuid: '' }], 'target_uuid'],
      [[{ book_id: 1, node_uuid: 'n1', mode: 'bad' }], '"mode"'],
      [[{ book_id: 1, node_uuid: 'n1', action: '' }], '"action"'],
      [[{ book_id: 1, node_uuid: 'n1', with_children: 'yes' }], 'with_children'],
      [[{ book_id: 1, node_uuid: 'n1', insert_to_catalog: 1 }], 'insert_to_catalog'],
      [[{ book_id: 1, node_uuid: 'n1', id: '' }], '"id"'],
    ];
    for (const [payload, expected] of cases) {
      const p = join(dir, 'bad-manifest.json');
      writeFileSync(p, JSON.stringify(payload), 'utf8');
      stderr = '';
      expect(await run(['catalog', 'batch-move', p])).toBe(2);
      expect(stderr).toContain(expected);
    }
    expect(openCount).toBe(0);
  });
});
