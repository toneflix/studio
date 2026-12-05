/** An element read from XML: its name, attributes, child elements and text. */
export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

/** An element to write: attributes left `undefined` are skipped, numbers are written short. */
export interface XmlNode {
  name: string;
  attrs?: Record<string, string | number | boolean | undefined>;
  children?: (XmlNode | false | null | undefined)[];
  text?: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decode = (text: string) =>
  text.includes('&')
    ? text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
        if (code[0] !== '#') return ENTITIES[code] ?? whole;

        return String.fromCodePoint(code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
      })
    : text;

const encode = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const value = (input: string | number | boolean) => {
  if (typeof input === 'number') return String(Math.round(input * 1e12) / 1e12);

  return String(input);
};

/** Read an XML document into its root element. */
export const parseXml = (source: string): XmlElement => {
  const root: XmlElement = { name: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  const tag = /<(\/?)([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
  const attr = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let at = 0;

  while (at < source.length) {
    const open = source.indexOf('<', at);
    const parent = stack[stack.length - 1]!;

    if (open < 0) break;
    if (open > at) parent.text += decode(source.slice(at, open));

    if (source.startsWith('<!--', open)) {
      at = source.indexOf('-->', open) + 3;
      if (at < 3) break;
      continue;
    }

    if (source.startsWith('<![CDATA[', open)) {
      const end = source.indexOf(']]>', open);

      parent.text += source.slice(open + 9, end < 0 ? undefined : end);
      at = end < 0 ? source.length : end + 3;
      continue;
    }

    if (source[open + 1] === '?' || source[open + 1] === '!') {
      at = source.indexOf('>', open) + 1;
      if (at < 1) break;
      continue;
    }

    tag.lastIndex = open;
    const match = tag.exec(source);

    if (!match) throw new Error(`Malformed XML near character ${open}`);

    at = tag.lastIndex;

    const [, closing, name, rawAttrs = '', selfClosing] = match;

    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const element: XmlElement = { name: name!, attrs: {}, children: [], text: '' };

    for (const pair of rawAttrs.matchAll(attr)) element.attrs[pair[1]!] = decode(pair[2] ?? pair[3] ?? '');
    parent.children.push(element);
    if (!selfClosing) stack.push(element);
  }

  const top = root.children[0];
  if (!top) throw new Error('The XML has no root element');

  return top;
};

/** The first child with this name. */
export const child = (element: XmlElement | undefined, name: string) => element?.children.find((c) => c.name === name);

/** Every child with this name. */
export const children = (element: XmlElement | undefined, name: string) => element?.children.filter((c) => c.name === name) ?? [];

/** Follow a path of child names, like `child(child(el, 'a'), 'b')`. */
export const path = (element: XmlElement | undefined, ...names: string[]) => names.reduce<XmlElement | undefined>((at, name) => child(at, name), element);

/** Every element below this one, in document order. */
export const descendants = function* (element: XmlElement): Generator<XmlElement> {
  for (const c of element.children) {
    yield c;
    yield* descendants(c);
  }
};

/** An attribute as a number, or the fallback when it is missing or not a number. */
export const numberAttr = (element: XmlElement | undefined, name: string, fallback = 0) => {
  const raw = element?.attrs[name];
  const parsed = raw === undefined ? NaN : Number(raw);

  return Number.isFinite(parsed) ? parsed : fallback;
};

/** Write elements as indented XML with a declaration. */
export const writeXml = (node: XmlNode) => {
  const lines = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'];

  const write = (current: XmlNode, depth: number) => {
    const pad = '  '.repeat(depth);
    const attrs = Object.entries(current.attrs ?? {})
      .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined)
      .map(([key, raw]) => ` ${key}="${encode(value(raw))}"`)
      .join('');
    const kids = (current.children ?? []).filter((c): c is XmlNode => !!c);

    if (current.text !== undefined) return void lines.push(`${pad}<${current.name}${attrs}>${encode(current.text)}</${current.name}>`);
    if (!kids.length) return void lines.push(`${pad}<${current.name}${attrs}/>`);

    lines.push(`${pad}<${current.name}${attrs}>`);
    for (const kid of kids) write(kid, depth + 1);
    lines.push(`${pad}</${current.name}>`);
  };

  write(node, 0);

  return `${lines.join('\n')}\n`;
};
