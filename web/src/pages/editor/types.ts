import type { Media } from '../../api/types';
import type { MediaMeta } from '../../lib/rules';

/** Elemento multimedia en el editor: subiendo, subido o con error. */
export type EditorItem = {
  key: string;
  status: 'uploading' | 'done' | 'error';
  progress: number;
  name: string;
  previewUrl: string | null;
  meta: MediaMeta;
  media: Media | null;
  error: string | null;
};

let seq = 0;
export const newItemKey = () => `item-${Date.now()}-${++seq}`;

export function itemFromMedia(media: Media): EditorItem {
  return {
    key: newItemKey(),
    status: 'done',
    progress: 100,
    name: media.url?.split('/').pop() ?? media.id,
    previewUrl: media.url,
    meta: media,
    media,
    error: null,
  };
}
