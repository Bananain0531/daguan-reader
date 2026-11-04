import type {BookImageAsset, Chapter, ReaderBook} from './sample-book';
import {MOBI} from './vendor/foliate/mobi.js';
import {createBookImageCollector} from './book-images';

type ParseProgress = (completed: number, total: number) => void;
type NavigationItem = {label?: string; href?: string; subitems?: NavigationItem[]};
type KindleSection = {id?: number | string; linear?: string | boolean; size?: number; createDocument?: () => Promise<Document>};
type KindleBook = {
  sections: KindleSection[];
  toc?: NavigationItem[];
  metadata?: {title?: string; author?: string | string[]; publisher?: string; language?: string | string[]; identifier?: string};
  parser: {parseFromString: (text: string, mime: DOMParserSupportedType) => Document};
  loadFlow?: (index: number) => Promise<Uint8Array>;
  resolveHref: (href: string) => {index: number} | undefined | Promise<{index: number} | undefined>;
  destroy: () => void;
};
type ExtractedImage = {resourceIndex: number; flow?: boolean; beforeBlock: number; alt?: string};

const MAX_FILE = 40 * 1024 * 1024;
const MAX_EXPANDED = 120 * 1024 * 1024;
const MAX_TEXT = 8_000_000;
const MAX_CHAPTERS = 1500;
const MAX_PARAGRAPH = 1400;
const TIMEOUT = 45_000;
const CORRUPT = 'MOBI / AZW3 文件格式损坏，无法读取，请重新导出未加密的书籍。';
const DRM = '该书籍受 DRM 或密码保护，无法导入，请使用合法取得的未加密版本。';

function cleanText(text: string): string {
  return text.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
}

function boundedText(value: unknown, max = 1000): string {
  const text = cleanText(typeof value === 'string' ? value : '');
  const end = text.length > max && /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max;
  return text.slice(0, end);
}

