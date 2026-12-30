import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli.js';
import { listTools } from '../../src/mcp-tools.js';

const api = vi.hoisted(() => ({
  created: [] as unknown[][],
  defaults: { timeout: 0 },
  createNote: vi.fn(),
  updateToc: vi.fn(),
  getRepo: vi.fn(),
  getDoc: vi.fn(),
  updateDoc: vi.fn(),
}));

vi.mock('yuque-mcp/dist/services/yuque-client.js', () => ({
  YuqueClient: class {
    client = { defaults: api.defaults };
    createNote = api.createNote;
    updateToc = api.updateToc;
    getRepo = api.getRepo;
    getDoc = api.getDoc;
    updateDoc = api.updateDoc;
    constructor(...args: unknown[]) {
      api.created.push(args);
    }
  },
}));

const run = (...args: string[]) => runCli(['node', 'yuque', 'tool', ...args]);

let stdout = '';
let stderr = '';
let dir: string;

beforeEach(() => {
  vi.stubEnv('YUQUE_TOKEN', 'test-token');
  vi.stubEnv('YUQUE_HOST', '');
  stdout = '';
  stderr = '';
  api.created.length = 0;
  dir = mkdtempSync(join(tmpdir(), 'yuque-tool-'));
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
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('tool command', () => {
  it('pins the tools exposed by the bundled yuque-mcp version', () => {
    expect(
      listTools()
        .map((tool) => tool.name)
        .sort()
    ).toEqual(
      [
        'get-user',
        'search',
        'list-books',
        'get-book',
        'create-book',
        'update-book',
        'list-docs',
        'get-doc',
        'create-doc',
        'update-doc',
        'get-doc-outline',
        'get-doc-section',
        'update-doc-section',
        'list-doc-versions',
        'get-doc-version',
        'get-toc',
        'update-toc',
        'list-notes',
        'get-note',
        'create-note',
        'update-note',
        'get-resource',
        'create-resource',
        'update-resource',
      ].sort()
    );
  });

  it('lists tools and prints schemas without a token', async () => {
    vi.stubEnv('YUQUE_TOKEN', '');
    vi.stubEnv('YUQUE_PERSONAL_TOKEN', '');
    await expect(run()).resolves.toBe(0);
    expect(stdout).toContain('get-doc');
    stdout = '';
    await expect(run('--json')).resolves.toBe(0);
    expect(JSON.parse(stdout)).toHaveLength(24);
    stdout = '';
    await expect(run('search', '--schema')).resolves.toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ arguments: { required: ['query', 'type'] } });
    await expect(run('get-user')).resolves.toBe(3);
  });

  it('passes token, host and timeout to the yuque-mcp client', async () => {
    api.getRepo.mockResolvedValue({ id: 1, name: 'Book' });
    const args = ['yuque_get_book', '{"repo_id":"a/b"}', '--host', 'x.yuque.com', '--timeout', '5'];
    await expect(run(...args)).resolves.toBe(0);
    expect(api.created).toEqual([['test-token', 'https://x.yuque.com/api/v2']]);
    expect(api.defaults.timeout).toBe(5);
    expect(JSON.parse(stdout)).toMatchObject({ id: 1, name: 'Book' });
  });

  it('reads arguments and body from files', async () => {
    api.createNote.mockResolvedValue({ id: 1 });
    const body = join(dir, 'body.md');
    writeFileSync(body, '\uFEFF# "标题"\n\n`code`\n');
    await expect(run('create-note', '--body-file', body)).resolves.toBe(0);
    expect(api.createNote).toHaveBeenLastCalledWith({ body: '# "标题"\n\n`code`\n' });

    const args = join(dir, 'args.json');
    writeFileSync(args, '{"body":"from args"}');
    await expect(run('create-note', '--args-file', args)).resolves.toBe(0);
    expect(api.createNote).toHaveBeenLastCalledWith({ body: 'from args' });
  });

  it('accepts toc_data as an object or a string', async () => {
    api.updateToc.mockResolvedValue([]);
    const node = { action: 'appendNode', type: 'TITLE', title: 'T' };
    for (const toc_data of [node, JSON.stringify(node)]) {
      await expect(run('update-toc', JSON.stringify({ repo_id: 1, toc_data }))).resolves.toBe(0);
      expect(api.updateToc).toHaveBeenLastCalledWith(1, JSON.stringify(node));
    }
  });

  it.each([
    [['nope'], 'unknown tool'],
    [['constructor'], 'unknown tool'],
    [['create-note', '{bad'], 'must be a JSON object'],
    [['create-note', '[]'], 'must be a JSON object'],
    [['create-note', '{}'], 'body: Required'],
    [['create-note', '{}', '--args-file', 'x'], 'mutually exclusive'],
    [['create-note', '{"body":"a"}', '--body-file', 'package.json'], 'mutually exclusive'],
    [['create-note', '--args-file', '-', '--body-file', '-'], 'stdin'],
    [['create-note', '--body-file', 'no-such-file'], 'cannot read --body-file'],
  ])('rejects %j with exit 2', async (args, message) => {
    await expect(run(...args)).resolves.toBe(2);
    expect(stderr).toContain(message);
    expect(api.createNote).not.toHaveBeenCalled();
  });

  it.each([
    [401, 3],
    [404, 4],
    [429, 5],
    [500, 1],
  ])('maps API status %i to exit %i', async (statusCode, exitCode) => {
    api.getRepo.mockRejectedValue(
      Object.assign(new Error('failed'), { name: 'YuqueError', statusCode })
    );
    await expect(run('get-book', '{"repo_id":1}')).resolves.toBe(exitCode);
    expect(stderr).toContain('yuque: failed');
  });

  it('reports unexpected errors with exit 1', async () => {
    api.getRepo.mockRejectedValue(new Error('boom'));
    await expect(run('get-book', '{"repo_id":1}')).resolves.toBe(1);
  });

  it('guards metadata-only update-doc by preserving body_lake and verifying after write', async () => {
    const lake = '<!doctype lake><p>preserve</p>';
    api.getDoc
      .mockResolvedValueOnce({
        id: 5,
        type: 'Doc',
        format: 'lake',
        body_lake: lake,
        word_count: 1,
      })
      .mockResolvedValueOnce({ id: 5, type: 'Doc', format: 'lake', body_lake: lake });
    api.updateDoc.mockResolvedValueOnce({ id: 5, title: 'Renamed', body_lake: lake });

    await expect(
      run('update-doc', '{"repo_id":"a/b","doc_id":5,"title":"Renamed","public":0}')
    ).resolves.toBe(0);
    expect(api.updateDoc).toHaveBeenCalledWith('a/b', 5, {
      title: 'Renamed',
      public: 0,
      body: lake,
      format: 'lake',
    });
    expect(api.getDoc).toHaveBeenCalledTimes(2);
  });

  it('refuses metadata-only update-doc for Table docs and fails on body mismatch', async () => {
    api.getDoc.mockResolvedValueOnce({ id: 6, type: 'Table', format: 'laketable' });
    await expect(run('update-doc', '{"repo_id":"a/b","doc_id":6,"public":0}')).resolves.toBe(2);
    expect(api.updateDoc).not.toHaveBeenCalled();

    const lake = '<!doctype lake><p>preserve</p>';
    api.getDoc
      .mockResolvedValueOnce({ id: 7, type: 'Doc', format: 'lake', body_lake: lake, word_count: 1 })
      .mockResolvedValueOnce({ id: 7, type: 'Doc', format: 'lake', body_lake: '' });
    api.updateDoc.mockResolvedValueOnce({ id: 7, title: 'Renamed' });
    await expect(run('update-doc', '{"repo_id":"a/b","doc_id":7,"title":"Renamed"}')).resolves.toBe(
      1
    );
    expect(stderr).toContain('Post-update verification failed');
  });
});
