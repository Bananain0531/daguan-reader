import type {BookImageAsset, BookIllustration, Chapter} from './sample-book';

export const MAX_BOOK_IMAGE_BYTES = 8_000_000;
export const MAX_IMAGE_BYTES = 768_000;
export const MAX_BOOK_IMAGES = 500;
const MAX_EDGE = 1600;
const dataPattern = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
type Raster = {mime: string; width: number; height: number};
const u16 = (bytes: Uint8Array, offset: number) => bytes[offset] * 256 + bytes[offset + 1];
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
export function rasterImageInfo(bytes: Uint8Array): Raster | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && ascii(bytes, 1, 4) === 'PNG' && bytes[0] === 137 && ascii(bytes, 12, 16) === 'IHDR')
    return {mime: 'image/png', width: view.getUint32(16), height: view.getUint32(20)};
  if (bytes.length >= 10 && /^GIF8[79]a$/.test(ascii(bytes, 0, 6)))
    return {mime: 'image/gif', width: view.getUint16(6, true), height: view.getUint16(8, true)};
  if (bytes.length >= 12 && bytes[0] === 255 && bytes[1] === 216) {
    for (let offset = 2; offset + 8 < bytes.length;) {
      if (bytes[offset] !== 255) {offset++; continue;}
      const marker = bytes[offset + 1]; offset += 2;
      if (marker === 255 || marker === 216 || marker === 217 || marker >= 208 && marker <= 215) continue;
      const length = u16(bytes, offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker))
        return {mime: 'image/jpeg', width: u16(bytes, offset + 5), height: u16(bytes, offset + 3)};
      offset += length;
    }
  }
  if (bytes.length >= 30 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    const type = ascii(bytes, 12, 16);
    if (type === 'VP8X') return {mime: 'image/webp', width: 1 + bytes[24] + bytes[25] * 256 + bytes[26] * 65536, height: 1 + bytes[27] + bytes[28] * 256 + bytes[29] * 65536};
    if (type === 'VP8 ') return {mime: 'image/webp', width: view.getUint16(26, true) & 16383, height: view.getUint16(28, true) & 16383};
    if (type === 'VP8L' && bytes[20] === 47) return {mime: 'image/webp', width: 1 + ((bytes[21] | bytes[22] << 8) & 16383), height: 1 + ((bytes[22] >> 6 | bytes[23] << 2 | bytes[24] << 10) & 16383)};
  }
}
function base64(bytes: Uint8Array): string {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 32768) text += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(text);
}
function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
function reasonable(info: Raster): boolean {
  return Number.isInteger(info.width) && Number.isInteger(info.height) && info.width > 0 && info.height > 0 && info.width * info.height <= 40_000_000 && Math.max(info.width, info.height) <= 50_000;
}
function sanitizedSVG(bytes: Uint8Array): Blob | undefined {
  if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined' || bytes.byteLength > 1_000_000) return;
  const text = new TextDecoder().decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return;
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg' || doc.querySelectorAll('*').length > 50_000) return;
  const allowed = /^(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|defs|lineargradient|radialgradient|stop|clippath|mask|pattern|title|desc|use)$/i;
  for (const element of [doc.documentElement, ...Array.from(doc.querySelectorAll('*'))]) {
    if (!allowed.test(element.localName)) {element.remove(); continue;}
    for (const attribute of Array.from(element.attributes)) {
      if (/^on|^style$|^src$/i.test(attribute.name) || /href$/i.test(attribute.name) && !/^#[\w-]+$/.test(attribute.value) || /url\s*\(/i.test(attribute.value) && !/^url\(#[\w-]+\)$/.test(attribute.value)) element.removeAttribute(attribute.name);
    }
  }
  return new Blob([new XMLSerializer().serializeToString(doc)], {type: 'image/svg+xml'});
}
async function resizedImage(bytes: Uint8Array, info?: Raster, svg = false): Promise<{data: string; info: Raster} | undefined> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' && typeof createImageBitmap === 'undefined') return;
  const blob = svg ? sanitizedSVG(bytes) : new Blob([Uint8Array.from(bytes).buffer], {type: info!.mime});
  if (!blob) return;
  let bitmap: ImageBitmap | undefined, image: HTMLImageElement | undefined, url = '';
  try {
    if (typeof createImageBitmap === 'function') {
      try {bitmap = await createImageBitmap(blob);} catch {/* SVG support varies; the local image decoder is the fallback. */}
    }
    if (!bitmap) {
      if (typeof Image === 'undefined') return;
      image = new Image(); url = URL.createObjectURL(blob);
      await new Promise<void>((resolve, reject) => {image!.onload = () => resolve(); image!.onerror = () => reject(new Error('无法解码插图')); image!.src = url;});
    }
    const source = bitmap || image!, width = bitmap?.width || image!.naturalWidth, height = bitmap?.height || image!.naturalHeight;
    if (!reasonable({mime: 'image/jpeg', width, height})) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d'); if (!context) return;
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.65, 0.48, 0.32]) {
      const data = canvas.toDataURL('image/jpeg', quality), match = data.match(dataPattern);
      if (match && match[2].length * 3 / 4 <= MAX_IMAGE_BYTES) return {data, info: {mime: 'image/jpeg', width: canvas.width, height: canvas.height}};
    }
  } catch {return;}
  finally {bitmap?.close(); if (url) URL.revokeObjectURL(url);}
}

