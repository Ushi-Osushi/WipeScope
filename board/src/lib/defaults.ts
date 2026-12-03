import type { AoeShape, BoardObject, ObjType } from './types';
import { shortId } from './util';

/** 色パレット */
export const PALETTE = [
  '#2f6fe0', '#5b9bf5', // 青
  '#2f9e5a', '#5cc985', // 緑
  '#d6453f', '#ec7a4f', '#c2417a', '#e0a23a', // 赤・橙・紫・黄
  '#8a5cd6', '#3fb5b5', '#7a8494', '#ffffff',
];

const BLUE = '#2f6fe0';
const GREEN = '#2f9e5a';
const RED = '#d6453f';

/** 初期駒（この順が「不足している駒」を補うときの優先順位） */
export const ROLES: { label: string; color: string }[] = [
  { label: 'MT', color: BLUE },
  { label: 'ST', color: BLUE },
  { label: 'H1', color: GREEN },
  { label: 'H2', color: GREEN },
  { label: 'D1', color: RED },
  { label: 'D2', color: RED },
  { label: 'D3', color: RED },
  { label: 'D4', color: RED },
];

/**
 * オブジェクトの種類（名前と並び）。「動かせるもの」「追加」「種類」の選択肢はすべてこれを使う
 */
export const KINDS: { type: ObjType; label: string; title: string }[] = [
  { type: 'player', label: 'プレイヤー', title: 'プレイヤーの駒（ペットを含む）' },
  { type: 'aoe', label: '範囲', title: '攻撃範囲や、設置した回復・軽減の範囲' },
  { type: 'enemy', label: '敵', title: 'BOSS・敵' },
  { type: 'waymark', label: 'マーカー', title: 'フィールドマーカー' },
  { type: 'drawing', label: '手書き・線', title: 'フリーハンドの線・テザー' },
];

export const TYPE_OPTIONS: { value: Exclude<ObjType, 'waymark'>; label: string }[] = KINDS
  .filter((k): k is (typeof KINDS)[number] & { type: Exclude<ObjType, 'waymark'> } => k.type !== 'waymark')
  .map((k) => ({ value: k.type, label: k.label }));

export const SHAPE_OPTIONS: { value: AoeShape; label: string }[] = [
  { value: 'circle', label: '円' },
  { value: 'donut', label: 'ドーナツ' },
  { value: 'fan', label: '扇' },
  { value: 'line', label: '直線' },
];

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

/** 全種類に共通する既定値 */
export function baseObject(partial: Partial<BoardObject> & Pick<BoardObject, 'type'>): BoardObject {
  return {
    id: shortId(),
    label: '',
    color: '#ffffff',
    x: 0.5,
    y: 0.5,
    size: 1,
    rotation: 0,
    z: 0,
    opacity: 1,
    w: 0.2,
    h: 0.2,
    props: {},
    locked: false,
    ...partial,
  };
}

export function defaultPlayers(): BoardObject[] {
  return ROLES.map((r, i) =>
    baseObject({ type: 'player', label: r.label, color: r.color, ...ringPosition(i, ROLES.length), z: i }),
  );
}

/** 盤面にまだない初期駒のうち、最も優先順位が高いもの */
export function firstMissingRole(objects: BoardObject[]) {
  const used = new Set(objects.filter((o) => o.type === 'player').map((o) => o.label));
  return ROLES.find((r) => !used.has(r.label)) ?? null;
}

/**
 * 種類を変更したときの既定値。
 * 位置・重なり順・IDはそのまま、種類ごとの見た目を初期設定に置き換える。
 * others には自分以外のオブジェクトを渡す（プレイヤーの不足判定に使う）。
 */
export function convertType(_obj: BoardObject, type: Exclude<ObjType, 'waymark'>, others: BoardObject[]): Partial<BoardObject> {
  const common = { type, size: 1, rotation: 0, opacity: 1, props: {} };
  switch (type) {
    case 'player': {
      const role = firstMissingRole(others);
      if (role) return { ...common, label: role.label, color: role.color };
      let n = 1;
      const used = new Set(others.map((o) => o.label));
      while (used.has(`P${n}`)) n++;
      return { ...common, label: `P${n}`, color: PALETTE[(n - 1) % PALETTE.length] };
    }
    case 'aoe':
      return { ...common, label: '', color: '#ff7a33', opacity: 0.5, w: 0.2, h: 0.2, props: { shape: 'circle', inner: 0.5, angle: 90, fanV: 2 } };
    case 'enemy':
      return { ...common, label: 'BOSS', color: '#7a2230' };
    case 'drawing':
      return { ...common, label: '', color: '#ffd84d', w: 0.1, h: 0.1, props: { paths: [], sw: 0.006 } };
  }
}

/**
 * 古い形式の扇（中心が根元・最大360度）は「円＋角度」と同じなので、円に置き換える（見た目は変わらない）。
 * 新しい扇は半円型（枠の下辺中央が根元・最大180度）で、props.fanV = 2 が付いている。
 */
export function migrateFan(o: BoardObject): BoardObject {
  if (o.type !== 'aoe' || o.props.shape !== 'fan' || o.props.fanV === 2) return o;
  return { ...o, props: { ...o.props, shape: 'circle', arc: Math.min(360, Math.max(1, o.props.angle ?? 90)) } };
}

/** 古いデータや欠けた項目を補う */
export function normalizeObject(o: Partial<BoardObject> & Pick<BoardObject, 'id' | 'type'>): BoardObject {
  const b = baseObject({ type: o.type });
  return migrateFan({ ...b, ...o, props: { ...(o.props ?? {}) } } as BoardObject);
}

export const MAX_OBJECTS = 200;
export const MAX_SNAPSHOTS = 50;
export const MAX_DRAW_POINTS = 4000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
