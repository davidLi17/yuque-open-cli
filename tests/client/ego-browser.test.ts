import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: spawnMock };
});

import {
  EGO_RESULT_MARKER,
  captureEgoLoginQr,
  defaultRunEgoScript,
  detectAuthOrCaptcha,
  isCaptchaUrl,
  isLoginUrl,
  openEgoBrowserSession,
  type EgoScriptResult,
} from '../../src/client/ego-browser.js';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthError } from '../../src/errors.js';

function makeFakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: ReturnType<typeof vi.fn>;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  return child;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('ego-browser helpers', () => {
  it('detects login and captcha URLs and responses', () => {
    expect(isLoginUrl('https://www.yuque.com/login?goto=/dashboard')).toBe(true);
    expect(isLoginUrl('https://www.yuque.com/passport/sign-in')).toBe(true);
    expect(isLoginUrl('https://www.yuque.com/dashboard')).toBe(false);

    expect(isCaptchaUrl('https://www.yuque.com/_____tmd_____/punish')).toBe(true);
    expect(isCaptchaUrl('https://www.yuque.com/verify_center/captcha')).toBe(true);
    expect(isCaptchaUrl('https://www.yuque.com/api/catalog_nodes?book_id=1')).toBe(false);

    expect(
      detectAuthOrCaptcha({
        status: 401,
        url: 'https://www.yuque.com/api/catalog_nodes?book_id=1',
        contentType: 'application/json',
      })
    ).toBe('auth');
    expect(
      detectAuthOrCaptcha({
        status: 200,
        url: 'https://www.yuque.com/login',
        contentType: 'text/html',
      })
    ).toBe('auth');
    expect(
      detectAuthOrCaptcha({
        status: 200,
        url: 'https://www.yuque.com/api/catalog_nodes?book_id=1',
        contentType: 'text/html',
        text: '<html><title>登录 - 语雀</title></html>',
      })
    ).toBe('auth');
    expect(
      detectAuthOrCaptcha({
        status: 200,
        url: 'https://www.yuque.com/api/catalog_nodes?book_id=1',
        contentType: 'text/html',
        text: '<script>window.baxia = {}</script>',
      })
    ).toBe('captcha');
    expect(
      detectAuthOrCaptcha({
        status: 200,
        url: 'https://www.yuque.com/api/catalog_nodes?book_id=1',
        contentType: 'application/json',
        json: { data: [] },
      })
    ).toBeUndefined();
  });

  it('opens a unique space, sends requests without returning cookies, and finishes on close', async () => {
    const scripts: string[] = [];
    const runner = vi.fn((script: string): Promise<EgoScriptResult> => {
      scripts.push(script);
      if (scripts.length === 1) return Promise.resolve({ ok: true, url: 'https://www.yuque.com/' });
      if (scripts.length === 2) {
        return Promise.resolve({
          ok: true,
          response: {
            status: 200,
            url: 'https://www.yuque.com/api/catalog_nodes?book_id=87149257',
            contentType: 'application/json',
            json: { data: [{ uuid: 'u1', title: 'Doc 1' }] },
          },
        });
      }
      return Promise.resolve({ ok: true });
    });

    const session = await openEgoBrowserSession(
      { host: 'https://www.yuque.com', timeoutMs: 5000 },
      runner
    );
    const res = await session.request('GET', '/api/catalog_nodes?book_id=87149257');
    await session.close();
    // Double close is a no-op.
    await session.close();

    expect(res.status).toBe(200);
    expect(runner).toHaveBeenCalledTimes(3);
    expect(scripts[0]).toContain('createTaskSpace');
    expect(scripts[0]).not.toContain('yuque kb merge');
    expect(scripts[1]).toContain('useTaskSpace');
    expect(scripts[1]).toContain('x-csrf-token');
    expect(scripts[1]).toContain('x-requested-with');
    expect(scripts[1]).toContain('XMLHttpRequest');
    expect(scripts[2]).toContain('task.finish({ keep: [] })');
  });

  it('throws AuthError (exit 3) when open lands on login or captcha page', async () => {
    const loginRunner = vi.fn((): Promise<EgoScriptResult> =>
      Promise.resolve({
        ok: false,
        kind: 'auth',
        url: 'https://www.yuque.com/login',
      })
    );
    await expect(
      openEgoBrowserSession({ host: 'https://www.yuque.com', timeoutMs: 5000 }, loginRunner)
    ).rejects.toMatchObject({ name: AuthError.name, exitCode: 3 });

    const captchaRunner = vi.fn((): Promise<EgoScriptResult> =>
      Promise.resolve({
        ok: false,
        kind: 'captcha',
        url: 'https://www.yuque.com/_____tmd_____/punish',
      })
    );
    await expect(
      openEgoBrowserSession({ host: 'https://www.yuque.com', timeoutMs: 5000 }, captchaRunner)
    ).rejects.toMatchObject({ name: AuthError.name, exitCode: 3 });
  });

  it('maps missing ego-browser binary (ENOENT) and connect failure to clear CliError', async () => {
    spawnMock.mockImplementationOnce(() => {
      const child = makeFakeChild();
      queueMicrotask(() => {
        const err = Object.assign(new Error('spawn ego-browser ENOENT'), { code: 'ENOENT' });
        child.emit('error', err);
      });
      return child;
    });

    await expect(defaultRunEgoScript('console.log(1)', 5000)).rejects.toThrow(
      /ego-browser is not installed/
    );

    spawnMock.mockImplementationOnce(() => {
      const child = makeFakeChild();
      queueMicrotask(() => {
        child.stderr.emit('data', Buffer.from('Failed to connect to ego lite\n'));
        child.emit('close', 1);
      });
      return child;
    });

    await expect(defaultRunEgoScript('console.log(1)', 5000)).rejects.toThrow(
      /Cannot connect to ego lite/
    );
  });

  it('parses the marked JSON line even with extra ego-browser output', async () => {
    spawnMock.mockImplementationOnce(() => {
      const child = makeFakeChild();
      queueMicrotask(() => {
        child.stdout.emit(
          'data',
          Buffer.from(
            `[ego-browser:notice] hi\n${EGO_RESULT_MARKER}{"ok":true,"url":"https://www.yuque.com/"}\n[1 "yuque-cli" ready: p1 "Yuque"]\n`
          )
        );
        child.emit('close', 0);
      });
      return child;
    });

    await expect(defaultRunEgoScript('console.log(1)', 5000)).resolves.toEqual({
      ok: true,
      url: 'https://www.yuque.com/',
    });
  });

  it('guards login QR capture behind agreeTerms and saves PNG bytes from fake runner', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'yuque-qr-'));
    const qrPath = join(dir, 'login.png');
    try {
      const runner = vi.fn((): Promise<EgoScriptResult> =>
        Promise.resolve({
          ok: true,
          kind: 'qr_saved',
          qrDataBase64: Buffer.from('fake-png-bytes').toString('base64'),
        })
      );

      await expect(
        captureEgoLoginQr(
          { host: 'https://www.yuque.com', qrPath, agreeTerms: false, timeoutMs: 5000 },
          runner
        )
      ).rejects.toThrow(/--agree-terms/);
      expect(runner).not.toHaveBeenCalled();
      expect(existsSync(qrPath)).toBe(false);

      const saved = await captureEgoLoginQr(
        { host: 'https://www.yuque.com', qrPath, agreeTerms: true, timeoutMs: 5000 },
        runner
      );
      expect(saved).toEqual({ status: 'qr_saved', qrPath });
      expect(readFileSync(qrPath, 'utf8')).toBe('fake-png-bytes');

      const alreadyRunner = vi.fn((): Promise<EgoScriptResult> =>
        Promise.resolve({
          ok: true,
          kind: 'already_logged_in',
          url: 'https://www.yuque.com/dashboard',
        })
      );
      await expect(
        captureEgoLoginQr(
          { host: 'https://www.yuque.com', qrPath, agreeTerms: true, timeoutMs: 5000 },
          alreadyRunner
        )
      ).resolves.toEqual({ status: 'already_logged_in', url: 'https://www.yuque.com/dashboard' });

      const captchaRunner = vi.fn((): Promise<EgoScriptResult> =>
        Promise.resolve({ ok: false, kind: 'captcha', url: 'https://www.yuque.com/captcha' })
      );
      await expect(
        captureEgoLoginQr(
          { host: 'https://www.yuque.com', qrPath, agreeTerms: true, timeoutMs: 5000 },
          captchaRunner
        )
      ).rejects.toThrow(/CAPTCHA/);

      const failRunner = vi.fn((): Promise<EgoScriptResult> =>
        Promise.resolve({ ok: false, kind: 'error', message: 'qr unavailable' })
      );
      await expect(
        captureEgoLoginQr(
          { host: 'https://www.yuque.com', qrPath, agreeTerms: true, timeoutMs: 5000 },
          failRunner
        )
      ).rejects.toThrow(/qr unavailable/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('surfaces script errors, space collisions, malformed output, and request auth failures', async () => {
    spawnMock.mockImplementationOnce(() => {
      const child = makeFakeChild();
      queueMicrotask(() => {
        child.stderr.emit('data', Buffer.from('EGO_TASK_SPACE_NAME_IN_USE\n'));
        child.emit('close', 1);
      });
      return child;
    });
    await expect(defaultRunEgoScript('console.log(1)', 5000)).rejects.toThrow(/name collision/);

    spawnMock.mockImplementationOnce(() => {
      const child = makeFakeChild();
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from(`${EGO_RESULT_MARKER}{bad-json\n`));
        child.emit('close', 0);
      });
      return child;
    });
    await expect(defaultRunEgoScript('console.log(1)', 5000)).rejects.toThrow(/Invalid response/);

    spawnMock.mockImplementationOnce(() => {
      const child = makeFakeChild();
      queueMicrotask(() => {
        child.stderr.emit('data', Buffer.from('boom detail\n'));
        child.emit('close', 1);
      });
      return child;
    });
    await expect(defaultRunEgoScript('console.log(1)', 5000)).rejects.toThrow(/boom detail/);

    let call = 0;
    const reqAuthRunner = vi.fn((): Promise<EgoScriptResult> => {
      call += 1;
      if (call === 1) return Promise.resolve({ ok: true, url: 'https://www.yuque.com/' });
      if (call === 2) return Promise.resolve({ ok: false, kind: 'auth' });
      if (call === 3) return Promise.resolve({ ok: false, kind: 'error', message: 'net fail' });
      return Promise.resolve({ ok: true });
    });
    const session = await openEgoBrowserSession(
      { host: 'https://www.yuque.com', timeoutMs: 5000 },
      reqAuthRunner
    );
    await expect(session.request('GET', '/api/catalog_nodes?book_id=1')).rejects.toThrow(
      /Not logged in/
    );
    await expect(session.request('GET', '/api/catalog_nodes?book_id=1')).rejects.toThrow(
      /net fail/
    );
    await expect(session.request('GET', '/api/catalog_nodes?book_id=1')).rejects.toThrow(
      /no response/
    );
    await session.close();
  });

  it('handles non-URL login checks and open script errors', async () => {
    expect(isLoginUrl('/login?next=/dashboard')).toBe(true);
    expect(isLoginUrl('not a url')).toBe(false);
    expect(
      detectAuthOrCaptcha({
        status: 403,
        url: 'https://www.yuque.com/api/mine',
        contentType: 'application/json',
      })
    ).toBe('auth');

    const failOpen = vi.fn((): Promise<EgoScriptResult> =>
      Promise.resolve({ ok: false, kind: 'error', message: 'goto failed' })
    );
    await expect(
      openEgoBrowserSession({ host: 'https://www.yuque.com', timeoutMs: 5000 }, failOpen)
    ).rejects.toThrow(/goto failed/);
  });
});
