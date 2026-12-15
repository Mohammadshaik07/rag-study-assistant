/**
 * Sentence-aware overlapping chunker that preserves page-level provenance.
 *
 * @param {Array<{ pageNumber: number, text: string }>} pages
 * @param {{ chunkSize?: number, overlap?: number }} options
 * @returns {Array<{ pageNumber: number, chunkIndex: number, content: string, charStart: number, charEnd: number }>}
 */
export function chunkPages(pages, { chunkSize = 650, overlap = 120 } = {}) {
  if (overlap >= chunkSize) {
    throw new Error('overlap must be smaller than chunkSize');
  }

  const chunks = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const text = page.text.trim();
    if (!text) continue;

    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + chunkSize, text.length);

      // Snap to nearest sentence or newline boundary when not at end of page
      if (end < text.length) {
        const window = text.slice(start, end);
        const lastSentenceEnd = Math.max(
          window.lastIndexOf('. '),
          window.lastIndexOf('.\n'),
          window.lastIndexOf('? '),
          window.lastIndexOf('! '),
          window.lastIndexOf('\n\n')
        );
        if (lastSentenceEnd > Math.floor(chunkSize * 0.45)) {
          end = start + lastSentenceEnd + 1;
        }
      }

      const content = text.slice(start, end).trim();
      if (content.length > 0) {
        chunks.push({
          pageNumber: page.pageNumber,
          chunkIndex,
          content,
          charStart: start,
          charEnd: end
        });
        chunkIndex += 1;
      }

      if (end >= text.length) break;

      const nextStart = Math.max(end - overlap, start + 1);
      // Avoid starting mid-word if possible
      const spaceAfter = text.indexOf(' ', nextStart);
      start = spaceAfter !== -1 && spaceAfter - nextStart < 25 && spaceAfter < end ? spaceAfter + 1 : nextStart;
    }
  }

  return chunks;
}
