import { createElement, Fragment, useMemo, useState, type ReactNode } from "react";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { Check, CopySimple } from "@phosphor-icons/react";
import "./mohen-agent-markdown.css";

type MarkdownNode = ReturnType<typeof markdownLanguage.parser.parse>["topNode"];
const children = (node: MarkdownNode): MarkdownNode[] => {
  const result: MarkdownNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) result.push(child);
  return result;
};
const markers = new Set([
  "HeaderMark",
  "EmphasisMark",
  "StrikethroughMark",
  "CodeMark",
  "QuoteMark",
  "ListMark",
  "LinkMark",
  "TableDelimiter",
  "TaskMarker",
  "CodeInfo",
  "LinkTitle",
]);
const MAX_DEPTH = 32;

function entity(raw: string): string {
  const named: Record<string, string> = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&apos;": "'",
    "&nbsp;": "\u00a0",
  };
  if (named[raw]) return named[raw];
  const numeric = /^&#(x[0-9a-f]+|\d+);$/i.exec(raw)?.[1];
  if (!numeric) return raw;
  const value = numeric.toLowerCase().startsWith("x")
    ? parseInt(numeric.slice(1), 16)
    : Number(numeric);
  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > 0x10ffff ||
    (value >= 0xd800 && value <= 0xdfff)
  )
    return raw;
  return String.fromCodePoint(value);
}

/** Explicitly allow only user-activated HTTP(S) links. Never load generated HTML,
 * remote images, file URLs, scripts, embedded documents or custom app schemes. */
function safeHref(raw: string): string | undefined {
  const trimmed = raw.trim().replace(/^<|>$/g, "");
  if (
    !/^https?:\/\//i.test(trimmed) ||
    [...trimmed].some((c) => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)
  )
    return;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "https:" || url.protocol === "http:")
      return url.username || url.password ? undefined : url.href;
  } catch {
    /* malformed model-generated links stay text */
  }
}
function LinkText({ href, children: content }: { href?: string; children: ReactNode }) {
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {content}
    </a>
  ) : (
    <span>{content}</span>
  );
}
function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mh-agent-md-code">
      <div className="mh-agent-md-code-bar">
        <span>{lang || "代码"}</span>
        <button
          type="button"
          aria-label="复制代码"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(code)
              .then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              })
              .catch(() => {});
          }}
        >
          {copied ? <Check size={13} /> : <CopySimple size={13} />} {copied ? "已复制" : "复制"}
        </button>
      </div>
      <pre tabIndex={0}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** Render the existing CodeMirror GFM syntax tree into React elements. No HTML
 * injection, no network access, no new dependency and no interpreting raw HTML. */
