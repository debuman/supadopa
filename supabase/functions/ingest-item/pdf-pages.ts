// Imported only when a PDF needs OCR. Copying into a fresh document also
// removes document-level attachments, metadata and unrelated page streams.
export async function selectPdfPages(bytes: Uint8Array, pageNumbers: number[]) {
  const { PDFDocument } = await import("npm:pdf-lib@1.17.1");
  const original = await PDFDocument.load(bytes, { updateMetadata: false });
  const selected = await PDFDocument.create();
  const pages = await selected.copyPages(
    original,
    pageNumbers.map((page) => page - 1),
  );
  for (const page of pages) selected.addPage(page);
  const result = await selected.save();
  if (result.byteLength > 5 * 1024 * 1024)
    throw new Error("OCR input too large");
  return result;
}
