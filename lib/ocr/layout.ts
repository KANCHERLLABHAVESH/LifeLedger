/**
 * Rebuilds reading-order rows from positioned OCR lines.
 *
 * On-device recognisers return text grouped by column blocks, so a printed row such as
 * "Grand Total ............ ₹ 55,000.00" can come back as two separate lines in two blocks. Merging lines
 * whose vertical centres overlap, then sorting left to right, restores the row the parser expects.
 */
export type PositionedLine = { text: string; frame?: { top: number; left: number; width: number; height: number } };

export function rowsFromPositionedLines(lines: readonly PositionedLine[]): string {
  const placed = lines.filter(line => line.text.trim() && line.frame && line.frame.height > 0);
  const unplaced = lines.filter(line => line.text.trim() && !(line.frame && line.frame.height > 0));
  // Without geometry there is nothing to rebuild: keep the recogniser's own order.
  if (placed.length === 0) return lines.map(line => line.text.trim()).filter(Boolean).join('\n');

  const sorted = [...placed].sort((a, b) => a.frame!.top + a.frame!.height / 2 - (b.frame!.top + b.frame!.height / 2));
  const rows: { centre: number; height: number; items: PositionedLine[] }[] = [];
  for (const line of sorted) {
    const centre = line.frame!.top + line.frame!.height / 2;
    const row = rows[rows.length - 1];
    // Same row when the centres are closer than half of the smaller line height.
    if (row && Math.abs(centre - row.centre) <= Math.min(row.height, line.frame!.height) / 2) {
      row.items.push(line);
      row.centre = (row.centre * (row.items.length - 1) + centre) / row.items.length;
      row.height = Math.max(row.height, line.frame!.height);
    } else rows.push({ centre, height: line.frame!.height, items: [line] });
  }
  const text = rows.map(row => row.items.sort((a, b) => a.frame!.left - b.frame!.left).map(item => item.text.trim()).join(' ')).join('\n');
  return unplaced.length ? `${text}\n${unplaced.map(line => line.text.trim()).join('\n')}` : text;
}
