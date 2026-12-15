import { expect, test } from 'vitest';
import { projectSchema } from '@/shared/projectSchema';
import { useEditorStore } from '../useEditorStore';

const state = useEditorStore.getState;
const original = { id: 'original', name: 'photo.jpg', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AA==' };
const cutout = { ...original, id: 'cutout', mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==' };

function setup() {
  state().resetProject();
  const pageId = state().project.pages[0].id;
  state().addAsset(original);
  state().addImage(pageId, original.id);
  const image = state().project.pages[0].elements.find(el => el.type === 'image')!;
  state().select({ type: 'element', pageId, elementId: image.id });
  return { pageId, id: image.id, session: state().sessionId };
}

test('retains the original and the cutout independently on duplicated pages', () => {
  const { pageId, id, session } = setup();
  state().setImageBackground(session, id, original.id, cutout);
  state().duplicatePage(pageId);
  state().select({ type: 'element', pageId, elementId: id });
  state().setImageBackground(session, id, cutout.id);
  const project = state().project;
  const [first, second] = project.pages.map(page => page.elements.find(el => el.type === 'image')!);
  expect(first.assetId).toBe(original.id);
  expect(first.originalAssetId).toBeUndefined();
  expect(second).toMatchObject({ assetId: cutout.id, originalAssetId: original.id });
  expect(project.assets).toEqual([original, cutout]);
  expect(projectSchema.safeParse({ ...project, assets: [original] }).success).toBe(false);
  state().select({ type: 'element', pageId: project.pages[1].id, elementId: second.id });
  state().setImageBackground(session, second.id, cutout.id);
  expect(state().project.assets).toEqual([original]);
});

test('rejects stale worker results and missing original assets', () => {
  const { id, session } = setup();
  const { revision } = state();
  state().setImageBackground(session - 1, id, original.id, cutout);
  state().setImageBackground(session, id, 'another', cutout);
  expect(state().revision).toBe(revision);
  state().setImageBackground(session, id, original.id, cutout);
  expect(projectSchema.safeParse({ ...state().project, assets: [cutout] }).success).toBe(false);
  state().undo();
  state().setImageBackground(session, id, original.id, cutout);
  expect(state().project.assets).toEqual([original]);
});
