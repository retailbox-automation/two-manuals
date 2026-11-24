import { describe, expect, it } from 'vitest';
import { loadSection } from '../../src/cloud/manualSource';
import seat from '../fixtures/synthetic-seat-manual.json';

const fakeFetch = (routes: Record<string, unknown>) => async (url: string) => {
  if (!(url in routes)) return new Response('not found', { status: 404 });
  const v = routes[url];
  return v instanceof Uint8Array ? new Response(v as unknown as BodyInit) : new Response(JSON.stringify(v));
};

describe('loadSection', () => {
  it('turns a slicer JSON into a text section', async () => {
    const s = await loadSection('/manuals/seat.json', { fetch: fakeFetch({ '/manuals/seat.json': seat }) });
    expect(s).toMatchObject({ manual: 'seat', firstPage: 20, lastPage: 25 });
    expect(s.content.kind).toBe('text');
    if (s.content.kind === 'text') expect(s.content.pages[0]).toMatchObject({ page: 20, label: '18' });
  });

  it('loads the matching PDF as base64 when asked for the pdf kind', async () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // "%PDF"
    const s = await loadSection('/manuals/seat.json', {
      kind: 'pdf',
      fetch: fakeFetch({ '/manuals/seat.json': seat, '/manuals/seat.pdf': pdf }),
    });
    expect(s.content).toEqual({ kind: 'pdf', base64: 'JVBERg==' });
  });

  it('rejects a JSON whose pages fall outside its own range', async () => {
    const bad = { ...seat, pages: [{ page: 99, label: null, text: 'x' }] };
    await expect(loadSection('/m.json', { fetch: fakeFetch({ '/m.json': bad }) })).rejects.toThrow(/outside/);
  });

  it('rejects an unknown manual kind', async () => {
    await expect(loadSection('/m.json', { fetch: fakeFetch({ '/m.json': { ...seat, manual: 'bike' } }) })).rejects.toThrow();
  });

  it('reports a missing file with its URL', async () => {
    await expect(loadSection('/nope.json', { fetch: fakeFetch({}) })).rejects.toThrow(/nope\.json.*404/);
  });
});
