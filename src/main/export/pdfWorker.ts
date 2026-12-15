import { parentPort, workerData } from 'node:worker_threads';
import { PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import type { Insert } from '../../shared/specifications.js';

const { pdf, count, inserts, code }: { pdf: Uint8Array; count: number; inserts: Insert[]; code?: string } = workerData;
const output = await PDFDocument.load(pdf);
if (code) {
  output.setSubject(code);
  const info = output.context.lookup(output.context.trailerInfo.Info, PDFDict);
  info.set(PDFName.of('MarkDOfferID'), PDFString.of(code));
}
if (output.getPageCount() !== count) throw new Error('Число страниц КП изменилось при печати.');
let offset = 0;
for (const { after, specification } of inserts) {
  const source = await PDFDocument.load(Buffer.from(specification.pdf, 'base64'));
  if (source.getPageCount() !== specification.pageCount) throw new Error('Повреждены ТТХ ' + specification.model);
  for (const page of source.getPages()) {
    // Only copy printable content. Discard page actions, links and forms from the imported document.
    for (const key of ['AA', 'Annots', 'PresSteps']) page.node.delete(PDFName.of(key));
  }
  const pages = await output.copyPages(source, source.getPageIndices());
  for (const page of pages) output.insertPage(after + offset++, page);
}
parentPort?.postMessage(await output.save());
