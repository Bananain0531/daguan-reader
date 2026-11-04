import type {TextAnchor} from './analysis-types';
export function readingTokens(paragraph: string) {
  let offset = 0;
  return paragraph.split(/([A-Za-z]+(?:['’\-][A-Za-z]+)*)/g).map(text => {
    const token = {text, offset}; offset += text.length; return token;
  });
}
export function captureTextAnchor(root: HTMLElement): TextAnchor | null {
  const selection = window.getSelection(); if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  function point(node: Node, offset: number) {
    const element = (node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement)?.closest<HTMLElement>('p[data-paragraph]');
    if (!element || !root.contains(element)) return null;
    const before = document.createRange(); before.selectNodeContents(element); before.setEnd(node, offset);
    return {chapter: Number(element.dataset.chapter), paragraph: Number(element.dataset.paragraph), offset: before.toString().length};
  }
  const start = point(range.startContainer, range.startOffset), end = point(range.endContainer, range.endOffset);
  return start && end ? {start, end} : null;
}
