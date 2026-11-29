import {DOMParser, parseHTML} from 'linkedom';

export function installKindleDOM() {
  const {document} = parseHTML('<!doctype html><html><body></body></html>');
  const createElement = document.createElement.bind(document);
  document.createElement = (tag, options) => {
    const element = createElement(tag, options);
    // Foliate uses the standard textarea trick to decode bibliographic entities.
    // linkedom does not implement textarea.innerHTML's browser entity handling.
    if (String(tag).toLowerCase() === 'textarea') Object.defineProperty(element, 'value', {
      get() {return new DOMParser().parseFromString(`<div>${this.innerHTML}</div>`, 'text/html').documentElement.textContent;},
    });
    return element;
  };
  globalThis.DOMParser = class extends DOMParser {
    parseFromString(text, mime) {
      if (mime === 'text/html' && !/<html(?:\s|>)/i.test(text)) {
        const doc = super.parseFromString('<html><head></head><body></body></html>', mime);
        doc.body.innerHTML = text;
        return doc;
      }
      return super.parseFromString(text, mime);
    }
  };
  globalThis.document = document;
  globalThis.CSS = {escape: value => String(value).replace(/[^a-zA-Z0-9_-]/g, character => `\\${character.codePointAt(0).toString(16)} `)};
  globalThis.XMLSerializer = class {serializeToString(node) {return node.toString();}};
}
