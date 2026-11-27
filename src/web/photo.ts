/**
 * Photos for a check: from the file picker / camera, or one of the demo samples. Large photos are
 * scaled down (longest side 1280 px, JPEG) before they go to a model: the hint and the verdict
 * read the same pixels, and the cloud request stays small.
 */
import type { PhotoInput } from '../device/photoCheck';

export const PHOTO_MAX_SIDE = 1280;

export interface PreparedPhoto {
  photo: PhotoInput;
  /** Object URL for the <img> on screen. */
  url: string;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function scaled(blob: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, PHOTO_MAX_SIDE / Math.max(bmp.width, bmp.height));
  if (k === 1 && (blob.type === 'image/jpeg' || blob.type === 'image/png')) {
    bmp.close();
    return blob;
  }
  const w = Math.round(bmp.width * k);
  const hgt = Math.round(bmp.height * k);
  const canvas = new OffscreenCanvas(w, hgt);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, hgt);
  bmp.close();
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

export async function preparePhoto(blob: Blob): Promise<PreparedPhoto> {
  if (!/^image\//.test(blob.type)) throw new Error('unsupported_image');
  const out = await scaled(blob);
  const mimeType = out.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return { photo: { mimeType, base64: toBase64(await out.arrayBuffer()) }, url: URL.createObjectURL(out) };
}

export async function photoFromUrl(url: string): Promise<PreparedPhoto> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`sample photo ${r.status}`);
  return preparePhoto(await r.blob());
}
