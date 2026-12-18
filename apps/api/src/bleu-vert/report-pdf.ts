// Rendu PDF du rapport d'incident (même contenu que le .md) avec pdfkit, polices standard (pas de fichier à embarquer).
import PDFDocument from 'pdfkit';

// Les polices standard PDF ne couvrent que WinAnsi : on remplace les quelques symboles hors jeu.
const clean = (s: string) => s.replace(/→/g, '->').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/✓/g, 'OK').replace(/[’]/g, "'")
  .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u20AC\u2022]/g, '');
const plain = (s: string) => clean(s.replace(/\*\*/g, '').replace(/`/g, ''));

export function markdownToPdf(md: string, title: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true, info: { Title: clean(title), Author: 'MOKENGELI (SIMULATION)' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const W = doc.page.width - 96;
    const lines = md.split('\n');
    let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (l.startsWith('|')) {
        const rows: string[][] = [];
        while (i < lines.length && lines[i].startsWith('|')) {
          const cells = lines[i].split('|').slice(1, -1).map((c) => plain(c.trim()));
          if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells);
          i++;
        }
        table(doc, rows, W);
        doc.moveDown(0.6);
        continue;
      }
      if (l.startsWith('# ')) { doc.font('Helvetica-Bold').fontSize(17).fillColor('#0b3d91').text(plain(l.slice(2)), { width: W }); doc.moveDown(0.4); }
      else if (l.startsWith('## ')) { doc.moveDown(0.4); doc.font('Helvetica-Bold').fontSize(13).fillColor('#0b3d91').text(plain(l.slice(3)), { width: W }); doc.moveDown(0.3); }
      else if (l.startsWith('> ')) { doc.font('Helvetica-Oblique').fontSize(9.5).fillColor('#a33').text(plain(l.slice(2)), { width: W }); }
      else if (l.startsWith('- ')) { doc.font('Helvetica').fontSize(10).fillColor('#111').text(`•  ${plain(l.slice(2))}`, { width: W, indent: 6 }); }
      else if (/^\*\*.*\*\*$/.test(l.trim())) { doc.moveDown(0.2); doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#111').text(plain(l), { width: W }); doc.moveDown(0.2); }
      else if (l.trim() === '') doc.moveDown(0.35);
      else doc.font('Helvetica').fontSize(10).fillColor('#111').text(plain(l), { width: W });
      i++;
    }
    // bandeau SIMULATION et numéro de page sur chaque page
    const range = doc.bufferedPageRange();
    for (let p = range.start; p < range.start + range.count; p++) {
      doc.switchToPage(p);
      doc.page.margins.bottom = 0; // sinon écrire dans la marge basse crée une page vide
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#c00')
        .text(`SIMULATION — MOKENGELI — page ${p + 1}/${range.count}`, 48, doc.page.height - 30, { width: W, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}

function table(doc: PDFKit.PDFDocument, rows: string[][], W: number) {
  if (!rows.length) return;
  const n = Math.max(...rows.map((r) => r.length));
  // largeur des colonnes proportionnelle au contenu le plus long (bornée)
  const len = Array.from({ length: n }, (_, c) => Math.min(60, Math.max(6, ...rows.map((r) => (r[c] ?? '').length))));
  const tot = len.reduce((s, x) => s + x, 0);
  const cw = len.map((x) => (x / tot) * W);
  const x0 = 48;
  rows.forEach((r, ri) => {
    const head = ri === 0 && r.some((c) => c);
    doc.font(head ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    const h = Math.max(...r.map((c, ci) => doc.heightOfString(c || ' ', { width: cw[ci] - 8 }))) + 6;
    if (doc.y + h > doc.page.height - 50) doc.addPage();
    const y = doc.y;
    if (head) doc.rect(x0, y, W, h).fill('#e8eef8');
    let x = x0;
    r.forEach((c, ci) => { doc.fillColor('#111').text(c, x + 4, y + 3, { width: cw[ci] - 8 }); x += cw[ci]; });
    doc.moveTo(x0, y + h).lineTo(x0 + W, y + h).lineWidth(0.4).strokeColor('#ccc').stroke();
    doc.x = x0; doc.y = y + h;
  });
}
