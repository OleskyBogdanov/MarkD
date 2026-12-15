import {
  calculateTableRowsHeightMm, PAGE_MARGIN_MM, TABLE_HEADER_HEIGHT_MM, TABLE_ROW_HEIGHT_MM,
  type KpElement, type KpProject, type KpTableElement
} from '@/renderer/domain/model';
import type { Specification } from '@/shared/projectSchema';
import { specificationsOnPage } from '@/shared/specifications';
import { resolveTableRowHeight } from '@/renderer/domain/tableStyle';

type RenderedElement = {
  element: KpElement;
  sourcePageId: string;
};

export type RenderedPage = {
  sheet?: { specification: Specification; number: number };
  id: string;
  sourcePageId: string;
  widthMm: number;
  heightMm: number;
  background: KpProject['pages'][number]['background'];
  flowStartYmm: number;
  elements: RenderedElement[];
};

const splitTableRowsForRender = (
  page: { heightMm: number; flowStartYmm: number },
  table: KpTableElement
): KpTableElement[] => {
  const continuationStartY = Math.max(PAGE_MARGIN_MM, page.flowStartYmm);
  const chunks: KpTableElement[] = [];
  const repeatedHeader = table.firstRowHeader ? table.rows[0] : undefined;
  const fixedHeightMm = (table.showPageHeader ? TABLE_HEADER_HEIGHT_MM : 0) + 4;
  const rowHeightMm = (row: KpTableElement['rows'][number]): number =>
    TABLE_ROW_HEIGHT_MM * (resolveTableRowHeight(table, row.id) / 34);

  for (let offset = 0; offset < table.rows.length;) {
    const chunkTop = offset === 0 ? table.rect.y : continuationStartY;
    const isContinuationWithHeader = offset > 0 && Boolean(repeatedHeader);
    const repeatedHeaderHeightMm = isContinuationWithHeader && repeatedHeader ? rowHeightMm(repeatedHeader) : 0;
    const availableRowsHeightMm = Math.max(0, page.heightMm - chunkTop - PAGE_MARGIN_MM - fixedHeightMm - repeatedHeaderHeightMm);
    const contentRows: KpTableElement['rows'] = [];
    let usedHeightMm = 0;
    for (let index = offset; index < table.rows.length; index += 1) {
      const nextRow = table.rows[index];
      const nextHeightMm = rowHeightMm(nextRow);
      if (contentRows.length > 0 && usedHeightMm + nextHeightMm > availableRowsHeightMm) break;
      contentRows.push(nextRow);
      usedHeightMm += nextHeightMm;
    }
    const chunkRows = isContinuationWithHeader && repeatedHeader ? [repeatedHeader, ...contentRows] : contentRows;
    if (!chunkRows.length) break;

    chunks.push({
      ...table,
      rect: {
        ...table.rect,
        y: chunkTop,
        height: calculateTableRowsHeightMm(chunkRows.map((row) => resolveTableRowHeight(table, row.id)), table.showPageHeader)
      },
      rows: chunkRows
    });
    offset += contentRows.length;
  }

  return chunks;
};

export const buildPaginatedPages = (project: KpProject): RenderedPage[] => project.pages.flatMap((sourcePage) => {
  const firstPageElements: RenderedElement[] = [];
  const continuationPages: RenderedPage[] = [];
  const layersById = new Map(project.layers.map((layer) => [layer.id, layer]));
  const visibleElements = sourcePage.elements
    .filter((element) => layersById.get(element.layerId)?.visible)
    .sort((a, b) => {
      const layerOrder = (layersById.get(a.layerId)?.order ?? 0) - (layersById.get(b.layerId)?.order ?? 0);
      return layerOrder || a.zIndex - b.zIndex;
    })
    .map((element) => ({
      ...element,
      zIndex: ((layersById.get(element.layerId)?.order ?? 0) + 1) * 10_000 + element.zIndex
    } as KpElement));

  visibleElements.forEach((element) => {
    if (element.type !== 'table') {
      firstPageElements.push({ element, sourcePageId: sourcePage.id });
      return;
    }

    splitTableRowsForRender(sourcePage, element).forEach((chunk, chunkIndex) => {
      const renderedChunk: KpElement = { ...chunk, id: element.id };
      if (chunkIndex === 0) {
        firstPageElements.push({ element: renderedChunk, sourcePageId: sourcePage.id });
        return;
      }

      continuationPages.push({
        id: `${sourcePage.id}::table-${element.id}-${chunkIndex}`,
        sourcePageId: sourcePage.id,
        widthMm: sourcePage.widthMm,
        heightMm: sourcePage.heightMm,
        background: sourcePage.background,
        flowStartYmm: sourcePage.flowStartYmm,
        elements: [{ element: renderedChunk, sourcePageId: sourcePage.id }]
      });
    });
  });

  const sheets = specificationsOnPage(project, sourcePage).flatMap((specification, index) =>
    Array.from({ length: specification.pageCount }, (_, offset): RenderedPage => ({
      id: sourcePage.id + '::spec-' + index + '-' + offset,
      sourcePageId: sourcePage.id,
      widthMm: 210, heightMm: 297, flowStartYmm: 0, background: null, elements: [],
      sheet: { specification, number: offset + 1 }
    })));
  return [{
    id: sourcePage.id,
    sourcePageId: sourcePage.id,
    widthMm: sourcePage.widthMm,
    heightMm: sourcePage.heightMm,
    background: sourcePage.background,
    flowStartYmm: sourcePage.flowStartYmm,
    elements: firstPageElements
  }, ...continuationPages, ...sheets];
});
