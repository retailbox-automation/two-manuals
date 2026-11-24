/**
 * Loads a manual section produced by tools/slice_manual.py (served by Firebase Hosting from
 * /manuals/<id>.json and /manuals/<id>.pdf) and turns it into a ManualSection for the pack builder.
 */
import { z } from 'zod';
import type { ManualSection } from './packBuilder';

const SliceSchema = z
  .object({
    manual: z.enum(['seat', 'car']),
    title: z.string().min(1).max(200),
    firstPage: z.number().int().positive(),
    lastPage: z.number().int().positive(),
    source: z.string().optional(),
    pages: z
      .array(z.object({ page: z.number().int().positive(), label: z.string().nullable().optional(), text: z.string() }))
      .min(1),
  })
  .refine((s) => s.firstPage <= s.lastPage, { message: 'firstPage is after lastPage' })
  .refine((s) => s.pages.every((p) => p.page >= s.firstPage && p.page <= s.lastPage), {
    message: 'a page is outside the section range',
  });

type FetchLike = (url: string) => Promise<Response>;

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function get(fetchFn: FetchLike, url: string): Promise<Response> {
  const r = await fetchFn(url);
  if (!r.ok) throw new Error(`could not load ${url}: HTTP ${r.status}`);
  return r;
}

/**
 * @param jsonUrl URL of the slicer JSON; the PDF is expected next to it with the same name.
 * @param opts.kind "text" (default; exact PDF page markers, fewer tokens) or "pdf" (keeps diagrams).
 */
export async function loadSection(
  jsonUrl: string,
  opts: { kind?: 'text' | 'pdf'; fetch?: FetchLike } = {},
): Promise<ManualSection> {
  const fetchFn: FetchLike = opts.fetch ?? ((u) => fetch(u));
  const parsed = SliceSchema.safeParse(await (await get(fetchFn, jsonUrl)).json());
  if (!parsed.success) throw new Error(`bad manual section ${jsonUrl}: ${z.prettifyError(parsed.error)}`);
  const s = parsed.data;
  const base = { manual: s.manual, title: s.title, firstPage: s.firstPage, lastPage: s.lastPage };
  if (opts.kind === 'pdf') {
    const pdfUrl = jsonUrl.replace(/\.json$/, '.pdf');
    const bytes = new Uint8Array(await (await get(fetchFn, pdfUrl)).arrayBuffer());
    return { ...base, content: { kind: 'pdf', base64: toBase64(bytes) } };
  }
  return { ...base, content: { kind: 'text', pages: s.pages.map((p) => ({ page: p.page, text: p.text, label: p.label ?? null })) } };
}
