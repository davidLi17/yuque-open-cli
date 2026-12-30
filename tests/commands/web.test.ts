import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CliError, YuqueError, exitCodeForStatus } from '../../src/errors.js';
import { registerWebCommands } from '../../src/commands/web.js';
import type {
  BrowserResponse,
  BrowserSession,
  CaptureQrFn,
  OpenSessionFn,
} from '../../src/client/ego-browser.js';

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

function makeSession(
  handler: (method: 'GET' | 'PUT', path: string) => Promise<BrowserResponse>
): OpenSessionFn {
  return ({ host }) => {
    const session: BrowserSession = {
      host,
      request: (method, path) => handler(method, path),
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
    const stacks = [
      { id: 1, name: 'Default', rank: 0, is_default: true, books: [{ id: 10 }, { id: 11 }] },
    ];
    const run = createFakeProgram(
      makeSession(() =>
        Promise.resolve({
          status: 200,
          url: 'https://www.yuque.com/api/mine/book_stacks',
          contentType: 'application/json',
          json: { data: stacks },
        })
      )
    );

    expect(await run(['web', 'stacks'])).toBe(0);
    expect(stdout).toContain('Default');
    expect(stdout).toContain('2');
    expect(closeCount).toBe(1);

    stdout = '';
    expect(await run(['web', 'stacks', '--json'])).toBe(0);
    expect(JSON.parse(stdout)).toEqual(stacks);
  });
});