function splitParagraph(text: string): string[] {
  const result: string[] = [];
  let rest = cleanText(text);
  while (rest.length > MAX_PARAGRAPH) {
    let end = -1;
    for (const match of rest.slice(0, MAX_PARAGRAPH).matchAll(/[.!?。！？；;][”"’')）]?(?:\s|$)|\s/g)) {
      const candidate = match.index! + match[0].length;
      if (candidate >= MAX_PARAGRAPH / 2) end = candidate;
    }
    if (end < 1) end = MAX_PARAGRAPH;
    if (/[\uD800-\uDBFF]/.test(rest.charAt(end - 1))) end--;
    result.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) result.push(rest);
  return result;
}

/** Validate the Palm database before passing untrusted record offsets to the parser. */
async function validateContainer(file: File): Promise<void> {
  if (!file.size) throw new Error('文件为空。');
  if (file.size > MAX_FILE) throw new Error('支持 40 MB 以内的书籍文件。');
  if (file.size < 94) throw new Error(CORRUPT);
  const buffer = await file.arrayBuffer();
  const head = new DataView(buffer);
  const signature = new TextDecoder('ascii').decode(new Uint8Array(head.buffer, 60, 8));
  if (signature !== 'BOOKMOBI') throw new Error('这不是有效的 MOBI / AZW3 文件，请勿直接修改扩展名。');
  const count = head.getUint16(76);
  const tableEnd = 78 + count * 8;
  if (count < 2 || tableEnd > file.size) throw new Error(CORRUPT);
  const table = new DataView(buffer, 78, tableEnd - 78);
  const offsets = Array.from({length: count}, (_, index) => table.getUint32(index * 8));
  let previous = tableEnd - 1;
  for (const offset of offsets) {
    if (offset <= previous || offset >= file.size) throw new Error(CORRUPT);
    previous = offset;
  }
  // Only record 0 and an explicitly referenced EXTH-121 combo boundary are
  // headers. Ordinary text can contain the bytes "MOBI" at the same position.
  const pending = [0], seen = new Set<number>();
  while (pending.length) {
    const index = pending.shift()!;
    if (seen.has(index)) continue;
    seen.add(index);
    if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error(CORRUPT);
    const size = (offsets[index + 1] ?? file.size) - offsets[index];
    if (size < 248) throw new Error(CORRUPT);
    const view = new DataView(buffer, offsets[index], size);
    const magic = new TextDecoder('ascii').decode(new Uint8Array(buffer, offsets[index] + 16, 4));
    if (magic !== 'MOBI' || view.getUint32(20) < 232 || view.getUint32(20) + 16 > size) throw new Error(CORRUPT);
    if (view.getUint16(12) !== 0) throw new Error(DRM);
    const length = view.getUint32(4), records = view.getUint16(8), recordSize = view.getUint16(10);
    if (!records || index + records >= count || !recordSize) throw new Error(CORRUPT);
    if (length > MAX_EXPANDED || records * recordSize > MAX_EXPANDED) throw new Error('书籍解压后过大，最多支持 120 MB 的内容。');
    if (view.getUint32(128) & 64) {
      const start = view.getUint32(20) + 16;
      if (start + 12 > size || view.getUint32(start) !== 0x45585448) throw new Error(CORRUPT);
      const exthSize = view.getUint32(start + 4), entries = view.getUint32(start + 8);
      if (exthSize < 12 || start + exthSize > size || entries * 8 > exthSize - 12) throw new Error(CORRUPT);
      let position = start + 12;
      for (let entry = 0; entry < entries; entry++) {
        if (position + 8 > start + exthSize) throw new Error(CORRUPT);
        const type = view.getUint32(position), entrySize = view.getUint32(position + 4);
        if (entrySize < 8 || position + entrySize > start + exthSize) throw new Error(CORRUPT);
        if (type === 121) {
          if (entrySize !== 12) throw new Error(CORRUPT);
          const boundary = view.getUint32(position + 8);
          if (boundary < 0xffffffff) pending.push(boundary);
        }
        position += entrySize;
      }
    }
  }
}

function createTextParser(): KindleBook['parser'] {
  // KF8 files may contain malformed XHTML. Retry the original string as inert
  // HTML instead of serializing parsererror (which would discard the real text).
  const parser = new DOMParser();
  return {
    parseFromString(text, mime) {
      if (text.length > MAX_EXPANDED) throw new Error('书籍解压后过大，最多支持 120 MB 的内容。');
      // Preserve only local record identifiers in inert attributes. No original
      // URL reaches an img element, so parsing never requests an external image.
      const localImage = (tag: string): string => {
        const attributes = new Map<string, string>();
        for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
          attributes.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
        }
        const recindex = attributes.get('recindex') ?? '';
        const source = attributes.get('src') ?? attributes.get('xlink:href') ?? attributes.get('href') ?? '';
        const embed = /^kindle:embed:([0-9a-v]{1,8})(?:\?mime=image\/[\w.+-]+)?$/i.exec(source);
        const flow = /^kindle:flow:([0-9a-v]{1,8})\?mime=image\/svg\+xml$/i.exec(source);
        const hasRecord = /^\d{1,8}$/.test(recindex), isFlow = !hasRecord && !embed && !!flow;
        const index = hasRecord ? Number(recindex) - 1 : embed ? parseInt(embed[1], 32) - 1 : flow ? parseInt(flow[1], 32) : -1;
        if (!Number.isSafeInteger(index) || index < 0) return '';
        const alt = (attributes.get('alt') ?? '').slice(0, 1000).replace(/[<>"']/g, character => `&#${character.charCodeAt(0)};`);
        return `<img ${isFlow ? 'data-kindle-flow' : 'data-kindle-image'}="${index}" alt="${alt}"/>`;
      };
      text = text.replace(/<\s*img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, localImage)
        .replace(/<\s*svg\b[^>]*>[\s\S]*?<\s*\/\s*svg\s*>/gi, svg => Array.from(svg.matchAll(/<\s*image\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi), match => localImage(match[0])).join(''));
      // Strip other resource tags and URL/event/style attributes before even
      // constructing the detached DOM; book markup is never rendered directly.
      text = text.replace(/<\s*(script|style|iframe|object|embed|template|svg|math|video|audio)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
        .replace(/<\s*\/?(?:script|style|iframe|object|embed|picture|source|track|link|base|meta|video|audio)\b[^>]*>/gi, '')
        .replace(/<[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi, tag => tag.replace(/\s(?:src|srcset|href|data|poster|action|formaction|background|style|xlink:href|on[a-z]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ''));
      let doc = parser.parseFromString(text, mime);
      if (mime !== 'text/html' && (doc.querySelector('parsererror') || !doc.documentElement?.namespaceURI)) {
        doc = parser.parseFromString(text, 'text/html');
      }
      return doc;
    },
  };
}

function extractBlocks(doc: Document): {heading: string; blocks: string[]; information: boolean; images: ExtractedImage[]} {
  doc.querySelectorAll('script,style,noscript,iframe,object,embed,template,head,svg,math').forEach(element => element.remove());
  const body = doc.querySelector('body') ?? doc.documentElement;
  if (!body) return {heading: '', blocks: [], information: false, images: []};
  const heading = boundedText(body.querySelector('h1,h2,h3')?.textContent, 2000);
  const blocks: string[] = [];
  const images: ExtractedImage[] = [];
  let pending = '';
  const flush = () => {const text = cleanText(pending); if (text) blocks.push(text); pending = '';};
  const blockTags = /^(?:h[1-6]|p|li|blockquote|pre|div|section|article|main|header|footer|ul|ol|dl|dt|dd|hr)$/;
  const visit = (node: Node) => {
    if (node.nodeType === 3) {pending += node.nodeValue ?? ''; return;}
    if (node.nodeType !== 1) return;
    const element = node as HTMLElement;
    const tag = element.localName.toLowerCase();
    if (tag === 'img') {
      const flow = element.hasAttribute('data-kindle-flow'), value = element.getAttribute(flow ? 'data-kindle-flow' : 'data-kindle-image');
      if (value != null && /^\d+$/.test(value)) images.push({resourceIndex: Number(value), ...(flow ? {flow} : {}), beforeBlock: blocks.length + (cleanText(pending) ? 1 : 0), alt: boundedText(element.getAttribute('alt'), 1000) || undefined});
      return;
    }
    if (tag === 'table') {
      flush();
      for (const row of Array.from(element.querySelectorAll('tr'))) {
        const text = Array.from(row.children).filter(cell => ['td', 'th'].includes(cell.localName.toLowerCase()))
          .map(cell => cleanText(cell.textContent ?? '')).join(' | ');
        if (text) blocks.push(text);
        // A table stays one text row per paragraph; its image anchors follow
        // their row without splitting or renumbering any existing text.
        for (const image of Array.from(row.querySelectorAll('img[data-kindle-image],img[data-kindle-flow]'))) {
          const flow = image.hasAttribute('data-kindle-flow');
          images.push({resourceIndex: Number(image.getAttribute(flow ? 'data-kindle-flow' : 'data-kindle-image')), ...(flow ? {flow} : {}), beforeBlock: blocks.length, alt: boundedText(image.getAttribute('alt'), 1000) || undefined});
        }
      }
      return;
    }
    if (tag === 'br') {flush(); return;}
    const boundary = blockTags.test(tag);
    if (boundary) flush();
    for (const child of Array.from(element.childNodes)) visit(child);
    if (boundary) flush();
  };
  for (const node of Array.from(body.childNodes)) visit(node);
  flush();
  const semantic = [body, ...Array.from(body.querySelectorAll('[epub\\:type],[role]'))]
    .map(element => `${element.getAttribute('epub:type') ?? ''} ${element.getAttribute('role') ?? ''}`).join(' ');
  const information = /\b(?:copyright-page|titlepage|halftitlepage|dedication|toc|colophon|imprint|cover|doc-copyright|doc-dedication|doc-toc)\b/i.test(semantic)
    && !/(?:^|\s)(?:chapter|bodymatter)(?:\s|$)/i.test(semantic);
  return {heading, blocks, information, images};
}

export async function loadKindleDocument(file: File, onProgress?: ParseProgress): Promise<ReaderBook> {
  const started = Date.now();
  let cancelled = false;
  let book: KindleBook | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const checkTime = () => {
    if (cancelled || Date.now() - started > TIMEOUT) throw new Error('书籍解析超时，请使用较小或重新导出的未加密文件。');
  };
  const task = async (): Promise<ReaderBook> => {
    await validateContainer(file);
    checkTime();
    // Only explicitly referenced local image records are loaded below. Fonts,
    // stylesheets and original HTML never reach the live browser document.
    const parser = new MOBI({unzlib: async () => {throw new Error('文字导入不加载字体资源。');}, createParser: createTextParser});
    const originalLoadText = parser.loadText.bind(parser);
    let expanded = 0;
    const loaded = new Set<number>();
    parser.loadText = async (index: number) => {
      checkTime();
      if (parser.headers.palmdoc.encryption !== 0) throw new Error(DRM);
      if (!Number.isInteger(index) || index < 0 || index >= parser.headers.palmdoc.numTextRecords) throw new Error(CORRUPT);
      const bytes = await originalLoadText(index);
      if (!loaded.has(index)) {
        loaded.add(index);
        expanded += bytes.byteLength;
      }
      if (bytes.byteLength > 1024 * 1024 || expanded > MAX_EXPANDED) throw new Error('书籍解压后过大，最多支持 120 MB 的内容。');
      checkTime();
      return bytes;
    };
    try {
      book = await parser.open(file) as KindleBook;
      checkTime();
      if (parser.headers.palmdoc.encryption !== 0) throw new Error(DRM);
      const sections = book.sections.map((section, index) => ({section, index}))
        .filter(({section}) => section.linear !== 'no' && section.linear !== false && typeof section.createDocument === 'function');
      if (sections.length > MAX_CHAPTERS) throw new Error('章节数量过多，最多支持 1500 个章节。');
      onProgress?.(0, sections.length);
      const names = new Map<number, string>();
      const pending = [...(book.toc ?? [])];
      let navigationCount = 0;
      while (pending.length && navigationCount++ < 12_000) {
        checkTime();
        const item = pending.shift()!;
        if (item.subitems) pending.unshift(...item.subitems);
        if (!item.href || !item.label) continue;
        try {
          const resolved = await book.resolveHref(item.href);
          if (resolved && !names.has(resolved.index)) names.set(resolved.index, boundedText(item.label, 2000));
        } catch {checkTime(); /* A broken optional TOC entry must not discard the body. */}
      }
      const chapters: Chapter[] = [];
      const imageCollector = createBookImageCollector();
      const resources = new Map<string, Promise<BookImageAsset[]>>();
      const imageFor = (index: number, flow = false, ancestors: string[] = []): Promise<BookImageAsset[]> => {
        const key = `${flow ? 'flow' : 'embed'}-${index}`;
        if (ancestors.includes(key) || ancestors.length > 3) return Promise.resolve([]);
        if (!resources.has(key)) resources.set(key, (async () => {
          checkTime();
          if (!Number.isInteger(index) || index < 0 || index >= parser.pdb.numRecords) return [];
          let data: Uint8Array;
          try {data = new Uint8Array(flow ? await book!.loadFlow!(index) : await parser.loadResource(index));}
          catch {checkTime(); return []; /* Missing optional illustrations do not discard readable text. */}
          checkTime();
          if (flow) {
            if (data.byteLength > 1_000_000) return [];
            const wrapper = book!.parser.parseFromString(parser.decode(data), 'text/html');
            const references = extractBlocks(wrapper).images, embedded: BookImageAsset[] = [];
            if (references.length > 1000) throw new Error('插图位置过多，单个章节最多支持 1000 处插图。');
            for (const reference of references) {
              embedded.push(...await imageFor(reference.resourceIndex, reference.flow, [...ancestors, key]));
              if (embedded.length > 1000) throw new Error('插图位置过多，单个章节最多支持 1000 处插图。');
            }
            if (embedded.length) return embedded;
          }
          const asset = await imageCollector.add(data, flow ? 'image/svg+xml' : undefined, `kindle-${key}`);
          return asset ? [asset] : [];
        })());
        return resources.get(key)!;
      };
      let characters = 0, illustrationCount = 0;
      for (const [position, {section, index}] of sections.entries()) {
        checkTime();
        const doc = await section.createDocument!();
        const {heading, blocks, information, images} = extractBlocks(doc);
        const splitBlocks = blocks.map(splitParagraph);
        const offsets = [0];
        for (const block of splitBlocks) offsets.push(offsets[offsets.length - 1] + block.length);
        const paragraphs = splitBlocks.flat();
        const illustrations: NonNullable<Chapter['illustrations']> = [];
        if (images.length > 1000) throw new Error('插图位置过多，单个章节最多支持 1000 处插图。');
        for (const image of images) {
          for (const asset of await imageFor(image.resourceIndex, image.flow)) {
            if (illustrations.length >= 1000 || ++illustrationCount > 3000) throw new Error('插图位置过多，请使用插图较少的书籍。');
            illustrations.push({imageId: asset.id, beforeParagraph: offsets[Math.min(image.beforeBlock, blocks.length)], ...(image.alt ? {alt: image.alt} : {})});
          }
        }
        characters += paragraphs.reduce((count, paragraph) => count + paragraph.length, 0);
        if (characters > MAX_TEXT) throw new Error('书籍文字过多，请使用 800 万字以内的文件。');
        if (paragraphs.length || illustrations.length) chapters.push({
          id: `kindle-chapter-${index + 1}`,
          title: names.get(index) || heading || `第 ${chapters.length + 1} 节`,
          paragraphs,
          ...(illustrations.length ? {illustrations} : {}),
          ...(information ? {kind: 'information' as const} : {}),
        });
        onProgress?.(position + 1, sections.length);
      }
      if (!chapters.length) throw new Error('没有可阅读的文字或图片，请检查文件是否已损坏或加密。');
      let cover: Blob | undefined;
      try {cover = await parser.getCover();} catch {checkTime(); /* Cover metadata is optional. */}
      if (cover) {
        const asset = await imageCollector.add(new Uint8Array(await cover.arrayBuffer()), cover.type, 'kindle-cover');
        if (asset && !chapters.some(chapter => chapter.illustrations?.some(image => image.imageId === asset.id))) {
          if ((chapters[0].illustrations?.length ?? 0) >= 1000 || illustrationCount >= 3000) throw new Error('插图位置过多，请使用插图较少的书籍。');
          chapters[0].illustrations = [{imageId: asset.id, beforeParagraph: 0, alt: '书籍封面'}, ...(chapters[0].illustrations ?? [])];
        }
      }
      const metadata = book.metadata ?? {};
      const author = boundedText(Array.isArray(metadata.author) ? metadata.author.filter(Boolean).join('、') : metadata.author);
      const language = boundedText(Array.isArray(metadata.language) ? metadata.language.filter(Boolean).join(', ') : metadata.language, 80);
      const identifier = boundedText(metadata.identifier, 500), publisher = boundedText(metadata.publisher, 500);
      return {
        id: `kindle-${file.name}-${file.lastModified}`,
        title: boundedText(metadata.title) || boundedText(file.name.replace(/\.(?:mobi|azw3)$/i, '')) || '未命名书籍',
        author: author || '导入书籍',
        format: `${/\.azw3$/i.test(file.name) ? 'AZW3' : 'MOBI'} · 文字重排`,
        metadata: {...(identifier ? {identifier} : {}), ...(publisher ? {publisher} : {}), ...(language ? {language} : {})},
        chapters,
        ...(imageCollector.assets.length ? {assets: imageCollector.assets} : {}),
      };
    } finally {
      book?.destroy();
    }
  };
  try {
    return await Promise.race([task(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => {cancelled = true; reject(new Error('书籍解析超时，请使用较小或重新导出的未加密文件。'));}, TIMEOUT);
    })]);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/1500 chapter/.test(message)) throw new Error('章节数量过多，最多支持 1500 个章节。');
    if (/exceeds size limit/.test(message)) throw new Error('书籍解压后过大，最多支持 120 MB 的内容。');
    if (/DRM|密码保护|已加密|没有可阅读|过多|过大|超时|40 MB|文件为空|不是有效|图片|插图/.test(message)) throw error;
    throw new Error(CORRUPT, {cause: error});
  } finally {
    if (timer) clearTimeout(timer);
    cancelled = true;
  }
}
