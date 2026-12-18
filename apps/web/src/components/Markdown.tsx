import type { ReactNode } from 'react';

/** Rendu Markdown minimal (titres, tableaux, listes, gras) : suffit pour le rapport et le copilote, sans dépendance. */
const inline = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, i) =>
  p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p.startsWith('`') ? <code key={i} className="rounded bg-bg px-1 text-[12px]">{p.slice(1, -1)}</code> : p);
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*\|/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { if (!/^\s*\|[\s:-]+\|/.test(lines[i]) || /[a-z0-9]/i.test(lines[i])) rows.push(cells(lines[i])); i++; }
      i--;
      out.push(<table key={i} className="my-2 w-full text-[13px]"><tbody>{rows.map((r, j) => (
        <tr key={j} className={j === 0 ? 'font-bold text-mute' : 'border-t border-line'}>{r.map((c, k) => <td key={k} className="px-2 py-1 align-top">{inline(c)}</td>)}</tr>))}</tbody></table>);
    } else if (/^#{1,3} /.test(l)) {
      const n = l.match(/^#+/)![0].length, t = l.replace(/^#+ /, '');
      out.push(n === 1 ? <h1 key={i} className="mb-1 text-lg font-black">{inline(t)}</h1> : <h2 key={i} className="mt-3 mb-1 text-sm font-black uppercase tracking-wider text-link">{inline(t)}</h2>);
    } else if (/^> /.test(l)) {
      out.push(<p key={i} className="my-2 rounded border-l-4 border-hi bg-hi/10 px-3 py-1.5 text-[12px] text-hi2">{inline(l.slice(2))}</p>);
    } else if (/^\s*[-*] /.test(l)) {
      out.push(<li key={i} className="ml-4 list-disc text-[13px] leading-snug">{inline(l.replace(/^\s*[-*] /, ''))}</li>);
    } else if (/^\s*\d+\. /.test(l)) {
      out.push(<li key={i} className="ml-4 list-decimal text-[13px] leading-snug">{inline(l.replace(/^\s*\d+\. /, ''))}</li>);
    } else if (l.trim()) {
      out.push(<p key={i} className="my-1 text-[13px] leading-relaxed">{inline(l)}</p>);
    }
  }
  return <div>{out}</div>;
}