function renderMarkdown(
  source: string,
  resolveImage?: (path: string) => string | undefined,
): ReactNode[] {
  const raw = (node: MarkdownNode) => source.slice(node.from, node.to);
  const key = (node: MarkdownNode) => `${node.name}-${node.from}-${node.to}`;
  function inline(
    parent: MarkdownNode,
    depth: number,
    from = parent.from,
    to = parent.to,
  ): ReactNode[] {
    if (from >= to) return [];
    if (depth > MAX_DEPTH) return [source.slice(from, to)];
    const result: ReactNode[] = [];
    let cursor = from;
    for (const child of children(parent)) {
      if (child.from < from || child.to > to || child.from < cursor) continue;
      if (cursor < child.from) result.push(source.slice(cursor, child.from));
      if (!markers.has(child.name))
        result.push(<Fragment key={key(child)}>{inlineNode(child, depth + 1)}</Fragment>);
      cursor = child.to;
    }
    if (cursor < to) result.push(source.slice(cursor, to));
    return result;
  }
  function inlineNode(node: MarkdownNode, depth: number): ReactNode {
    if (depth > MAX_DEPTH) return raw(node);
    const nested = children(node);
    switch (node.name) {
      case "StrongEmphasis":
        return <strong>{inline(node, depth)}</strong>;
      case "Emphasis":
        return <em>{inline(node, depth)}</em>;
      case "Strikethrough":
        return <del>{inline(node, depth)}</del>;
      case "Subscript":
        return <sub>{inline(node, depth)}</sub>;
      case "Superscript":
        return <sup>{inline(node, depth)}</sup>;
      case "InlineCode": {
        const marks = nested.filter((c) => c.name === "CodeMark");
        let text =
          marks.length >= 2
            ? source.slice(marks[0]!.to, marks.at(-1)!.from).replace(/\r?\n/g, " ")
            : raw(node);
        if (text.startsWith(" ") && text.endsWith(" ") && text.trim()) text = text.slice(1, -1);
        return <code>{text}</code>;
      }
      case "Link":
      case "Image": {
        const marks = nested.filter((c) => c.name === "LinkMark");
        const label =
          marks.length >= 2 ? inline(node, depth, marks[0]!.to, marks[1]!.from) : raw(node);
        const url = nested.find((c) => c.name === "URL");
        if (node.name === "Image") {
          const src = url && resolveImage?.(raw(url));
          return src ? (
            <img
              className="mh-agent-md-embedded"
              src={src}
              alt={marks.length >= 2 ? source.slice(marks[0]!.to, marks[1]!.from) : "文档图片"}
              loading="lazy"
            />
          ) : (
            <span className="mh-agent-md-image">图片：{label}</span>
          );
        }
        return <LinkText href={url ? safeHref(raw(url)) : undefined}>{label}</LinkText>;
      }
      case "URL":
        return <LinkText href={safeHref(raw(node))}>{raw(node)}</LinkText>;
      case "Autolink": {
        const url = nested.find((c) => c.name === "URL");
        const value = url ? raw(url) : raw(node);
        return <LinkText href={safeHref(value)}>{value}</LinkText>;
      }
      case "HardBreak":
        return <br />;
      case "Escape":
        return raw(node).slice(1);
      case "Entity":
        return entity(raw(node));
      case "HTMLTag":
      case "HTMLBlock":
      case "Comment":
      case "ProcessingInstruction":
        return raw(node);
      default:
        return nested.length ? inline(node, depth) : raw(node);
    }
  }
  function blockList(node: MarkdownNode, depth: number): ReactNode[] {
    return children(node)
      .filter((c) => !markers.has(c.name))
      .map((c) => <Fragment key={key(c)}>{block(c, depth + 1)}</Fragment>);
  }
  function block(node: MarkdownNode, depth: number): ReactNode {
    if (depth > MAX_DEPTH) return <p>{raw(node)}</p>;
    const nodes = children(node);
    const heading = /^(ATX|Setext)Heading([1-6])$/.exec(node.name);
    if (heading) {
      const marks = nodes.filter((c) => c.name === "HeaderMark");
      const start = heading[1] === "ATX" ? (marks[0]?.to ?? node.from) : node.from;
      const end =
        heading[1] === "Setext"
          ? (marks.at(-1)?.from ?? node.to)
          : marks.length > 1
            ? marks.at(-1)!.from
            : node.to;
      const leftTrim = source.slice(start, end).match(/^\s*/)?.[0].length ?? 0;
      const rightTrim = source.slice(start, end).match(/\s*$/)?.[0].length ?? 0;
      return createElement(
        `h${heading[2]}`,
        {},
        inline(node, depth, start + leftTrim, Math.max(start + leftTrim, end - rightTrim)),
      );
    }
    switch (node.name) {
      case "Document":
        return blockList(node, depth);
      case "Paragraph":
        return <p>{inline(node, depth)}</p>;
      case "BulletList":
        return <ul>{blockList(node, depth)}</ul>;
      case "OrderedList": {
        const mark = nodes[0]?.firstChild;
        const start = mark ? Number.parseInt(raw(mark), 10) : 1;
        return <ol start={Number.isSafeInteger(start) ? start : 1}>{blockList(node, depth)}</ol>;
      }
      case "ListItem":
        return <li>{blockList(node, depth)}</li>;
      case "Task": {
        const mark = nodes.find((c) => c.name === "TaskMarker");
        return (
          <div className="mh-agent-md-task">
            <input
              type="checkbox"
              checked={mark ? /x/i.test(raw(mark)) : false}
              disabled
              aria-label="任务状态"
            />
            <span>
              {inline(node, depth, mark?.to ?? node.from).map((r, i) => (
                <Fragment key={i}>{r}</Fragment>
              ))}
            </span>
          </div>
        );
      }
      case "Blockquote":
        return <blockquote>{blockList(node, depth)}</blockquote>;
      case "HorizontalRule":
        return <hr />;
      case "FencedCode":
      case "CodeBlock": {
        const info = nodes.find((c) => c.name === "CodeInfo");
        const code = nodes
          .filter((c) => c.name === "CodeText")
          .map(raw)
          .join("");
        return <CodeBlock lang={info ? raw(info).trim().slice(0, 48) : ""} code={code} />;
      }
      case "Table": {
        const header = nodes.find((c) => c.name === "TableHeader");
        const rows = nodes.filter((c) => c.name === "TableRow");
        const cells = (row: MarkdownNode) => children(row).filter((c) => c.name === "TableCell");
        const count = header
          ? cells(header).length
          : Math.max(1, ...rows.map((r) => cells(r).length));
        const delim = nodes.find((c) => c.name === "TableDelimiter");
        const aligns = delim
          ? raw(delim)
              .trim()
              .replace(/^\||\|$/g, "")
              .split("|")
              .map((s) => {
                const v = s.trim();
                return v.startsWith(":") && v.endsWith(":")
                  ? "center"
                  : v.endsWith(":")
                    ? "right"
                    : "left";
              })
          : [];
        const renderRow = (row: MarkdownNode, isHeader: boolean) => {
          const cols = cells(row);
          return (
            <tr key={key(row)}>
              {Array.from({ length: count }, (_, i) =>
                createElement(
                  isHeader ? "th" : "td",
                  {
                    key: i,
                    style: { textAlign: aligns[i] },
                    ...(isHeader ? { scope: "col" } : {}),
                  },
                  cols[i] ? inline(cols[i]!, depth) : "",
                ),
              )}
            </tr>
          );
        };
        return (
          <div className="mh-agent-md-table-wrap" tabIndex={0}>
            <table>
              {header && <thead>{renderRow(header, true)}</thead>}
              <tbody>{rows.map((row) => renderRow(row, false))}</tbody>
            </table>
          </div>
        );
      }
      case "LinkReference":
        return null;
      case "HTMLBlock":
      case "CommentBlock":
      case "ProcessingInstructionBlock":
        return <p>{raw(node)}</p>;
      default:
        return <p>{inline(node, depth)}</p>;
    }
  }
  return blockList(markdownLanguage.parser.parse(source).topNode, 0);
}

export function MohenAgentMarkdown({
  text,
  className = "",
  resolveImage,
}: {
  text: string;
  className?: string;
  resolveImage?: (path: string) => string | undefined;
}) {
  const content = useMemo(() => renderMarkdown(text, resolveImage), [text, resolveImage]);
  return <div className={`mh-agent-markdown ${className}`.trim()}>{content}</div>;
}
