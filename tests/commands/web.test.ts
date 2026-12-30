import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CliError, YuqueError, exitCodeForStatus } from '../../src/errors.js';
import { registerWebCommands } from '../../src/commands/web.js';
import type {
  BrowserHttpMethod,
  BrowserResponse,
  BrowserSession,
  CaptureQrFn,
  OpenSessionFn,
} from '../../src/client/ego-browser.js';

interface RecordedCall {
  method: BrowserHttpMethod;
  path: string;
  body?: unknown;
}

function createFakeProgram(openSession: OpenSessionFn, captureQr?: CaptureQrFn) {
  const program = new Command('yuque');
  program.option('--host <host>').option('--json').option('--timeout <ms>').exitOverride();
  registerWebCommands(program, { openSession, captureQr });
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
let closeCount: number;
let qrCalls: number;
let calls: RecordedCall[];

function makeSession(
  handler: (method: BrowserHttpMethod, path: string, body?: unknown) => Promise<BrowserResponse>
): OpenSessionFn {
  return ({ host }) => {
    const session: BrowserSession = {
      host,
      request: (method, path, body) => {
        calls.push({ method, path, body });
        return handler(method, path, body);
      },
      close: () => {
        closeCount += 1;
        return Promise.resolve();
      },
    };
    return Promise.resolve(session);
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yuque-web-'));
  stdout = '';
  stderr = '';
  closeCount = 0;
  qrCalls = 0;
  calls = [];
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

describe('web commands', () => {
  const sampleStacks = [
    {
      id: 100,
      name: 'Default',
      rank: 0,
      is_default: true,
      books: [
        { id: 1, name: 'Keep A' },
        { id: 2, name: 'Keep B' },
        { id: 10, name: 'Test 1' },
        { id: 11, name: 'Test 2' },
      ],
    },
    {
      id: 200,
      name: 'Target',
      rank: 1,
      is_default: null,
      books: [
        { id: 20, name: 'Other X' },
        { id: 21, name: 'Other Y' },
      ],
    },
  ];

  it('checks login status without printing sensitive fields or cookies', async () => {
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/mine',
          contentType: 'application/json',
          json: {
            data: {
              id: 42,
              login: 'alice',
              name: 'Alice',
              email: 'alice@secret.example',
              mobile: '13800000000',
            },
          },
        })
      )
    );

    expect(await run(['web', 'status'])).toBe(0);
    expect(stdout).toContain('Alice');
    expect(stdout).toContain('alice');
    expect(stdout).not.toContain('secret.example');
    expect(stdout).not.toContain('13800000000');
    expect(closeCount).toBe(1);

    stdout = '';
    expect(await run(['web', 'status', '--json'])).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      logged_in: true,
      id: 42,
      login: 'alice',
      name: 'Alice',
      host: 'https://www.yuque.com',
    });
  });

  it('requires --qr and --agree-terms before calling browser capture', async () => {
    const fakeCapture: CaptureQrFn = ({ qrPath }) => {
      qrCalls += 1;
      return Promise.resolve({ status: 'qr_saved', qrPath });
    };
    const run = createFakeProgram(
      makeSession(() => Promise.reject(new Error('unused'))),
      fakeCapture
    );

    expect(await run(['web', 'login'])).toBe(2);
    expect(stderr).toContain('--qr');
    expect(qrCalls).toBe(0);

    stderr = '';
    const qrPath = join(dir, 'qr.png');
    expect(await run(['web', 'login', '--qr', qrPath])).toBe(2);
    expect(stderr).toContain('--agree-terms');
    expect(qrCalls).toBe(0);
    expect(existsSync(qrPath)).toBe(false);

    expect(await run(['web', 'login', '--qr', qrPath, '--agree-terms'])).toBe(0);
    expect(qrCalls).toBe(1);
    expect(stdout).toContain(qrPath);
  });

  it('handles already_logged_in cleanly without logging out', async () => {
    const fakeCapture: CaptureQrFn = () =>
      Promise.resolve({ status: 'already_logged_in', url: 'https://www.yuque.com/dashboard' });
    const run = createFakeProgram(
      makeSession(() => Promise.reject(new Error('unused'))),
      fakeCapture
    );

    expect(await run(['web', 'login', '--qr', join(dir, 'qr.png'), '--agree-terms'])).toBe(0);
    expect(stdout).toContain('Already logged in');
  });

  it('lists book stacks in compact table and --json modes', async () => {
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/mine/book_stacks',
          contentType: 'application/json',
          json: { data: sampleStacks },
        })
      )
    );

    expect(await run(['web', 'stacks'])).toBe(0);
    expect(stdout).toContain('Default');
    expect(stdout).toContain('4');
    expect(closeCount).toBe(1);

    stdout = '';
    expect(await run(['web', 'stacks', '--json'])).toBe(0);
    expect(JSON.parse(stdout)).toEqual(sampleStacks);
  });

  it('moves and reorders books in stacks while preserving every other book order', async () => {
    const run = createFakeProgram(
      makeSession((method, path) => {
        if (method === 'GET' && path === '/api/mine/book_stacks') {
          return Promise.resolve({
            status: 200,
            url: `https://www.yuque.com${path}`,
            contentType: 'application/json',
            json: { data: sampleStacks },
          });
        }
        return Promise.resolve({
          status: 200,
          url: `https://www.yuque.com${path}`,
          contentType: 'application/json',
          json: {},
        });
      })
    );

    // Cross-stack move to end
    expect(await run(['web', 'stack-move', '10', '200'])).toBe(0);
    expect(calls[1]).toEqual({
      method: 'PUT',
      path: '/api/mine/book_stack/move',
      body: {
        sourceStackId: 100,
        targetStackId: 200,
        sourceBookIds: [1, 2, 11],
        targetBookIds: [20, 21, 10],
      },
    });

    // Same-stack reorder with --before
    calls = [];
    expect(await run(['web', 'stack-move', '11', '100', '--before', '10'])).toBe(0);
    expect(calls[1]).toEqual({
      method: 'PUT',
      path: '/api/mine/book_stack/move',
      body: {
        sourceStackId: 100,
        targetStackId: 100,
        sourceBookIds: [1, 2, 11, 10],
        targetBookIds: [1, 2, 11, 10],
      },
    });

    // Same-stack reorder with --after
    calls = [];
    expect(await run(['web', 'stack-move', '10', '100', '--after', '11'])).toBe(0);
    expect(calls[1].body).toEqual({
      sourceStackId: 100,
      targetStackId: 100,
      sourceBookIds: [1, 2, 11, 10],
      targetBookIds: [1, 2, 11, 10],
    });

    // Same-stack reorder with --position
    calls = [];
    expect(await run(['web', 'stack-move', '11', '100', '--position', '0'])).toBe(0);
    expect(calls[1].body).toEqual({
      sourceStackId: 100,
      targetStackId: 100,
      sourceBookIds: [11, 1, 2, 10],
      targetBookIds: [11, 1, 2, 10],
    });

    // Validation errors
    expect(await run(['web', 'stack-move', '10', '100', '--before', '1', '--after', '2'])).toBe(2);
    expect(await run(['web', 'stack-move', '999', '100'])).toBe(4);
    expect(await run(['web', 'stack-move', '10', '999'])).toBe(4);
    expect(await run(['web', 'stack-move', '10', '200', '--before', '999'])).toBe(2);
  });

  it('adds and removes books in common-used list', async () => {
    const run = createFakeProgram(
      makeSession((method, path) => {
        if (method === 'GET' && path === '/api/mine/book_stacks') {
          return Promise.resolve({
            status: 200,
            url: `https://www.yuque.com${path}`,
            contentType: 'application/json',
            json: { data: sampleStacks },
          });
        }
        return Promise.resolve({
          status: 200,
          url: `https://www.yuque.com${path}`,
          contentType: 'application/json',
          json: { data: true },
        });
      })
    );

    expect(await run(['web', 'book-common', '10'])).toBe(0);
    expect(calls[1]).toEqual({
      method: 'POST',
      path: '/api/quick_links',
      body: {
        title: 'Test 1',
        url: '/go/book/10',
        target_id: 10,
        type: 'Book',
        target_type: 'Book',
        ref_id: 'dashboard_books',
      },
    });

    calls = [];
    expect(await run(['web', 'book-common', '10', '--title', 'Custom'])).toBe(0);
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/quick_links',
      body: {
        title: 'Custom',
        url: '/go/book/10',
        target_id: 10,
        type: 'Book',
        target_type: 'Book',
        ref_id: 'dashboard_books',
      },
    });

    calls = [];
    expect(await run(['web', 'book-common', '10', '--remove'])).toBe(0);
    expect(calls[0]).toEqual({
      method: 'DELETE',
      path: '/api/quick_links',
      body: { target_id: 10, target_type: 'Book' },
    });
  });
});
