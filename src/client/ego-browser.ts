import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AuthError, CliError } from '../errors.js';

export const EGO_RESULT_MARKER = '__YUQUE_EGO_RESULT__';
export const DEFAULT_EGO_BIN = 'ego-browser';

export interface CatalogNode {
  id?: number | string;
  doc_id?: number | string | null;
  type?: string;
  title: string;
  uuid: string;
  url?: string;
  prev_uuid?: string | null;
  sibling_uuid?: string | null;
  child_uuid?: string | null;
  parent_uuid?: string | null;
  level?: number;
  open_window?: number;
  visible?: number;
  [key: string]: unknown;
}

export interface CatalogMoveRequest {
  book_id: number;
  node_uuid: string;
  target_uuid: string | null;
  action: string;
  target_book_id: number;
  with_children: boolean;
  insert_to_catalog: boolean;
}

export interface CatalogMoveResponse {
  meta?: {
    docIds?: number[];
    [key: string]: unknown;
  };
  data?: CatalogNode[];
  [key: string]: unknown;
}

export interface BrowserResponse {
  status: number;
  url: string;
  contentType: string;
  redirected?: boolean;
  json?: unknown;
  text?: string;
}

export interface BrowserRequestOptions {
  rawText?: boolean;
}

export type BrowserHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface BrowserSession {
  readonly host: string;
  request(
    method: BrowserHttpMethod,
    path: string,
    body?: unknown,
    options?: BrowserRequestOptions
  ): Promise<BrowserResponse>;
  close(): Promise<void>;
}

export interface OpenBrowserSessionOptions {
  host: string;
  timeoutMs: number;
  spaceName?: string;
}

export interface CaptureLoginQrOptions {
  host: string;
  qrPath: string;
  agreeTerms: boolean;
  timeoutMs: number;
  spaceName?: string;
}

export interface CaptureLoginQrResult {
  status: 'already_logged_in' | 'qr_saved';
  qrPath?: string;
  url?: string;
}

export interface EgoScriptResult {
  ok: boolean;
  kind?: 'auth' | 'captcha' | 'error' | 'already_logged_in' | 'qr_saved';
  message?: string;
  url?: string;
  qrDataBase64?: string;
  response?: BrowserResponse;
}

export type EgoScriptRunner = (script: string, timeoutMs: number) => Promise<EgoScriptResult>;

export type OpenSessionFn = (opts: OpenBrowserSessionOptions) => Promise<BrowserSession>;

export type CaptureQrFn = (opts: CaptureLoginQrOptions) => Promise<CaptureLoginQrResult>;

const LOGIN_PATH_RE = /\/(?:login|signin|sign-in|passport|sso)(?:\/|$|\?)/i;
const CAPTCHA_RE = /(?:captcha|sec_verify|_____tmd_____|baxia|punish|verify_center)/i;
const HTML_LOGIN_RE =
  /(?:<title[^>]*>[^<]*(?:登录|login|sign\s*in)|"loginUrl"|passport\.yuque\.com|\/login\?)/i;

export function isLoginUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return LOGIN_PATH_RE.test(parsed.pathname + parsed.search);
  } catch {
    return LOGIN_PATH_RE.test(url);
  }
}

export function isCaptchaUrl(url: string): boolean {
  return CAPTCHA_RE.test(url);
}

export function detectAuthOrCaptcha(response: BrowserResponse): 'auth' | 'captcha' | undefined {
  if (isCaptchaUrl(response.url)) return 'captcha';
  if (isLoginUrl(response.url)) return 'auth';
  if (response.status === 401 || response.status === 403) return 'auth';
  const isHtml = response.contentType.toLowerCase().includes('text/html');
  if (isHtml && response.text) {
    if (CAPTCHA_RE.test(response.text)) return 'captcha';
    if (HTML_LOGIN_RE.test(response.text)) return 'auth';
  }
  return undefined;
}

export function formatAuthOrCaptchaError(kind: 'auth' | 'captcha', host: string): AuthError {
  if (kind === 'captcha') {
    return new AuthError(
      `Verification or CAPTCHA required in ego lite for ${host}. Complete it manually in ego lite, then retry.`
    );
  }
  return new AuthError(
    `Not logged in to Yuque in ego lite for ${host} (or session expired). Run \`yuque web login --qr <path> --agree-terms\` or sign in inside ego lite.`
  );
}

