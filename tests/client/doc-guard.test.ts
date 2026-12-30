import { describe, expect, it } from 'vitest';
import { assertBodyPreserved, prepareMetadataOnlyUpdate } from '../../src/client/doc-guard.js';

describe('doc-guard', () => {
  it('prefers body_lake with format lake when present', () => {
    expect(
      prepareMetadataOnlyUpdate(
        {
          type: 'Doc',
          format: 'markdown',
          body: '# hi',
          body_lake: '<!doctype lake><p>hi</p>',
          word_count: 2,
        },
        'ns/doc'
      )
    ).toEqual({
      body: '<!doctype lake><p>hi</p>',
      format: 'lake',
      field: 'body_lake',
    });
  });

  it('falls back to body when body_lake is absent and preserves html/lake formats', () => {
    expect(
      prepareMetadataOnlyUpdate(
        { type: 'Doc', format: 'markdown', body: '# hi', word_count: 2 },
        'ns/doc'
      )
    ).toEqual({ body: '# hi', format: 'markdown', field: 'body' });
    expect(
      prepareMetadataOnlyUpdate(
        { type: 'Doc', format: 'html', body: '<p>hi</p>', word_count: 2 },
        'ns/doc'
      )
    ).toEqual({ body: '<p>hi</p>', format: 'html', field: 'body' });
    expect(
      prepareMetadataOnlyUpdate(
        { type: 'Doc', format: 'lake', body: '<p>hi</p>', word_count: 2 },
        'ns/doc'
      )
    ).toEqual({ body: '<p>hi</p>', format: 'lake', field: 'body' });
  });

  it('handles non-string bodies and falls back to body on verification', () => {
    const preserved = {
      body: '<!doctype lake><p>keep</p>',
      format: 'lake',
      field: 'body_lake' as const,
    };
    expect(() =>
      assertBodyPreserved({ body: '<!doctype lake><p>keep</p>' }, preserved, 'ns/doc')
    ).not.toThrow();
    expect(() => assertBodyPreserved({ body_lake: null, body: null }, preserved, 'ns/doc')).toThrow(
      /Post-update verification failed/
    );
  });

  it.each([
    { type: 'Table', format: 'laketable', body: '' },
    { type: 'Sheet', format: 'lakesheet', body: '' },
    { type: 'Board', format: 'lakeboard', body: '' },
    { type: 'Thread', format: 'markdown', body: '' },
    { type: 'Doc', format: 'laketable', body: '' },
  ])('refuses non-writable doc type %j', (doc) => {
    expect(() => prepareMetadataOnlyUpdate(doc, 'ns/doc')).toThrow(/Refusing metadata-only update/);
  });

  it('refuses when original body is missing or empty despite non-zero word_count', () => {
    expect(() => prepareMetadataOnlyUpdate({ type: 'Doc', format: 'lake' }, 'ns/doc')).toThrow(
      /empty or unreadable/
    );
    expect(() =>
      prepareMetadataOnlyUpdate(
        { type: 'Doc', format: 'lake', body: '', body_lake: '', word_count: 10 },
        'ns/doc'
      )
    ).toThrow(/empty or unreadable/);
  });

  it('refuses empty body/body_lake even when word_count is 0 to protect unpublished drafts', () => {
    expect(() =>
      prepareMetadataOnlyUpdate(
        { type: 'Doc', format: 'lake', body: '', body_lake: '', word_count: 0 },
        'ns/doc'
      )
    ).toThrow(/unpublished web draft[\s\S]*catalog rename[\s\S]*catalog public[\s\S]*slug-only/);
  });

  it('throws when post-write body does not match preserved body', () => {
    const preserved = {
      body: '<!doctype lake><p>keep</p>',
      format: 'lake',
      field: 'body_lake' as const,
    };
    expect(() =>
      assertBodyPreserved({ body_lake: '<!doctype lake><p>keep</p>' }, preserved, 'ns/doc')
    ).not.toThrow();
    expect(() => assertBodyPreserved({ body_lake: '' }, preserved, 'ns/doc')).toThrow(
      /Post-update verification failed/
    );
  });
});
