import { inflateSync } from "node:zlib";
import { DOMParser } from "@hyperframes/parsers/linkedom";
import { sanitizeSvg } from "@hyperframes/core/figma";

export const MAX_GLOBAL_ASSET_BYTES = 32 * 1024 * 1024;
const MAX_DECODED_PNG = 128 * 1024 * 1024;
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});

function crc32(data: Buffer): number {
  let n = 0xffffffff;
  for (const b of data) n = (n >>> 8) ^ CRC_TABLE[(n ^ b) & 255]!;
  return (n ^ 0xffffffff) >>> 0;
}

function rowBytes(width: number, height: number, bits: number, interlace: number): number[] {
  const passes: Array<[number, number, number, number]> = interlace
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]];
  const rows: number[] = [];
  for (const [x, y, dx, dy] of passes) {
    const w = Math.max(0, Math.ceil((width - x) / dx));
    const h = Math.max(0, Math.ceil((height - y) / dy));
    if (w && h) for (let i = 0; i < h; i++) rows.push(1 + Math.ceil((w * bits) / 8));
  }
  return rows;
}

/** Check chunks, CRCs, IHDR, and bounded decompressed scanlines. No optional native codec needed. */
function validPng(bytes: Buffer): boolean {
  if (!bytes.subarray(0, 8).equals(SIGNATURE)) return false;
  const parts: Buffer[] = [];
  let offset = 8,
    width = 0,
    height = 0,
    bits = 0,
    color = -1,
    interlace = 0;
  let palette = false,
    idatEnded = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const next = offset + length + 12;
    if (next > bytes.length) return false;
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    if (
      !/^[A-Za-z]{4}$/.test(type) ||
      crc32(bytes.subarray(offset + 4, next - 4)) !== bytes.readUInt32BE(next - 4)
    )
      return false;
    const data = bytes.subarray(offset + 8, next - 4);
    if (offset === 8 && type !== "IHDR") return false;
    if (type === "IHDR") {
      if (offset !== 8 || length !== 13) return false;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data.readUInt8(8);
      color = data.readUInt8(9);
      interlace = data.readUInt8(12);
      const depths: Record<number, number[]> = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      };
      const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
      if (
        !width ||
        !height ||
        width > 16384 ||
        height > 16384 ||
        !depths[color]?.includes(depth) ||
        data[10] !== 0 ||
        data[11] !== 0 ||
        interlace > 1
      )
        return false;
      bits = depth * channels[color]!;
    } else if (type === "PLTE") {
      if (
        palette ||
        parts.length ||
        !length ||
        length % 3 ||
        length > 768 ||
        color === 0 ||
        color === 4
      )
        return false;
      palette = true;
    } else if (type === "IDAT") {
      if (idatEnded || (color === 3 && !palette)) return false;
      parts.push(data);
    } else if (type === "IEND") {
      if (length || !parts.length || next !== bytes.length) return false;
      const rows = rowBytes(width, height, bits, interlace);
      const size = rows.reduce((n, row) => n + row, 0);
      if (size > MAX_DECODED_PNG) return false;
      try {
        const decoded = inflateSync(Buffer.concat(parts), { maxOutputLength: size });
        if (decoded.length !== size) return false;
        let at = 0;
        for (const row of rows) {
          if (decoded.readUInt8(at) > 4) return false;
          at += row;
        }
        return true;
      } catch {
        return false;
      }
    } else {
      // PNG's critical chunk types are uppercase. Unknown critical chunks are
      // not supported by a conforming reader and must not be promoted.
      if (/^[A-Z]/.test(type)) return false;
      if (parts.length) idatEnded = true;
    }
    offset = next;
  }
  return false;
}

