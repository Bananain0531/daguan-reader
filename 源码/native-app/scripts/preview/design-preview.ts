import {readerSkins, defaultReaderSkinState} from '../../../lib/reader-skins';

import {shelfPrintCount, shelfPrintUrl} from '../../../lib/shelf-cover';

type Layout = 'desktop' | 'phone';
type LiveView = Layout | 'both';
type View = LiveView | 'compare' | 'skins' | 'jackets';
const primary = document.querySelector<HTMLIFrameElement>('.live-pane iframe')!;
const phoneShell = document.querySelector<HTMLElement>('.phone-companion .frame-shell')!;
const companion = document.createElement('iframe');
companion.title = '手机端阅读器';
const skin = document.querySelector<HTMLSelectElement>('#skin')!;
const theme = document.querySelector<HTMLSelectElement>('#theme')!;
const scene = document.querySelector<HTMLSelectElement>('#scene')!;
const standalone = document.querySelector<HTMLAnchorElement>('#standalone')!;
const gallery = document.querySelector<HTMLElement>('.skin-gallery')!;
const params = new URLSearchParams(location.search);
let layout: LiveView = 'desktop';
let companionTimer: number | undefined;

function fitFrame(frame: HTMLIFrameElement, device: Layout) {
  const pane = frame.closest<HTMLElement>('.live-pane')!;
  if (!pane.clientWidth) return;
  const width = device === 'phone' ? 390 : 1440;
  const height = device === 'phone' ? 844 : 960;
  const scale = Math.min(1, (pane.clientWidth - 2) / width);
  frame.style.width = width + 'px';
  frame.style.height = height + 'px';
  frame.style.transform = 'scale(' + scale + ')';
  const shell = frame.parentElement!;
  shell.style.width = width * scale + 2 + 'px';
  shell.style.height = height * scale + 2 + 'px';
}

function fit() {
  fitFrame(primary, layout === 'phone' ? 'phone' : 'desktop');
  if (layout === 'both') fitFrame(companion, 'phone');
}

function previewUrl(device: Layout) {
  const query = new URLSearchParams({layout:device, design:'4', skin:skin.value, theme:theme.value});
  if (scene.value === 'research') {
    query.set('reader', 'research');
    query.set('sample', 'figures');
  }
  if (params.has('readingPaper')) query.set('readingPaper', params.get('readingPaper')!);
  return '/?' + query;
}

function select(view: View) {
  window.clearInterval(companionTimer);
  document.body.classList.toggle('mode-both', view === 'both');
  document.body.classList.toggle('mode-compare', view === 'compare');
  document.body.classList.toggle('mode-jackets', view === 'jackets');
  document.body.classList.toggle('mode-skins', view === 'skins');
  for (const tab of document.querySelectorAll<HTMLButtonElement>('nav button')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.mode === view));
  }
  companion.remove();
  if (view !== 'phone' && view !== 'desktop' && view !== 'both') return;
  layout = view;
  primary.title = view === 'phone' ? '手机端阅读器' : '桌面端阅读器';
  primary.src = previewUrl(view === 'phone' ? 'phone' : 'desktop');
  standalone.href = primary.src;
  if (view === 'both') {
    // Both frames use the demo library. Finish its first import before opening the second reader.
    companion.removeAttribute('src');
    phoneShell.append(companion);
    let loaded = false;
    primary.addEventListener('load', () => {loaded = true;}, {once:true});
    companionTimer = window.setInterval(() => {
      const doc = primary.contentDocument;
      if (!loaded || !doc || (!doc.querySelector('[data-reader-view]') && !doc.body.textContent?.includes('预览准备失败'))) return;
      window.clearInterval(companionTimer);
      companion.src = previewUrl('phone');
    }, 100);
  }
  fit();
}

for (const item of readerSkins) {
  skin.add(new Option(item.name, item.id));
  const choice = document.createElement('button');
  choice.type = 'button';
  const img = document.createElement('img');
  img.src = item.image ?? '/transight-icon.png';
  img.alt = '';
  if (!item.image) img.className = 'plain-skin';
  choice.append(img, item.name);
  choice.addEventListener('click', () => {
    skin.value = item.id;
    scene.value = 'shelf';
    select(layout);
  });
  gallery.append(choice);

  const collection = document.createElement('section');
  const heading = document.createElement('h2');
  const link = document.createElement('a');
  link.textContent = item.name;
  link.href = '/?layout=desktop&design=4&skin=' + item.id;
  heading.append(link);
  const plates = document.createElement('ol');
  for (let print = 1; print <= shelfPrintCount; print++) {
    const plate = document.createElement('li');
    const artwork = document.createElement('img');
    artwork.loading = 'lazy';
    artwork.src = shelfPrintUrl(item.id, print);
    artwork.alt = item.name + '书皮 ' + print;
    plate.append(artwork);
    plates.append(plate);
  }
  collection.append(heading, plates);
  document.querySelector('.jacket-gallery')!.append(collection);
}

skin.value = defaultReaderSkinState.skin;
for (const control of [skin, theme, scene]) {
  const value = params.get(control.id);
  if (value && Array.from(control.options).some(option => option.value === value)) control.value = value;
  control.addEventListener('change', () => select(layout));
}
for (const tab of document.querySelectorAll<HTMLButtonElement>('nav button')) {
  tab.addEventListener('click', () => select(tab.dataset.mode as View));
}
window.addEventListener('resize', fit);
const initial = params.get('view');
select(initial === 'both' || initial === 'jackets' || initial === 'skins' || initial === 'compare' || initial === 'desktop' ? initial : 'phone');
