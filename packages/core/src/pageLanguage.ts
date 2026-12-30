/** Inspect only a document's opening tag. Leave comments, quoted values and the body untouched. An XML declaration before it is no more than a comment. */
export function pageRoot(html: string) {
  const prefix = /^(?:\s|<!--[\s\S]*?-->|<!doctype\b[^>]*>|<\?[^>]*>)*/i.exec(html)![0];
  const rest = html.slice(prefix.length);
  const root = /^<html(?=\s|>)(?:[^"'<>]|"[^"]*"|'[^']*')*>/i.exec(rest)?.[0];
  const attributes = root?.match(/"[^"]*"|'[^']*'|\s+lang(?=[\s=/>])(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*))?/gi)?.filter(part => /^\s/.test(part)) ?? [];
  // No declaration takes the output language. An empty or repeated one is invalid.
  const language = attributes.length > 1 ? '' : attributes[0]?.replace(/^\s+lang(?:\s*=\s*)?/i, '').replace(/^["']|["']$/g, '').trim();
  return { prefix, rest, root, language };
}