// Linkedom's XML reader intentionally recovers from incomplete tags. Before
// using the native SVG allowlist, require one balanced XML root and quoted
// attributes (no DTD, external entities or processing instructions).
function balancedXml(xml: string): boolean {
  const stack: string[] = [];
  let roots = 0,
    at = 0;
  const entitySafe = (text: string) => {
    if (/&(?!(?:amp|lt|gt|apos|quot|#[0-9]+|#x[0-9a-fA-F]+);)/.test(text)) return false;
    for (const match of text.matchAll(/&#(x[0-9a-fA-F]+|[0-9]+);/g)) {
      const raw = match[1]!;
      const code = raw.startsWith("x") ? Number.parseInt(raw.slice(1), 16) : Number(raw);
      if (!validXmlCodePoint(code)) return false;
    }
    return true;
  };
  while (at < xml.length) {
    if (xml[at] !== "<") {
      const next = xml.indexOf("<", at);
      const text = xml.slice(at, next < 0 ? xml.length : next);
      if ((!stack.length && text.trim()) || !entitySafe(text)) return false;
      at = next < 0 ? xml.length : next;
      continue;
    }
    if (xml.startsWith("<!--", at)) {
      const end = xml.indexOf("-->", at + 4);
      if (end < 0 || xml.slice(at + 4, end).includes("--")) return false;
      at = end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", at)) {
      const end = xml.indexOf("]]>", at + 9);
      if (end < 0 || !stack.length) return false;
      at = end + 3;
      continue;
    }
    if (xml.startsWith("<?xml ", at) && !roots && !stack.length && !xml.slice(0, at).trim()) {
      const end = xml.indexOf("?>", at + 6);
      if (end < 0) return false;
      const declaration = xml.slice(at, end + 2);
      if (
        !/^<\?xml\s+version\s*=\s*(?:"1\.0"|'1\.0')(?:\s+encoding\s*=\s*(?:"utf-8"|'utf-8'))?(?:\s+standalone\s*=\s*(?:"(?:yes|no)"|'(?:yes|no)'))?\s*\?>$/i.test(
          declaration,
        )
      )
        return false;
      at = end + 2;
      continue;
    }
    const close = xml.startsWith("</", at);
    const head = /^([A-Za-z_][\w.:-]*)/.exec(xml.slice(at + (close ? 2 : 1)));
    if (!head) return false;
    const name = head[1]!;
    let pos = at + (close ? 2 : 1) + name.length;
    if (close) {
      while (/\s/.test(xml[pos] ?? "")) pos++;
      if (xml[pos] !== ">" || stack.pop() !== name) return false;
      at = pos + 1;
      continue;
    }
    const attributes = new Set<string>();
    while (pos < xml.length) {
      const start = pos;
      while (/\s/.test(xml[pos] ?? "")) pos++;
      if (xml[pos] === ">" || xml.startsWith("/>", pos)) break;
      if (pos === start) return false;
      const attr = /^([A-Za-z_][\w.:-]*)\s*=\s*(["'])/.exec(xml.slice(pos));
      if (!attr || attributes.has(attr[1]!)) return false;
      attributes.add(attr[1]!);
      pos += attr[0].length;
      const end = xml.indexOf(attr[2]!, pos);
      if (end < 0 || xml.slice(pos, end).includes("<") || !entitySafe(xml.slice(pos, end)))
        return false;
      pos = end + 1;
    }
    if (pos >= xml.length) return false;
    if (!stack.length && ++roots !== 1) return false;
    if (xml.startsWith("/>", pos)) at = pos + 2;
    else {
      stack.push(name);
      if (stack.length > 256) return false;
      at = pos + 1;
    }
  }
  return roots === 1 && stack.length === 0;
}

function validXmlCodePoint(code: number): boolean {
  return (
    Number.isFinite(code) &&
    (code === 9 ||
      code === 10 ||
      code === 13 ||
      (code >= 32 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      (code >= 0x10000 && code <= 0x10ffff))
  );
}

function validSvg(bytes: Buffer): boolean {
  // SVG previews are always served sandboxed. Adopted files also need to be
  // independently safe when later loaded by the normal project preview.
  if (bytes.length > 4 * 1024 * 1024) return false;
  try {
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    for (const char of xml) if (!validXmlCodePoint(char.codePointAt(0)!)) return false;
    if (!balancedXml(xml)) return false;
    const root = new DOMParser().parseFromString(xml, "image/svg+xml").documentElement;
    if (
      !root ||
      root.tagName !== "svg" ||
      root.getAttribute("xmlns") !== "http://www.w3.org/2000/svg"
    )
      return false;
    // Pixel-art SVGs (including the tracked V10 character) use shape-rendering,
    // a presentation-only enum not covered by the Figma allowlist. Exempt only
    // this exact unprefixed attribute and its inert values from the comparison;
    // validate the whole original document through the native sanitizer. Any
    // other removed element/attribute still means rejection. This DOM is just
    // the comparison witness: the original bytes remain untouched.
    const shapeRendering = new Set(["auto", "optimizeSpeed", "crispEdges", "geometricPrecision"]);
    for (const element of [root, ...root.querySelectorAll("*")]) {
      const attr = [...element.attributes].find(
        (attribute) => attribute.name === "shape-rendering",
      );
      if (!attr) continue;
      if (!shapeRendering.has(attr.value)) return false;
      element.removeAttribute(attr.name);
    }
    return sanitizeSvg(xml) === root.outerHTML;
  } catch {
    return false;
  }
}

export function validGlobalAsset(name: string, bytes: Buffer): boolean {
  if (bytes.length === 0 || bytes.length > MAX_GLOBAL_ASSET_BYTES) return false;
  return /\.png$/i.test(name) ? validPng(bytes) : /\.svg$/i.test(name) ? validSvg(bytes) : false;
}
