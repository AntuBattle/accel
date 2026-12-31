import type { ReactNode } from "react";

/**
 * The Markdown a spec file holds (the Features runbook's skill, "The spec
 * file task"): headings, paragraphs, lists, fenced code, quotes and inline
 * code, bold and links. Every run of text stays a React text node, so nothing
 * in a repository's file becomes markup, and a link is drawn as its words
 * with its address, since the panel's frame opens none.
 */
export default function Markdown({ text }: { text: string }) {
  return <>{blocks(text.replace(/\r\n?/g, "\n").split("\n"))}</>;
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;

function blocks(lines: string[]): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  const line = () => lines[at] ?? "";
  while (at < lines.length) {
    const key = at;
    const fence = FENCE.exec(line());
    const heading = HEADING.exec(line());
    if (!line().trim()) {
      at += 1;
    } else if (fence) {
      const code: string[] = [];
      for (at += 1; at < lines.length && !line().trim().startsWith(fence[1] ?? ""); at += 1)
        code.push(line());
      at += 1;
      out.push(
        <pre key={key}>
          <code>{code.join("\n")}</code>
        </pre>,
      );
    } else if (heading) {
      // The card's own title is the page's first heading, so the file's start one below.
      const Tag = `h${Math.min(6, (heading[1]?.length ?? 1) + 1)}` as "h2";
      out.push(<Tag key={key}>{inline(heading[2] ?? "")}</Tag>);
      at += 1;
    } else if (line().startsWith(">")) {
      const quoted: string[] = [];
      for (; at < lines.length && line().startsWith(">"); at += 1)
        quoted.push(line().replace(/^>\s?/, ""));
      out.push(<blockquote key={key}>{blocks(quoted)}</blockquote>);
    } else if (ITEM.test(line())) {
      out.push(list(key));
    } else {
      const words: string[] = [];
      for (
        ;
        at < lines.length &&
        line().trim() &&
        !HEADING.test(line()) &&
        !FENCE.test(line()) &&
        !ITEM.test(line()) &&
        !line().startsWith(">");
        at += 1
      )
        words.push(line().trim());
      out.push(<p key={key}>{inline(words.join(" "))}</p>);
    }
  }
  return out;

  /** The list starting at `at`, with its deeper-indented lines as each item's own blocks. */
  function list(key: number): ReactNode {
    const first = ITEM.exec(line());
    const indent = first?.[1]?.length ?? 0;
    const ordered = /\d/.test(first?.[2] ?? "");
    const items: ReactNode[] = [];
    while (at < lines.length) {
      const item = ITEM.exec(line());
      if (!item || (item[1]?.length ?? 0) !== indent || /\d/.test(item[2] ?? "") !== ordered) break;
      const itemKey = at;
      const words = [item[3] ?? ""];
      const nested: string[] = [];
      for (at += 1; at < lines.length; at += 1) {
        const next = line();
        const depth = next.length - next.trimStart().length;
        // A blank line stays in the item only while an indented line follows it.
        if (!next.trim()) {
          const after = lines[at + 1] ?? "";
          if (!after.trim() || after.length - after.trimStart().length <= indent) break;
          nested.push("");
        } else if (depth <= indent && (ITEM.test(next) || HEADING.test(next))) break;
        else if (depth <= indent && nested.length > 0) break;
        else if (nested.length === 0 && !ITEM.test(next) && !FENCE.test(next))
          words.push(next.trim());
        else nested.push(next.slice(Math.min(depth, indent + 2)));
      }
      items.push(
        <li key={itemKey}>
          {inline(words.join(" "))}
          {blocks(nested)}
        </li>,
      );
      // Blank lines between items keep them one list.
      let next = at;
      while (next < lines.length && !(lines[next] ?? "").trim()) next += 1;
      if (ITEM.test(lines[next] ?? "")) at = next;
    }
    return ordered ? (
      <ol key={key} start={Number.parseInt(first?.[2] ?? "1", 10)}>
        {items}
      </ol>
    ) : (
      <ul key={key}>{items}</ul>
    );
  }
}

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    if (!part) return null;
    const key = `${index}:${part}`;
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`"))
      return <code key={key}>{part.slice(1, -1)}</code>;
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**"))
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    return link ? `${link[1]} (${link[2]})` : part;
  });
}
