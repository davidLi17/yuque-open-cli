import { Command } from 'commander';
import { resolveHost, resolveTimeoutMs } from '../config.js';
import { UsageError } from '../errors.js';
import { printJson, printOk, printTable } from '../output.js';
import { getWebAuthStatus, listBookStacks } from '../client/api/web.js';
import {
  captureEgoLoginQr,
  openEgoBrowserSession,
  type CaptureQrFn,
  type OpenSessionFn,
} from '../client/ego-browser.js';

interface GlobalWebOptions {
  host?: string;
  timeout?: string;
  json?: boolean;
}

interface WebLoginOptions {
  qr?: string;
  agreeTerms?: boolean;
}

export function registerWebCommands(
  program: Command,
  deps: { openSession?: OpenSessionFn; captureQr?: CaptureQrFn } = {}
): void {
  const openSession = deps.openSession ?? openEgoBrowserSession;
  const captureQr = deps.captureQr ?? captureEgoLoginQr;

  const web = program
    .command('web')
    .description('Web-session status, QR login, and read-only book stack listing via ego-browser');

  const status = web
    .command('status')
    .description('Check whether ego lite is logged in to Yuque')
    .action(async () => {
      const globalOpts = status.optsWithGlobals<GlobalWebOptions>();
      const host = resolveHost(globalOpts.host);
      const session = await openSession({
        host,
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const user = await getWebAuthStatus(session);
        if (globalOpts.json) {
          printJson({ logged_in: true, ...user, host });
          return;
        }
        printOk(`Logged in as ${user.name} (${user.login}, id=${user.id})`);
      } finally {
        await session.close();
      }
    });

  const login = web
    .command('login')
    .description('Save the WeChat login QR code image when logged out (requires --agree-terms)')
    .option('--qr <path>', 'output path for the WeChat login QR code PNG image')
    .option('--agree-terms', 'explicitly confirm Yuque terms of service before showing QR', false)
    .action(async () => {
      const localOpts = login.opts<WebLoginOptions>();
      const globalOpts = login.optsWithGlobals<GlobalWebOptions>();
      if (!localOpts.qr || localOpts.qr.trim() === '') {
        throw new UsageError('--qr <path> is required to save the login QR code image');
      }
      if (!localOpts.agreeTerms) {
        throw new UsageError(
          'You must pass --agree-terms to confirm Yuque terms of service before displaying or saving the login QR code.'
        );
      }

      const result = await captureQr({
        host: resolveHost(globalOpts.host),
        qrPath: localOpts.qr.trim(),
        agreeTerms: true,
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      if (globalOpts.json) {
        printJson(result);
        return;
      }
      if (result.status === 'already_logged_in') {
        printOk('Already logged in to Yuque in ego lite (no QR code needed)');
        return;
      }
      printOk(`Saved login QR code to ${result.qrPath} — scan with WeChat on your phone`);
    });

  const stacks = web
    .command('stacks')
    .description('List personal book stacks/groups (read-only)')
    .action(async () => {
      const globalOpts = stacks.optsWithGlobals<GlobalWebOptions>();
      const session = await openSession({
        host: resolveHost(globalOpts.host),
        timeoutMs: resolveTimeoutMs(globalOpts.timeout),
      });
      try {
        const items = await listBookStacks(session);
        if (globalOpts.json) {
          printJson(items);
          return;
        }
        printTable(items, [
          { key: 'id', header: 'ID' },
          { key: 'name', header: 'NAME' },
          { key: 'books', header: 'BOOKS', format: (s) => String((s.books ?? []).length) },
          { key: 'rank', header: 'RANK', format: (s) => String(s.rank ?? '') },
          { key: 'is_default', header: 'DEFAULT', format: (s) => (s.is_default ? 'yes' : '') },
        ]);
      } finally {
        await session.close();
      }
    });
}
