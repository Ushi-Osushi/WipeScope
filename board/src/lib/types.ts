/**
 * 盤面に置くオブジェクトの種類
 * player=プレイヤー / aoe=範囲 / enemy=敵 / drawing=手書き・線 / waymark=マーカー（画面上の名前は defaults.ts の KINDS）
 */
export type ObjType = 'player' | 'aoe' | 'enemy' | 'drawing' | 'waymark';
export type AoeShape = 'circle' | 'donut' | 'fan' | 'line';

/** 種類ごとの追加情報 */
export interface ObjProps {
  shape?: AoeShape; // 攻撃範囲の形
  inner?: number; // ドーナツの穴の大きさ（外径に対する比率 0〜1）
  angle?: number; // 扇の角度（1〜180度）
  bulge?: number; // 扇の弧の大きさ（0〜1。1＝円の一部のきれいな扇形、0＝平ら）
  arc?: number; // 円の角度（1〜360度、中心から開く。未指定は360＝円全体）
  fanV?: number; // 扇の形式。2 = 枠の下辺中央が根元（半円型）。古い形式（枠の中心が根元）は読み込み時に変換
  paths?: [number, number][][]; // フリーハンドの線。枠内の相対座標（0〜1）
  sw?: number; // フリーハンドの線の太さ（盤面幅に対する比率）
}

/**
 * 盤面オブジェクト。座標 x / y は盤面に対する相対値（0〜1）。
 * x=0.5, y=0.5 が盤面中央。
 * w / h（攻撃範囲・フリーハンドの枠の幅と高さ）は「盤面の幅」に対する比率。
 * 縦横とも幅基準にすることで、どの画面でも円は円のまま表示される。
 */
export interface BoardObject {
  id: string;
  type: ObjType;
  label: string;
  color: string; // #rrggbb
  x: number;
  y: number;
  size: number; // 大きさの倍率
  rotation: number; // 回転（度）。攻撃範囲・フリーハンドで使用
  z: number; // 重なり順
  opacity: number; // 不透明度 0〜1（画面上は「透過度」= 1 − opacity で表示）
  w: number;
  h: number;
  props: ObjProps;
  locked: boolean; // ロック中は選択のみ可能（移動・編集・削除不可）
}

export interface Room {
  id: string;
  name: string;
  bgUrl: string | null;
  bgWidth: number | null;
  bgHeight: number | null;
  title: string | null; // 表示中の保存データの名前
  createdAt: string;
}

export type RoomPatch = Partial<Pick<Room, 'name' | 'bgUrl' | 'bgWidth' | 'bgHeight' | 'title'>>;

export interface Participant {
  key: string; // タブごとの一意キー
  name: string;
}

/** 参加者間でやり取りする同期メッセージ */
export type SyncEvent =
  | { t: 'patch'; id: string; patch: Partial<BoardObject> }
  | { t: 'upsert'; objs: BoardObject[] }
  | { t: 'delete'; ids: string[] }
  | { t: 'replace'; objs: BoardObject[] }
  | { t: 'room'; patch: RoomPatch }
  | { t: 'reload' }; // 大きな変更（保存データの読み込み）後に、最新状態を読み直してもらう

export type ConnStatus = 'connecting' | 'online' | 'offline';

export interface ConnectHandlers {
  onEvent(e: SyncEvent): void;
  onPresence(list: Participant[]): void;
  onStatus(s: ConnStatus): void;
}

export interface Connection {
  send(e: SyncEvent): void;
  updateMe(name: string): void;
  close(): void;
}

/** 保存データ（背景画像＋オブジェクトの組） */
export interface SnapshotSummary {
  id: string;
  name: string;
  updatedAt: string;
  count: number; // オブジェクト数
  hasBg: boolean;
}
export interface Snapshot {
  id: string;
  name: string;
  bgUrl: string | null;
  bgWidth: number | null;
  bgHeight: number | null;
  objects: BoardObject[];
}
export type SnapshotData = Omit<Snapshot, 'id' | 'name'>;

/** 保存・同期の実装を差し替えられるようにするためのインターフェース */
export interface Backend {
  mode: 'supabase' | 'local';
  createRoom(id: string, name: string, objs: BoardObject[]): Promise<void>;
  loadRoom(id: string): Promise<{ room: Room; objects: BoardObject[] } | null>;
  updateRoom(id: string, patch: RoomPatch): Promise<void>;
  upsertObjects(roomId: string, objs: BoardObject[]): Promise<void>;
  deleteObjects(roomId: string, ids: string[]): Promise<void>;
  replaceObjects(roomId: string, objs: BoardObject[]): Promise<void>;
  uploadBackground(roomId: string, file: File): Promise<string>;
  connect(roomId: string, me: Participant, h: ConnectHandlers): Connection;
  listSnapshots(roomId: string): Promise<SnapshotSummary[]>;
  saveSnapshot(roomId: string, name: string, data: SnapshotData): Promise<void>; // 同名は上書き
  getSnapshot(roomId: string, id: string): Promise<Snapshot | null>;
  deleteSnapshot(roomId: string, id: string): Promise<void>;
}
