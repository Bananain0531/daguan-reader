import type {ReaderBook, Chapter} from './sample-book';
import JSZip from 'jszip';
import {createBookImageCollector} from './book-images';

const MAX_TEXT = 8_000_000;
const BLOCK_SELECTOR = 'p,li,blockquote,pre';
type ParseProgress = (completed: number, total: number) => void;

function withTimeout<T>(promise: Promise<T>, ms = 45000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('解析超时，请尝试较小或未加密的文件。')), ms);
    promise.then(value => {clearTimeout(timer); resolve(value);}, error => {clearTimeout(timer); reject(error);});
  });
}
function cleanText(text: string) {return text.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();}
function splitParagraph(text: string, preserveLines = false): string[] {
  const result: string[] = [];
  let rest = preserveLines ? text.split('\n').map(cleanText).join('\n').trim() : cleanText(text);
  while (rest.length > 1400) {
    let end = -1;
    for (const match of rest.slice(0, 1400).matchAll(/[。！？；][”"’')）]?/g)) if (match.index! > 700) end = match.index! + match[0].length;
    if (end < 700) end = rest.lastIndexOf('. ', 1400);
    if (end < 700) end = rest.lastIndexOf(' ', 1400);
    if (end < 1) end = 1400; else if (rest.charAt(end) === ' ' || rest.charAt(end) === '.') end++;
    if (/[\uD800-\uDBFF]/.test(rest.charAt(end - 1))) end--;
    result.push(rest.slice(0, end).trim()); rest = rest.slice(end).trim();
  }
  if (rest) result.push(rest);
  return result;
}

function blockText(block: Element): {text: string; preserveLines: boolean} {
  const preserveLines = block.localName.toLowerCase() === 'pre' || Boolean(block.querySelector('br'));
  if (!preserveLines) return {text: block.textContent || '', preserveLines};
  const read = (node: Node): string => {
    if (node.nodeType === 3) return node.textContent || '';
    if (node.nodeType !== 1) return '';
    if ((node as Element).localName.toLowerCase() === 'br') return '\n';
    return Array.from(node.childNodes).map(read).join('');
  };
  return {text: read(block), preserveLines};
}

/** Resolve an archive member without allowing remote URLs or escaping the ZIP root. */
function archivePath(reference: string, source: string): string | undefined {
  const value = reference.trim();
  if (!value || value.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) return;
  const path = value.split(/[?#]/, 1)[0];
  let decoded: string;
  try {decoded = decodeURIComponent(path);} catch {return;}
  if (!decoded || /[\u0000\\]/.test(decoded) || decoded.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(decoded)) return;
  let sourcePath: string;
  try {sourcePath = decodeURIComponent(source.split(/[?#]/, 1)[0]);} catch {return;}
  const sourceDirectory = sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1);
  const parts: string[] = [];
  for (const part of (decoded.startsWith('/') ? decoded : sourceDirectory + decoded).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {if (!parts.length) return; parts.pop();} else parts.push(part);
  }
  return parts.join('/');
}
function imageMime(path: string) {
  const extension = path.split('.').pop()?.toLowerCase();
  return ({jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp'} as Record<string, string>)[extension ?? ''];
}

type ImageReference = {element: Element; beforeParagraph: number};
/** Keep the existing text blocks and their source indices; illustrations live between them. */
function chapterContent(body: Element) {
  let blocks = Array.from(body.querySelectorAll(BLOCK_SELECTOR))
    .filter(element => !element.querySelector(BLOCK_SELECTOR) && cleanText(element.textContent ?? ''));
  if (!blocks.length) blocks = Array.from(body.children).filter(element => cleanText(element.textContent ?? ''));
  if (!blocks.length && cleanText(body.textContent ?? '')) blocks = [body];
  const paragraphs: string[] = [];
  const blockEnds = new Map<Element, number>();
  for (const block of blocks) {const value = blockText(block); paragraphs.push(...splitParagraph(value.text, value.preserveLines)); blockEnds.set(block, paragraphs.length);}
  const references: ImageReference[] = [];
  let beforeParagraph = 0;
  const walk = (node: Node, block?: Element) => {
    if (node.nodeType === 3) {
      if (block && cleanText(node.textContent ?? '')) beforeParagraph = blockEnds.get(block) ?? beforeParagraph;
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (blockEnds.has(element)) block = element;
    const name = element.localName.toLowerCase();
    if (name === 'img' || name === 'image') {
      references.push({element, beforeParagraph});
      return;
    }
    if (name === 'svg' && !Array.from(element.getElementsByTagName('*')).some(child => child.localName === 'image')) {
      references.push({element, beforeParagraph});
      return;
    }
    for (const child of Array.from(element.childNodes)) walk(child, block);
  };
  walk(body);
  return {paragraphs, references};
}

export async function loadEpubDocument(file: File, onProgress?: ParseProgress): Promise<ReaderBook> {
  const buffer = await file.arrayBuffer(), zip = await JSZip.loadAsync(buffer);
  const container = zip.file('META-INF/container.xml');
  if (!container) throw new Error('这不是有效的 EPUB 书籍，未找到书籍目录。');
  const entries = Object.values(zip.files);
  if (entries.length > 12000) throw new Error('书籍包含过多文件，请使用较小的 EPUB。');
  let expanded = 0;
  for (const entry of entries) expanded += (entry as unknown as {_data?: {uncompressedSize?: number}})._data?.uncompressedSize ?? 0;
  if (expanded > 120 * 1024 * 1024) throw new Error('书籍解压后过大，Demo 支持 120 MB 以内的书籍内容。');
  const containerDoc = new DOMParser().parseFromString(await container.async('text'), 'application/xml');
  const packagePath = containerDoc.querySelector('rootfile')?.getAttribute('full-path') ?? '';
  const {default: Epub} = await import('epubjs');
  const epub = Epub({replacements: 'none'});
  const images = createBookImageCollector();
  try {
    await withTimeout(epub.open(buffer, 'binary') as Promise<object>); await withTimeout(epub.ready);
    const metadata = await epub.loaded.metadata, navigation = await epub.loaded.navigation;
    const extra = metadata as unknown as Record<string, string | undefined>;
    const bookMetadata = {
      ...(extra.identifier ? {identifier: extra.identifier.slice(0, 500)} : {}),
      ...(extra.language ? {language: extra.language.slice(0, 80)} : {}),
      ...(extra.publisher ? {publisher: extra.publisher.slice(0, 500)} : {}),
    };
    try {
      const opf = zip.file(packagePath);
      if (opf) {
        const packageDoc = new DOMParser().parseFromString(await opf.async('text'), 'application/xml');
        const names = Array.from(packageDoc.getElementsByTagName('*')).filter(element => ['creator', 'contributor'].includes(element.localName));
        const translator = names.find(element => element.getAttribute('opf:role') === 'trl' || Array.from(packageDoc.getElementsByTagName('meta')).some(meta => meta.getAttribute('refines') === '#' + element.id && meta.getAttribute('property') === 'role' && meta.textContent?.trim() === 'trl'));
        if (translator?.textContent) (bookMetadata as typeof bookMetadata & {translator?: string}).translator = cleanText(translator.textContent).slice(0, 500);
      }
    } catch {/* Optional bibliographic metadata must not block a readable EPUB. */}
    const sections: ReturnType<typeof epub.spine.get>[] = [];
    epub.spine.each((section: ReturnType<typeof epub.spine.get>) => {if (section.linear !== false && !section.properties.includes('nav')) sections.push(section);});
    if (sections.length > 1500) throw new Error('章节数量过多，Demo 最多支持 1500 个章节。');
    const navItems = (items: typeof navigation.toc): typeof navigation.toc => items.flatMap(item => [item, ...navItems(item.subitems ?? [])]);
    const toc = navItems(navigation.toc), chapters: Chapter[] = [];
    let total = 0;
    for (const [index, section] of sections.entries()) {
      onProgress?.(index, sections.length);
      await withTimeout(Promise.resolve(section.load(epub.load.bind(epub))));
      try {
        const doc = section.document;
        if (doc.querySelector('parsererror')) throw new Error('书籍章节格式损坏，无法读取。');
        doc.querySelectorAll('script,style,noscript,iframe,object').forEach(element => element.remove());
        const body = doc.querySelector('body') ?? doc.documentElement;
        const heading = cleanText(body.querySelector('h1,h2,h3')?.textContent ?? '');
        const {paragraphs, references} = chapterContent(body);
        total += paragraphs.join('').length;
        if (total > MAX_TEXT) throw new Error('书籍文字过多，请使用较小的文件。');
        const illustrations: NonNullable<Chapter['illustrations']> = [];
        const sourcePath = section.url?.startsWith('/') ? section.url : archivePath(section.href, packagePath) ?? section.href;
        for (const {element, beforeParagraph} of references) {
          // Corrupt or unsupported pictures are optional; the surrounding text remains readable.
          try {
            let asset;
            if (element.localName.toLowerCase() === 'svg') {
              const serialized = new XMLSerializer().serializeToString(element);
              asset = await images.add(new TextEncoder().encode(serialized), 'image/svg+xml', `svg:${serialized}`);
            } else {
              const reference = element.getAttribute('src') || element.getAttribute('href') || element.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || element.getAttribute('xlink:href') || '';
              const path = archivePath(reference, sourcePath);
              const member = path ? zip.file(path) : null;
              if (!path || !member) continue;
              asset = await images.add(await member.async('uint8array'), imageMime(path), `epub:${path}`);
            }
            if (!asset) continue;
            const alt = cleanText(element.getAttribute('alt') || element.getAttribute('aria-label') || element.getAttribute('title') || '').slice(0, 500);
            illustrations.push({imageId: asset.id, beforeParagraph, ...(alt ? {alt} : {})});
          } catch (error) {
            if (error instanceof Error && /插图总大小|插图数量|图片过大/.test(error.message)) throw error;
            // Missing, malformed and external resources never discard chapter text.
          }
        }
        if (!paragraphs.length && !illustrations.length) continue;
        const title = toc.find(item => item.href.split('#')[0] === section.href.split('#')[0])?.label || heading || `第 ${chapters.length + 1} 节`;
        const semantic = Array.from(body.querySelectorAll('*')).concat(body).map(element => (element.getAttribute('epub:type') || '') + ' ' + (element.getAttribute('role') || '')).join(' ');
        const info = /\b(?:copyright-page|titlepage|halftitlepage|dedication|toc|colophon|imprint|cover|doc-copyright|doc-dedication|doc-toc)\b/i.test(semantic) && !/(?:^|\s)(?:chapter|bodymatter)(?:\s|$)/i.test(semantic);
        chapters.push({id: section.idref || String(section.index), title: cleanText(title), paragraphs, ...(illustrations.length ? {illustrations} : {}), ...(info ? {kind: 'information' as const} : {})});
      } finally {section.unload(); onProgress?.(index + 1, sections.length);}
    }
    if (!chapters.length) throw new Error('没有可阅读的文字或图片，请检查文件是否损坏或已加密。');
    return {id: `epub-${file.name}-${file.lastModified}`, title: metadata.title || file.name.replace(/\.epub$/i, ''), author: metadata.creator || '导入书籍', format: 'EPUB · 图文重排', metadata: bookMetadata, chapters, ...(images.assets.length ? {assets: images.assets} : {})};
  } finally {epub.destroy();}
}