/** Embed only local raster data, avoiding remote resources and active SVG in saved books. */
export function createBookImageCollector() {
  const assets: BookImageAsset[] = [], known = new Map<string, BookImageAsset>();
  let totalBytes = 0;
  return {assets, async add(bytes: Uint8Array, mime = '', key?: string): Promise<BookImageAsset | undefined> {
    if (key && known.has('key:' + key)) return known.get('key:' + key);
    if (!bytes.byteLength || bytes.byteLength > 20_000_000) return;
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer)), value => value.toString(16).padStart(2, '0')).join('');
    if (known.has(hash)) {const found = known.get(hash)!; if (key) known.set('key:' + key, found); return found;}
    let info = rasterImageInfo(bytes), data: string;
    const svg = !info && (mime === 'image/svg+xml' || /<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 1000))));
    if (!info && !svg || info && !reasonable(info)) return;
    if (svg || bytes.byteLength > MAX_IMAGE_BYTES || Math.max(info!.width, info!.height) > MAX_EDGE) {
      const resized = await resizedImage(bytes, info, svg);
      if (!resized) return;
      data = resized.data; info = resized.info;
    } else data = `data:${info!.mime};base64,${base64(bytes)}`;
    const storedBytes = Math.floor(data.slice(data.indexOf(',') + 1).length * 3 / 4);
    if (assets.length >= MAX_BOOK_IMAGES) throw new Error('插图数量过多，最多支持 500 张不同插图。');
    if (totalBytes + storedBytes > MAX_BOOK_IMAGE_BYTES) throw new Error('插图总大小过大，请使用图片较少或已压缩的书籍。');
    const asset = {id: `image-${assets.length + 1}`, data, width: info!.width, height: info!.height};
    assets.push(asset); totalBytes += storedBytes; known.set(hash, asset); if (key) known.set('key:' + key, asset);
    return asset;
  }};
}

/** Server-side shape, byte signatures and anchors are checked before persistence. */
export function validateBookImages(value: Record<string, unknown>, chapters: Chapter[]): {assets?: BookImageAsset[]; illustrations: (BookIllustration[] | undefined)[]} {
  const raw = value.assets;
  if (raw !== undefined && (!Array.isArray(raw) || raw.length > MAX_BOOK_IMAGES)) throw new Error('插图数量或数据无效。');
  const ids = new Set<string>(); let bytes = 0;
  const assets = (raw as unknown[] | undefined)?.map(item => {
    if (!item || typeof item !== 'object') throw new Error('插图数据无效。');
    const image = item as Record<string, unknown>;
    if (typeof image.id !== 'string' || !/^[\w-]{1,100}$/.test(image.id) || ids.has(image.id) || typeof image.data !== 'string' || image.data.length > MAX_IMAGE_BYTES * 4 / 3 + 100) throw new Error('插图数据无效。');
    const match = image.data.match(dataPattern); if (!match || match[2].length % 4 !== 0) throw new Error('插图格式无效，请使用内嵌的普通图片。');
    const decoded = decodeBase64(match[2]), info = rasterImageInfo(decoded);
    if (!info || !reasonable(info) || info.mime !== `image/${match[1]}` || image.width !== info.width || image.height !== info.height || Math.max(info.width, info.height) > MAX_EDGE) throw new Error('插图尺寸或格式无效。');
    bytes += decoded.byteLength; if (bytes > MAX_BOOK_IMAGE_BYTES) throw new Error('插图总大小过大。');
    ids.add(image.id); return {id: image.id, data: image.data, width: info.width, height: info.height};
  });
  let references = 0;
  const illustrations = chapters.map((chapter, index) => {
    const source = (value.chapters as Record<string, unknown>[])[index].illustrations;
    if (source === undefined) return undefined;
    if (!Array.isArray(source) || source.length > 1000) throw new Error('插图位置无效。');
    return source.map((entry: unknown): BookIllustration => {
      if (++references > 3000 || !entry || typeof entry !== 'object') throw new Error('插图位置过多或无效。');
      const ref = entry as Record<string, unknown>;
      if (typeof ref.imageId !== 'string' || !ids.has(ref.imageId) || !Number.isInteger(ref.beforeParagraph) || (ref.beforeParagraph as number) < 0 || (ref.beforeParagraph as number) > chapter.paragraphs.length || ref.alt !== undefined && (typeof ref.alt !== 'string' || ref.alt.length > 1000) || ref.kind !== undefined && ref.kind !== 'image' && ref.kind !== 'pdf-page') throw new Error('插图位置或引用无效。');
      return {imageId: ref.imageId, beforeParagraph: ref.beforeParagraph as number, ...(typeof ref.alt === 'string' ? {alt: ref.alt} : {}), ...(ref.kind ? {kind: ref.kind as 'image' | 'pdf-page'} : {})};
    });
  });
  return {assets, illustrations};
}
