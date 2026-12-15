import { processBackground } from '@/renderer/domain/images/processBackground';
import type { KpAsset } from '@/renderer/domain/model';
import { useEditorStore } from './useEditorStore';

export const runHistoryTransaction = (action: () => void): void => {
  const state = useEditorStore.getState();
  state.beginHistoryTransaction();
  try { action(); }
  finally { state.endHistoryTransaction(); }
};

type ImageInsertion = {
  readonly pageId: string;
  readonly asset: KpAsset;
  readonly center?: { readonly x: number; readonly y: number };
};

export const insertImageWithAsset = ({ pageId, asset, center }: ImageInsertion, cutout?: KpAsset): void => {
  const state = useEditorStore.getState();
  const layer = state.project.layers.find(item => item.id === state.activeLayerId);
  if (!layer?.visible || layer.locked || !state.project.pages.some(page => page.id === pageId)) return;
  runHistoryTransaction(() => {
    state.addAsset(asset);
    if (cutout) state.addAsset(cutout);
    state.addImage(pageId, cutout?.id ?? asset.id, center, cutout ? asset.id : undefined);
  });
};

export async function insertImportedImage(insertion: ImageInsertion, sessionId: number): Promise<void> {
  const { activeLayerId } = useEditorStore.getState();
  const { asset } = insertion;
  // Import must still succeed if decoding or background detection is unavailable.
  const cutout = asset.mimeType === 'image/png'
    ? await processBackground(asset, 'auto').catch(() => undefined) : undefined;
  const state = useEditorStore.getState();
  if (state.sessionId !== sessionId || state.activeLayerId !== activeLayerId) return;
  const fits = cutout && new Blob([JSON.stringify(state.project), JSON.stringify([asset, cutout])]).size
    < 64 * 1024 * 1024 - 1024;
  insertImageWithAsset(insertion, fits ? cutout : undefined);
}
