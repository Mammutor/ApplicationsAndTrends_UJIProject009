/**
 * Client-side photo preparation for submissions.
 *
 * Photos are downscaled to ≤ 1280 px (longest side) and re-encoded as JPEG (quality 0.8).
 * Re-encoding through a canvas also strips EXIF metadata — including GPS coordinates that
 * could reveal where the submitter took the picture.
 */

export const PHOTO_MAX_DIMENSION = 1280;
export const PHOTO_QUALITY = 0.8;
/** Refuse to decode anything bigger than this (protects low-memory phones). */
export const PHOTO_MAX_INPUT_BYTES = 25 * 1024 * 1024;
/** Fallback (no canvas available): keep the original only if it is this small. */
export const PHOTO_MAX_PASSTHROUGH_BYTES = 1.5 * 1024 * 1024;

/** MIME types that `safeUrl(url, { allowData: 'image' })` accepts as data URLs. */
const DATA_URL_TYPES = /^image\/(jpeg|jpg|png|webp|gif)$/i;

export interface PhotoOptions {
  maxDimension?: number;
  quality?: number;
}

type Drawable = ImageBitmap | HTMLImageElement;

async function decode(blob: Blob): Promise<{ img: Drawable; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      if (bmp.width > 0 && bmp.height > 0) return { img: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close() };
    } catch {
      /* fall through to <img> decoding */
    }
  }
  if (typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') throw new Error('No image decoder available');
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!width || !height) throw new Error('Image has no size');
    return { img, width, height, release: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/**
 * Downscale + re-encode `blob` as JPEG. Rejects when the browser cannot decode the image or
 * has no 2D canvas (callers fall back to `photoFallbackDataUrl` or drop the photo).
 */
export async function compressPhoto(blob: Blob, opts: PhotoOptions = {}): Promise<Blob> {
  if (!blob || blob.size === 0) throw new Error('Empty photo');
  if (blob.size > PHOTO_MAX_INPUT_BYTES) throw new Error('Photo too large');
  if (blob.type && !blob.type.startsWith('image/')) throw new Error('Not an image');
  const max = opts.maxDimension ?? PHOTO_MAX_DIMENSION;
  const quality = opts.quality ?? PHOTO_QUALITY;
  const { img, width, height, release } = await decode(blob);
  try {
    const scale = Math.min(1, max / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff'; // JPEG has no alpha: paint transparent PNGs on white, not black
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        return await canvas.convertToBlob({ type: 'image/jpeg', quality });
      }
    }
    if (typeof document === 'undefined') throw new Error('No canvas available');
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No 2D canvas available');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!out) throw new Error('Canvas encoding failed');
    return out;
  } finally {
    release();
  }
}

/** Read a Blob as a data URL. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the photo'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Photo → `data:image/jpeg;base64,…` (≤ 1280 px, quality 0.8) for the demo store.
 * When the browser cannot re-encode, small JPEG/PNG/WebP/GIF files are kept as they are;
 * anything else rejects.
 */
export async function photoToDataUrl(blob: Blob, opts: PhotoOptions = {}): Promise<string> {
  let encoded: Blob | null = null;
  try {
    encoded = await compressPhoto(blob, opts);
  } catch {
    encoded = null;
  }
  if (encoded) return blobToDataUrl(encoded);
  if (DATA_URL_TYPES.test(blob.type) && blob.size <= PHOTO_MAX_PASSTHROUGH_BYTES) {
    const url = await blobToDataUrl(blob);
    if (url.startsWith('data:image/')) return url;
  }
  throw new Error('The photo could not be processed');
}

/** Photo → JPEG `File` ready for upload (falls back to the original blob when re-encoding fails). */
export async function photoToUploadFile(blob: Blob, opts: PhotoOptions = {}): Promise<File> {
  let out: Blob = blob;
  try {
    out = await compressPhoto(blob, opts);
  } catch {
    out = blob;
  }
  const type = out.type || 'image/jpeg';
  const ext = /png$/i.test(type) ? 'png' : /webp$/i.test(type) ? 'webp' : /gif$/i.test(type) ? 'gif' : 'jpg';
  return new File([out], `photo.${ext}`, { type });
}
