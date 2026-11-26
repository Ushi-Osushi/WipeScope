/** 盤面に置くオブジェクトの種類。将来ここに 'text' 'aoe' などを追加する想定 */
export type ObjType = 'player' | 'waymark' | 'enemy';

/**
 * 盤面オブジェクト。座標 x / y は盤面に対する相対値（0〜1）。
 * x=0.5, y=0.5 が盤面中央。
 */
export interface BoardObject {
  id: string;
  type: ObjType;
  label: string;
  color: string; // #rrggbb
  x: number;
  y: number;
  size: number; // 標準サイズに対する倍率
  rotation: number; // 度（MVPでは未使用・将来用）
  z: number; // 重なり順
}

export interface Room {
  id: string;
  name: string;
  bgUrl: string | null;
  bgWidth: number | null;
  bgHeight: number | null;
  createdAt: string;
}

export type RoomPatch = Partial<Pick<Room, 'name' | 'bgUrl' | 'bgWidth' | 'bgHeight'>>;

export interface Participant {
  key: string; // タブごとの一意キー
  name: string;
}

/** 参加者間でやり取りする同期メッセージ */
export type SyncEvent =
  | { t: 'move'; id: string; x: number; y: number }
  | { t: 'upsert'; objs: BoardObject[] }
  | { t: 'delete'; ids: string[] }
  | { t: 'replace'; objs: BoardObject[] }
  | { t: 'room'; patch: RoomPatch };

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
}
