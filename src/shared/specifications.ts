import type { KpPage, KpProject, Specification } from './projectSchema.js';

// Read the original rows once, even when pagination repeats a header.
export function specificationsOnPage(project: KpProject, page: KpPage): Specification[] {
  const visible = new Set(project.layers.filter(layer => layer.visible).map(layer => layer.id));
  return page.elements.filter(element => element.type === 'table' && visible.has(element.layerId))
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)
    .flatMap(element => element.type === 'table' ? element.rows.flatMap(row => row.specification ?? []) : []);
}

export type Insert = { after: number; specification: Specification };

export function planInserts(project: KpProject, sourceIds: string[]): Insert[] {
  const inserts: Insert[] = [];
  let printed = 0;
  for (const page of project.pages) {
    if (sourceIds[printed] !== page.id) throw new Error('Изменилась разбивка КП. Повторите экспорт.');
    while (printed < sourceIds.length && sourceIds[printed] === page.id) printed++;
    for (const specification of specificationsOnPage(project, page)) inserts.push({ after: printed, specification });
  }
  if (printed !== sourceIds.length) throw new Error('Не удалось определить порядок страниц КП.');
  return inserts;
}