function classifyEgoFailure(stderr: string, stdout: string, code: number | null): CliError {
  const combined = `${stderr}\n${stdout}`;
  if (/failed to (?:start|connect)|cannot connect|ego lite/i.test(combined)) {
    return new CliError(
      'Cannot connect to ego lite via ego-browser. Ensure ego lite is installed and running, then retry.',
      1
    );
  }
  if (/EGO_TASK_SPACE_NAME_IN_USE/i.test(combined)) {
    return new CliError('ego-browser task space name collision — please retry.', 1);
  }
  const detail = stderr.trim().split(/\r?\n/).slice(-1)[0] || `exit code ${code ?? 'unknown'}`;
  return new CliError(`ego-browser failed: ${detail}`, 1);
}

function parseEgoOutput(stdout: string): EgoScriptResult | undefined {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (line.startsWith(EGO_RESULT_MARKER)) {
      const payload = line.slice(EGO_RESULT_MARKER.length);
      return JSON.parse(payload) as EgoScriptResult;
    }
  }
  return undefined;
}

export async function defaultRunEgoScript(
  script: string,
  timeoutMs: number,
  bin: string = DEFAULT_EGO_BIN
): Promise<EgoScriptResult> {
  const dir = mkdtempSync(join(tmpdir(), 'yuque-ego-'));
  const scriptPath = join(dir, 'run.mjs');
  writeFileSync(scriptPath, script, 'utf8');
  const importExpr = `await import('${pathToFileURL(scriptPath).href}')`;

  try {
    return await new Promise<EgoScriptResult>((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let settled = false;

      const child = spawn(bin, ['nodejs', '-e', importExpr], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(new CliError(`ego-browser timed out after ${timeoutMs}ms`, 1));
      }, timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      child.on('error', (error: NodeJS.ErrnoException) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error.code === 'ENOENT') {
          reject(
            new CliError(
              'ego-browser is not installed or not on PATH. Install ego lite / ego-browser to use web-session commands.',
              1
            )
          );
          return;
        }
        reject(new CliError(`Failed to run ego-browser: ${error.message}`, 1));
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);

        let parsed: EgoScriptResult | undefined;
        try {
          parsed = parseEgoOutput(stdout);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          reject(new CliError(`Invalid response from ego-browser script: ${reason}`, 1));
          return;
        }

        if (parsed !== undefined) {
          resolve(parsed);
          return;
        }

        reject(classifyEgoFailure(stderr, stdout, code));
      });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildOpenScript(spaceName: string, host: string): string {
  const cfg = JSON.stringify({ spaceName, host, marker: EGO_RESULT_MARKER });
  return `const cfg = ${cfg};
const emit = (payload) => console.log(cfg.marker + JSON.stringify(payload));
const loginRe = /\\/(?:login|signin|sign-in|passport|sso)(?:\\/|$|\\?)/i;
const captchaRe = /(?:captcha|sec_verify|_____tmd_____|baxia|punish|verify_center)/i;
const task = await createTaskSpace(cfg.spaceName);
try {
  const page = task.page('p1');
  await page.goto(cfg.host);
  const currentUrl = await page.url();
  if (captchaRe.test(currentUrl)) {
    await task.finish({ keep: [] });
    emit({ ok: false, kind: 'captcha', url: currentUrl });
  } else if (loginRe.test(currentUrl)) {
    await task.finish({ keep: [] });
    emit({ ok: false, kind: 'auth', url: currentUrl });
  } else {
    emit({ ok: true, url: currentUrl });
  }
} catch (err) {
  try { await task.finish({ keep: [] }); } catch {}
  emit({ ok: false, kind: 'error', message: err instanceof Error ? err.message : String(err) });
}
`;
}

function buildRequestScript(
  spaceName: string,
  method: BrowserHttpMethod,
  path: string,
  body: unknown,
  timeoutMs: number,
  rawText: boolean
): string {
  const cfg = JSON.stringify({
    spaceName,
    method,
    path,
    body: body === undefined ? null : body,
    hasBody: body !== undefined,
    timeoutMs,
    rawText,
    marker: EGO_RESULT_MARKER,
  });
  return `const cfg = ${cfg};
const emit = (payload) => console.log(cfg.marker + JSON.stringify(payload));
const loginRe = /\\/(?:login|signin|sign-in|passport|sso)(?:\\/|$|\\?)/i;
const captchaRe = /(?:captcha|sec_verify|_____tmd_____|baxia|punish|verify_center)/i;
try {
  const task = await useTaskSpace(cfg.spaceName);
  const page = task.page('p1');
  const currentUrl = await page.url();
  if (captchaRe.test(currentUrl)) {
    emit({ ok: false, kind: 'captcha', url: currentUrl });
  } else if (loginRe.test(currentUrl)) {
    emit({ ok: false, kind: 'auth', url: currentUrl });
  } else {
    const response = await page.evaluate(async (req) => {
      // Read CSRF token strictly inside the page; never return cookies or headers.
      const match = document.cookie.match(/(?:^|;\\s*)yuque_ctoken=([^;]+)/);
      const csrfToken = match ? decodeURIComponent(match[1]) : '';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), req.timeoutMs);
      try {
        const res = await fetch(req.path, {
          method: req.method,
          credentials: 'same-origin',
          headers: {
            'content-type': 'application/json',
            'x-csrf-token': csrfToken,
            'x-requested-with': 'XMLHttpRequest',
          },
          body: req.hasBody ? JSON.stringify(req.body) : undefined,
          signal: controller.signal,
        });
        const contentType = res.headers.get('content-type') || '';
        const text = await res.text();
        if (req.rawText && res.status < 400 && !contentType.toLowerCase().includes('text/html')) {
          return {
            status: res.status,
            url: res.url,
            redirected: res.redirected,
            contentType,
            text,
          };
        }
        let json;
        try {
          json = JSON.parse(text);
        } catch {
          json = undefined;
        }
        return {
          status: res.status,
          url: res.url,
          redirected: res.redirected,
          contentType,
          ...(json !== undefined ? { json } : { text: text.slice(0, 1000) }),
        };
      } finally {
        clearTimeout(timer);
      }
    }, cfg);
    emit({ ok: true, response });
  }
} catch (err) {
  emit({ ok: false, kind: 'error', message: err instanceof Error ? err.message : String(err) });
}
`;
}

function buildCloseScript(spaceName: string): string {
  const cfg = JSON.stringify({ spaceName, marker: EGO_RESULT_MARKER });
  return `const cfg = ${cfg};
const emit = (payload) => console.log(cfg.marker + JSON.stringify(payload));
try {
  const task = await useTaskSpace(cfg.spaceName);
  await task.finish({ keep: [] });
  emit({ ok: true });
} catch (err) {
  emit({ ok: false, kind: 'error', message: err instanceof Error ? err.message : String(err) });
}
`;
}

function buildCaptureQrScript(spaceName: string, host: string, qrPath: string): string {
  const cfg = JSON.stringify({
    spaceName,
    loginUrl: `${host}/login`,
    qrPath,
    marker: EGO_RESULT_MARKER,
  });
  return `const cfg = ${cfg};
const emit = (payload) => console.log(cfg.marker + JSON.stringify(payload));
const loginRe = /\\/(?:login|signin|sign-in|passport|sso)(?:\\/|$|\\?)/i;
const captchaRe = /(?:captcha|sec_verify|_____tmd_____|baxia|punish|verify_center)/i;
const task = await createTaskSpace(cfg.spaceName);
try {
  const page = task.page('p1');
  await page.goto(cfg.loginUrl);
  const currentUrl = await page.url();
  if (captchaRe.test(currentUrl)) {
    emit({ ok: false, kind: 'captcha', url: currentUrl });
  } else if (!loginRe.test(currentUrl)) {
    emit({ ok: true, kind: 'already_logged_in', url: currentUrl });
  } else {
    // Only called after explicit --agree-terms confirmation by the user.
    await page.evaluate(() => {
      const box = document.querySelector('input[type="checkbox"]');
      if (box && !box.checked) box.click();
      const wechatBtn = [...document.querySelectorAll('button, [role="tab"], a, span')]
        .find((el) => /微信/.test(el.textContent || ''));
      if (wechatBtn) wechatBtn.click();
    });
    await new Promise((r) => setTimeout(r, 1200));
    const qrInfo = await page.evaluate(() => {
      const img = [...document.querySelectorAll('img')]
        .find((el) => /qrcode|qr|wechat|weixin/i.test((el.getAttribute('alt') || '') + (el.className || '') + (el.getAttribute('src') || '')));
      if (img && img.src && img.src.startsWith('data:image/')) {
        return { kind: 'data', base64: img.src.split(',')[1] || '' };
      }
      const canvas = document.querySelector('canvas');
      if (canvas) {
        return { kind: 'data', base64: canvas.toDataURL('image/png').split(',')[1] || '' };
      }
      return null;
    });
    if (qrInfo && qrInfo.base64) {
      emit({ ok: true, kind: 'qr_saved', qrDataBase64: qrInfo.base64 });
    } else {
      await page.screenshot({ path: cfg.qrPath });
      emit({ ok: true, kind: 'qr_saved' });
    }
  }
} catch (err) {
  emit({ ok: false, kind: 'error', message: err instanceof Error ? err.message : String(err) });
} finally {
  try { await task.finish({ keep: [] }); } catch {}
}
`;
}

function createSpaceName(prefix = 'yuque-cli-catalog'): string {
  return `${prefix}-${process.pid}-${Date.now()}-${randomBytes(3).toString('hex')}`;
}

export async function openEgoBrowserSession(
  opts: OpenBrowserSessionOptions,
  runner: EgoScriptRunner = defaultRunEgoScript
): Promise<BrowserSession> {
  const spaceName = opts.spaceName ?? createSpaceName();
  const openResult = await runner(buildOpenScript(spaceName, opts.host), opts.timeoutMs + 15000);

  if (!openResult.ok) {
    if (openResult.kind === 'auth' || openResult.kind === 'captcha') {
      throw formatAuthOrCaptchaError(openResult.kind, opts.host);
    }
    throw new CliError(
      openResult.message || `Failed to open Yuque page (${opts.host}) in ego lite.`,
      1
    );
  }

  let closed = false;

  return {
    host: opts.host,
    async request(method, path, body, options) {
      const result = await runner(
        buildRequestScript(
          spaceName,
          method,
          path,
          body,
          opts.timeoutMs,
          Boolean(options?.rawText)
        ),
        opts.timeoutMs + 5000
      );
      if (!result.ok) {
        if (result.kind === 'auth' || result.kind === 'captcha') {
          throw formatAuthOrCaptchaError(result.kind, opts.host);
        }
        throw new CliError(result.message || `Browser request failed: ${method} ${path}`, 1);
      }
      if (!result.response) {
        throw new CliError(`Browser request returned no response: ${method} ${path}`, 1);
      }
      return result.response;
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await runner(buildCloseScript(spaceName), 15000);
      } catch {
        // Best-effort cleanup; do not mask primary command errors.
      }
    },
  };
}

export async function captureEgoLoginQr(
  opts: CaptureLoginQrOptions,
  runner: EgoScriptRunner = defaultRunEgoScript
): Promise<CaptureLoginQrResult> {
  if (!opts.agreeTerms) {
    throw new CliError(
      'Refusing to display or save login QR code without agreement confirmation — pass --agree-terms to confirm Yuque terms of service.',
      2
    );
  }
  const spaceName = opts.spaceName ?? createSpaceName('yuque-cli-login');
  const result = await runner(
    buildCaptureQrScript(spaceName, opts.host, opts.qrPath),
    opts.timeoutMs + 20000
  );
  if (!result.ok) {
    if (result.kind === 'captcha' || result.kind === 'auth') {
      throw formatAuthOrCaptchaError(result.kind, opts.host);
    }
    throw new CliError(result.message || 'Failed to capture login QR code.', 1);
  }
  if (result.kind === 'already_logged_in') {
    return { status: 'already_logged_in', url: result.url };
  }
  if (result.qrDataBase64) {
    writeFileSync(opts.qrPath, Buffer.from(result.qrDataBase64, 'base64'));
  }
  return { status: 'qr_saved', qrPath: opts.qrPath };
}
