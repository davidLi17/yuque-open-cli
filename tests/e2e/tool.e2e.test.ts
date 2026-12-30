import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FixtureServer } from './fixture-server.js';
import { runYuque } from './run-cli.js';

let server: FixtureServer;
let host: string;

beforeEach(async () => {
  server = new FixtureServer();
  host = await server.start();
});

afterEach(async () => {
  await server.stop();
});

const wire = () => server.requests.map(({ method, path }) => `${method} ${path}`);

describe('tool command', () => {
  it('archives a note without the caller resending its content', async () => {
    const content = { source: 'hi', html: '<p>hi</p>', abstract: 'hi' };
    server.route('GET', '/api/v2/notes/7', { body: { data: { id: 7, slug: 'n', content } } });
    server.route('PUT', '/api/v2/notes/7', {
      body: { data: { data: { id: 7, slug: 'n', content, status: 9 } } },
    });
    const result = await runYuque(['tool', 'update-note', '{"note_id":7,"status":"archived"}'], {
      host,
    });
    expect(result.code).toBe(0);
    expect(server.requests[1].body).toEqual({ ...content, status: 9 });
    expect(server.requests[1].headers['x-auth-token']).toBe('e2e-test-token');
  });

  it('writes a YMD body from stdin through the YMD API', async () => {
    const ymd = '<callout kind="info">\n"提示"\n</callout>\n';
    server.route('PUT', '/api/v2/yfm/docs', { body: { data: { doc_id: 5 } } });
    const result = await runYuque(
      ['tool', 'update-doc', '{"repo_id":"a/b","doc_id":5}', '--body-file', '-'],
      { host, input: ymd }
    );
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(server.requests[0].body).toEqual({ doc_id: 5, yfm: ymd });
  });

  it('keeps stdout valid JSON when creating a doc succeeds but the TOC update fails', async () => {
    server.route('POST', '/api/v2/yfm/docs', { body: { data: { doc_id: 5, title: 'T' } } });
    const result = await runYuque(['tool', 'create-doc', '{"repo_id":"a/b","title":"T"}'], {
      host,
    });
    expect(result.code).toBe(0);
    expect(wire()).toEqual(['POST /api/v2/yfm/docs', 'PUT /api/v2/repos/a/b/toc']);
    expect(() => JSON.parse(result.stdout) as unknown).not.toThrow();
    expect(result.stderr).toContain('failed to auto-append to TOC');
  });

  it('exits 4 when the API returns 404', async () => {
    const result = await runYuque(['tool', 'get-book', '{"repo_id":1}'], { host });
    expect(result.code).toBe(4);
  });
});
