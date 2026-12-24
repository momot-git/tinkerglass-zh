import { looksLikeHumanText, normalizeText } from "./common.mjs";

/** A stable key for a string found in a source file. Reordering lines keeps the key; editing the
 *  English text makes a new key, so stale translations show up as unused instead of being reused. */
export function stringKey(source, kind, en, hash) {
  return `${source}#${kind}#${hash(en).slice(0, 12)}`;
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function unescape(raw) {
  return raw
    .replace(/\\(["'`\\])/g, "$1")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\r/g, "");
}

function placeholderName(expr) {
  const e = expr.trim();
  if (/\.message$/.test(e)) return "error";
  if (/\.reason$/.test(e)) return "reason";
  if (e === "codec") return "codec";
  if (e === "where") return "where";
  if (e === "why") return "why";
  if (e === "info.fps") return "fps";
  if (e === "reader.skipped") return "count";
  if (/keyEvery/.test(e)) return "count";
  if (/(SILENT_MS|FIRST_FRAME_MS|INFO_MS|NV12_INFO_MS|FIRST_CLIENT_S)/.test(e) && /\//.test(e)) return "seconds";
  if (/toFixed/.test(e) && /(since|lastShown|STALL_MS)/.test(e)) return "seconds";
  if (/(^|\.)skipped$/.test(e)) return "count";
  if (/(^|\.)dropped$/.test(e)) return "count";
  const m = e.match(/([A-Za-z_$][\w$]*)(?:\s*\)?)*$/);
  return m ? m[1] : "value";
}

/** Replace JS template-literal expressions with {name} placeholders and decode escapes. */
export function normalizeTemplate(raw) {
  let out = "";
  for (let i = 0; i < raw.length; ) {
    const c = raw[i];
    if (c === "\\") {
      out += raw.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "$" && raw[i + 1] === "{") {
      let depth = 1;
      let j = i + 2;
      let quote = null;
      while (j < raw.length && depth > 0) {
        const ch = raw[j];
        if (quote) {
          if (ch === "\\") j += 2;
          else {
            if (ch === quote) quote = null;
            j++;
          }
        } else if (ch === "`" || ch === '"' || ch === "'") {
          quote = ch;
          j++;
        } else if (ch === "{") {
          depth++;
          j++;
        } else if (ch === "}") {
          depth--;
          j++;
        } else j++;
      }
      const expr = raw.slice(i + 2, j - 1);
      out += `{${placeholderName(expr)}}`;
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return normalizeText(decodeEntities(unescape(out)));
}

/** Extract JS string and template literals, skipping comments. */
export function scanJsStrings(code) {
  const out = [];
  let i = 0;
  while (i < code.length) {
    const c = code[i];
    if (c === "/" && code[i + 1] === "/") {
      const n = code.indexOf("\n", i + 2);
      i = n < 0 ? code.length : n + 1;
      continue;
    }
    if (c === "/" && code[i + 1] === "*") {
      const n = code.indexOf("*/", i + 2);
      i = n < 0 ? code.length : n + 2;
      continue;
    }
    if (c !== '"' && c !== "'" && c !== "`") {
      i++;
      continue;
    }
    const quote = c;
    let j = i + 1;
    let raw = "";
    while (j < code.length) {
      const ch = code[j];
      if (ch === "\\") {
        raw += ch + (code[j + 1] ?? "");
        j += 2;
        continue;
      }
      if (ch === quote) break;
      raw += ch;
      j++;
    }
    out.push({ raw, quote, index: i });
    i = j + 1;
  }
  return out;
}

function readBalancedBraces(code, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === "\\") {
        i++;
      } else if (c === quote) {
        quote = null;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return code.length - 1;
}

function isTemplateText(en, allowSingle) {
  const rest = en.replace(/\{[A-Za-z0-9_]+\}/g, "").trim();
  if (!rest || !/[\p{L}]/u.test(rest)) return false;
  if (/\{\(|=>|\bconst\b|\bfunction\b/.test(rest)) return false;
  return looksLikeHumanText(rest) || /[\p{L}]{2,}/u.test(rest) || allowSingle.includes(en);
}

/** Extract user-visible strings from Svelte markup, Svelte <script> blocks and plain JS/TS. */
export function extractSourceStrings({ source, text, allowSingle = [], includeJs = true, includeMarkup = true, isSvelte = false }) {
  const found = [];
  const add = (en) => {
    if (!en || !en.trim()) return;
    if (!isTemplateText(en, allowSingle) && !(isSvelte && /\s/.test(en) && !/\{\(|=>/.test(en))) return;
    found.push(en);
  };

  if (isSvelte) {
    const scripts = [];
    const withoutBlocks = text
      .replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi, (_, body) => {
        if (includeJs) scripts.push(body);
        return "\n";
      })
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "\n");

    if (includeJs) {
      for (const body of scripts) {
        for (const s of scanJsStrings(body)) {
          const en = normalizeTemplate(s.raw);
          if (looksLikeHumanText(en) || allowSingle.includes(en)) add(en);
        }
      }
    }

    if (includeMarkup) {
      let buf = "";
      const flush = () => {
        if (!buf) return;
        const en = normalizeText(decodeEntities(buf));
        buf = "";
        if (isTemplateText(en, allowSingle)) found.push(en);
      };
      const markup = withoutBlocks;
      for (let i = 0; i < markup.length; ) {
        const c = markup[i];
        if (c === "<") {
          flush();
          let j = i + 1;
          let quote = null;
          let depth = 0;
          while (j < markup.length) {
            const ch = markup[j];
            if (quote) {
              if (ch === "\\") j += 2;
              else {
                if (ch === quote) quote = null;
                j++;
              }
            } else if (ch === '"' || ch === "'") {
              quote = ch;
              j++;
            } else if (ch === "{") {
              depth++;
              j++;
            } else if (ch === "}") {
              depth--;
              j++;
            } else if (ch === ">" && depth === 0) {
              j++;
              break;
            } else j++;
          }
          const tag = markup.slice(i, j);
          const attrRe = /\b(aria-label|title|placeholder|alt)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
          for (const m of tag.matchAll(attrRe)) {
            const v = m[2] ?? m[3] ?? "";
            if (v.includes("{") || /=>/.test(v)) continue;
            const en = normalizeText(decodeEntities(v));
            if (isTemplateText(en, allowSingle)) found.push(en);
          }
          i = j;
          continue;
        }
        if (c === "{") {
          const end = readBalancedBraces(markup, i);
          const content = markup.slice(i + 1, end);
          if (/^\s*[#:/@]/.test(content)) {
            flush();
          } else if (!/[?:"'`]/.test(content) && /^[\w$.()\s]+$/.test(content)) {
            buf += `{${placeholderName(content)}}`;
          } else {
            flush();
            for (const s of scanJsStrings(content)) {
              const en = normalizeTemplate(s.raw);
              if (looksLikeHumanText(en) || allowSingle.includes(en)) add(en);
            }
          }
          i = end + 1;
          continue;
        }
        buf += c;
        i++;
      }
      flush();
    }
  } else if (includeJs) {
    for (const s of scanJsStrings(text)) {
      const en = normalizeTemplate(s.raw);
      if (looksLikeHumanText(en) || allowSingle.includes(en)) add(en);
    }
  }

  return [...new Set(found)];
}
