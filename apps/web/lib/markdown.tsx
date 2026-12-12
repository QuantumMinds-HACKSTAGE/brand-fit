// Randare minimă de markdown pentru raportul săptămânal: titluri, liste, paragrafe, **bold**.
// Fără dependențe, ca site-ul să meargă și offline.

import { Fragment, type ReactNode } from "react";

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
  );
}

export function Markdown({ source }: { source: string }) {
  const blocks = source.trim().split(/\n{2,}/);
  return (
    <div className="space-y-3 text-sm leading-relaxed text-slate-700">
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        if (lines.every((l) => /^\s*[-*] /.test(l))) {
          return (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*[-*] /, ""))}</li>
              ))}
            </ul>
          );
        }
        const h = /^(#{1,3}) (.*)$/.exec(block);
        if (h && lines.length === 1) {
          const cls = h[1].length === 1 ? "text-lg font-semibold text-slate-900" : "pt-2 text-base font-semibold text-slate-900";
          return (
            <p key={i} className={cls}>
              {inline(h[2])}
            </p>
          );
        }
        return <p key={i}>{inline(block)}</p>;
      })}
    </div>
  );
}
