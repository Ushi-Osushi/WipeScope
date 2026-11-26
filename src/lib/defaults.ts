import type { BoardObject } from './types';
import { shortId } from './util';

/** 駒の色パレット（ロール色を意識した並び） */
export const PALETTE = [
  '#2f6fe0', '#5b9bf5', // タンク系（青）
  '#2f9e5a', '#5cc985', // ヒーラー系（緑）
  '#d6453f', '#ec7a4f', '#c2417a', '#e0a23a', // DPS系（赤・橙・紫・黄）
  '#8a5cd6', '#3fb5b5', '#7a8494', '#222831',
];

export const PLAYER_COLORS = ['#2f6fe0', '#5b9bf5', '#2f9e5a', '#5cc985', '#d6453f', '#ec7a4f', '#c2417a', '#e0a23a'];

/** フィールドマーカー（A〜D は丸、1〜4 は四角で描画） */
export const WAYMARKS: { label: string; color: string }[] = [
  { label: 'A', color: '#e05252' },
  { label: 'B', color: '#e8c547' },
  { label: 'C', color: '#4aa3e0' },
  { label: 'D', color: '#b06ee0' },
  { label: '1', color: '#e05252' },
  { label: '2', color: '#e8c547' },
  { label: '3', color: '#4aa3e0' },
  { label: '4', color: '#b06ee0' },
];

/** i 番目（0始まり）の駒の初期位置：中央を囲む円周上、12時から時計回り */
export function ringPosition(i: number, n: number, radius = 0.18) {
  const a = (i / n) * Math.PI * 2 - Math.PI / 2;
  return { x: 0.5 + Math.cos(a) * radius, y: 0.5 + Math.sin(a) * radius };
}

export function defaultPlayers(): BoardObject[] {
  return Array.from({ length: 8 }, (_, i) => ({
    id: shortId(),
    type: 'player' as const,
    label: `P${i + 1}`,
    color: PLAYER_COLORS[i],
    ...ringPosition(i, 8),
    size: 1,
    rotation: 0,
    z: i,
  }));
}

export const MAX_OBJECTS = 200;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
