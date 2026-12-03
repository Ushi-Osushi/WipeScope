import { useEffect, useRef, useState } from 'react';
import type { BoardObject, ObjType, Room } from '../lib/types';
import { clamp01 } from '../lib/util';

export const W = 1000; // 盤面の論理幅（SVG viewBox）。高さは背景画像の縦横比で決まる
const TYPE_ORDER = { waymark: 0, aoe: 1, drawing: 2, enemy: 3, player: 4 } as const;
const MIN_BOX = 6; // 拡大縮小の最小サイズ（論理単位）

/** 盤面の論理サイズ */
export function boardSize(room: Room) {
  const H = room.bgWidth && room.bgHeight ? (W * room.bgHeight) / room.bgWidth : W;
  return { W, H };
}

/** 攻撃範囲・フリーハンドは枠（拡大縮小・回転ハンドル）で操作する */
export const isBoxType = (o: BoardObject) => o.type === 'aoe' || o.type === 'drawing';

type Pt = [number, number];
/**
 * 拡大縮小の基準
 * center = 中心を固定（円・ドーナツ）／ apex = 扇の根元（下辺中央）を固定／ edge = つかんだ辺の反対側を固定
 */
type ResizeMode = 'center' | 'apex' | 'edge';
function resizeMode(o: BoardObject): ResizeMode {
  if (o.type !== 'aoe') return 'edge';
  const shape = o.props.shape ?? 'circle';
  if (shape === 'fan') return 'apex';
  if (shape === 'circle' || shape === 'donut') return 'center';
  return 'edge';
}
type Drag =
  | { kind: 'move'; id: string; pid: number; dx: number; dy: number }
  | { kind: 'resize'; id: string; pid: number; hx: number; hy: number; cx: number; cy: number; bw: number; bh: number; rot: number; size: number; mode: ResizeMode }
  | { kind: 'rotate'; id: string; pid: number; cx: number; cy: number; apex: { x: number; y: number; d: number } | null }
  | { kind: 'draw'; pid: number };

interface Props {
  room: Room;
  objects: BoardObject[];
  selectedId: string | null;
  readOnly: boolean;
  /** 種類ごとに動かせるか。動かせない種類はクリックも素通りする（下にある駒をつかめる） */
  movable: Record<ObjType, boolean>;
  remoteDragIds: Set<string>;
  /** フリーハンド描画中なら線の色と太さ。null なら通常操作 */
  drawMode: { color: string; sw: number; opacity: number } | null;
  draftStrokes: Pt[][];
  onDraftStroke(stroke: Pt[]): void;
  onSelect(id: string | null): void;
  onLive(id: string, patch: Partial<BoardObject>): void;
  onLiveEnd(id: string): void;
  onImageError(): void;
}

/**
 * SVG盤面。viewBox で論理座標を固定し、画面サイズに合わせて縦横比を保ったまま拡大縮小する。
 * オブジェクト座標（0〜1）× 論理サイズ = 描画位置 なので、どの画面でも位置関係が一致する。
 */
export function Board(p: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [stroke, setStroke] = useState<Pt[] | null>(null);
  const [ppu, setPpu] = useState(1); // 画面上の1論理単位あたりのピクセル数

  const { H } = boardSize(p.room);
  const unit = Math.min(W, H) / 1000;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const update = () => setPpu(svg.getScreenCTM()?.a || 1);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(svg);
    return () => ro.disconnect();
  }, [H]);

  const toBoard = (clientX: number, clientY: number) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const m = svg.getScreenCTM();
    const r = m ? pt.matrixTransform(m.inverse()) : pt;
    return { x: r.x, y: r.y }; // 論理単位
  };

  const capture = (e: React.PointerEvent) => svgRef.current?.setPointerCapture(e.pointerId);

  const startMove = (e: React.PointerEvent, o: BoardObject) => {
    e.stopPropagation();
    p.onSelect(o.id);
    if (p.readOnly || o.locked || !p.movable[o.type] || e.button !== 0) return; // ロック中は選択のみ
    const pos = toBoard(e.clientX, e.clientY);
    drag.current = { kind: 'move', id: o.id, pid: e.pointerId, dx: o.x * W - pos.x, dy: o.y * H - pos.y };
    capture(e);
    setActiveId(o.id);
  };

  const startResize = (e: React.PointerEvent, o: BoardObject, hx: number, hy: number) => {
    e.stopPropagation();
    if (p.readOnly || o.locked || !p.movable[o.type] || e.button !== 0) return;
    drag.current = {
      kind: 'resize', id: o.id, pid: e.pointerId, hx, hy,
      cx: o.x * W, cy: o.y * H, bw: o.w * o.size * W, bh: o.h * o.size * W, rot: o.rotation, size: o.size,
      mode: resizeMode(o),
    };
    capture(e);
    setActiveId(o.id);
  };

  const startRotate = (e: React.PointerEvent, o: BoardObject) => {
    e.stopPropagation();
    if (p.readOnly || o.locked || !p.movable[o.type] || e.button !== 0) return;
    // 扇は根元を中心に回す（根元の位置がずれないように）
    const ap = isFan(o) ? fanApex(o, H) : null;
    drag.current = {
      kind: 'rotate', id: o.id, pid: e.pointerId,
      cx: ap ? ap.x : o.x * W, cy: ap ? ap.y : o.y * H,
      apex: ap ? { x: ap.x, y: ap.y, d: (o.h * o.size * W) / 2 } : null,
    };
    capture(e);
    setActiveId(o.id);
  };

  const startDraw = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const pos = toBoard(e.clientX, e.clientY);
    drag.current = { kind: 'draw', pid: e.pointerId };
    capture(e);
    setStroke([[pos.x, pos.y]]);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pid !== e.pointerId) return;
    const pos = toBoard(e.clientX, e.clientY);

    if (d.kind === 'draw') {
      setStroke((s) => {
        if (!s) return s;
        const [lx, ly] = s[s.length - 1];
        if (Math.hypot(pos.x - lx, pos.y - ly) < 2) return s; // 細かすぎる点は間引く
        return [...s, [pos.x, pos.y]];
      });
      return;
    }
    const o = p.objects.find((x) => x.id === d.id);
    if (!o) {
      // 操作中に他の人に削除された
      drag.current = null;
      setActiveId(null);
      return;
    }
    if (d.kind === 'move') {
      p.onLive(d.id, { x: clamp01((pos.x + d.dx) / W), y: clamp01((pos.y + d.dy) / H) });
    } else if (d.kind === 'rotate') {
      let deg = (Math.atan2(pos.y - d.cy, pos.x - d.cx) * 180) / Math.PI + 90;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15; // Shift で15度刻み
      const rotation = ((Math.round(deg) % 360) + 360) % 360;
      if (d.apex) {
        // 根元を固定したまま、枠の中心を回転後の位置へ動かす
        const rad = (rotation * Math.PI) / 180;
        p.onLive(d.id, {
          rotation,
          x: clamp01((d.apex.x + d.apex.d * Math.sin(rad)) / W),
          y: clamp01((d.apex.y - d.apex.d * Math.cos(rad)) / H),
        });
      } else p.onLive(d.id, { rotation });
    } else {
      // 回転を考慮して、つかんだ辺の反対側を固定したまま伸縮する
      const rad = (d.rot * Math.PI) / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const vx = pos.x - d.cx, vy = pos.y - d.cy;
      const lx = vx * cos + vy * sin; // 枠のローカル座標
      const ly = -vx * sin + vy * cos;
      if (d.mode === 'apex') {
        // 扇：上の□で長さ（根元は固定）、左右の□で開く角度を変える。形はゆがまない
        const L = d.hy ? Math.max(MIN_BOX, d.bh / 2 - ly) : d.bh;
        const props = d.hx ? { ...o.props, angle: solveFanAngle(Math.max(1, Math.abs(lx)), L, o.props.bulge ?? 1) } : o.props;
        const ncy = d.bh / 2 - L / 2; // 根元（下辺中央）の位置を保つ
        const cx = d.cx - ncy * sin;
        const cy = d.cy + ncy * cos;
        const next = { ...o, h: L / (W * d.size), props };
        p.onLive(d.id, {
          x: clamp01(cx / W), y: clamp01(cy / H),
          h: next.h, w: fanGeom(next).hw * 2 / (W * d.size), props,
        });
        return;
      }
      const ax = (-d.hx * d.bw) / 2, ay = (-d.hy * d.bh) / 2; // 固定する点（edge のとき）
      let bw = d.bw, bh = d.bh;
      if (d.mode === 'edge') {
        if (d.hx) bw = Math.max(MIN_BOX, (lx - ax) * d.hx);
        if (d.hy) bh = Math.max(MIN_BOX, (ly - ay) * d.hy);
      } else {
        // 中心線に対して左右対称に伸縮
        if (d.hx) bw = Math.max(MIN_BOX, Math.abs(lx) * 2);
        if (d.hy) bh = Math.max(MIN_BOX, Math.abs(ly) * 2);
      }
      if (e.shiftKey && d.hx && d.hy) {
        // Shift で縦横比を維持
        const k = Math.max(bw / d.bw, bh / d.bh);
        bw = d.bw * k;
        bh = d.bh * k;
      }
      let ncx = 0, ncy = 0; // 新しい枠の中心（ローカル座標）
      if (d.mode === 'edge') {
        ncx = d.hx ? ax + (d.hx * bw) / 2 : 0;
        ncy = d.hy ? ay + (d.hy * bh) / 2 : 0;
      }
      const cx = d.cx + ncx * cos - ncy * sin;
      const cy = d.cy + ncx * sin + ncy * cos;
      p.onLive(d.id, {
        x: clamp01(cx / W), y: clamp01(cy / H),
        w: bw / (W * d.size), h: bh / (W * d.size),
      });
    }
  };

  const endDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pid !== e.pointerId) return;
    drag.current = null;
    if (d.kind === 'draw') {
      if (stroke && stroke.length > 0) p.onDraftStroke(stroke.length === 1 ? [stroke[0], [stroke[0][0] + 0.5, stroke[0][1]]] : stroke);
      setStroke(null);
      return;
    }
    setActiveId(null);
    p.onLiveEnd(d.id);
  };

  const sorted = [...p.objects].sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.z - b.z);
  const selected = p.objects.find((o) => o.id === p.selectedId);

  return (
    <svg
      ref={svgRef}
      className={`board ${p.readOnly ? 'readonly' : ''} ${p.drawMode ? 'drawing-mode' : ''}`}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={() => !p.drawMode && p.onSelect(null)}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      role="application"
      aria-label="盤面"
    >
      <defs>
        <pattern id="grid" width={W / 20} height={W / 20} patternUnits="userSpaceOnUse">
          <path d={`M ${W / 20} 0 L 0 0 0 ${W / 20}`} fill="none" stroke="#ffffff10" strokeWidth={1} />
        </pattern>
      </defs>
      <rect x={0} y={0} width={W} height={H} fill="#1a1e26" />
      {p.room.bgUrl ? (
        <image href={p.room.bgUrl} x={0} y={0} width={W} height={H} preserveAspectRatio="none" onError={p.onImageError} />
      ) : (
        <g pointerEvents="none">
          <rect x={0} y={0} width={W} height={H} fill="url(#grid)" />
          <line x1={W / 2} y1={0} x2={W / 2} y2={H} stroke="#ffffff22" strokeWidth={1.5} />
          <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="#ffffff22" strokeWidth={1.5} />
          <circle cx={W / 2} cy={H / 2} r={Math.min(W, H) * 0.42} fill="none" stroke="#ffffff1f" strokeWidth={2} />
        </g>
      )}
      <rect x={0} y={0} width={W} height={H} fill="none" stroke="#ffffff30" strokeWidth={2} pointerEvents="none" />

      {sorted.map((o) => {
        const rot = isBoxType(o) ? ` rotate(${o.rotation}deg)` : '';
        return (
          <g
            key={o.id}
            className={`piece ${activeId === o.id ? 'dragging' : ''} ${p.remoteDragIds.has(o.id) ? 'remote' : ''} ${o.locked ? 'locked' : ''}`}
            style={{ transform: `translate(${o.x * W}px, ${o.y * H}px)${rot}`, pointerEvents: p.movable[o.type] ? undefined : 'none' }}
            opacity={o.opacity}
            onPointerDown={(e) => startMove(e, o)}
            data-id={o.id}
            data-label={o.label}
            data-type={o.type}
          >
            <Shape o={o} unit={unit} selected={p.selectedId === o.id && !isBoxType(o)} />
          </g>
        );
      })}

      {/* 選択中の攻撃範囲・フリーハンドの枠とハンドル */}
      {selected && isBoxType(selected) && !p.drawMode && (
        <BoxHandles
          o={selected}
          H={H}
          ppu={ppu}
          readOnly={p.readOnly || selected.locked || !p.movable[selected.type]}
          onResize={(e, hx, hy) => startResize(e, selected, hx, hy)}
          onRotate={(e) => startRotate(e, selected)}
        />
      )}

      {/* フリーハンド描画中：盤面全体で描けるようにする */}
      {p.drawMode && (
        <g opacity={p.drawMode.opacity}>
          {[...p.draftStrokes, ...(stroke ? [stroke] : [])].map((s, i) => (
            <path
              key={i}
              d={toPath(s)}
              fill="none"
              stroke={p.drawMode!.color}
              strokeWidth={p.drawMode!.sw * W}
              strokeLinecap="round"
              strokeLinejoin="round"
              pointerEvents="none"
            />
          ))}
          <rect x={0} y={0} width={W} height={H} fill="transparent" onPointerDown={startDraw} className="draw-surface" />
        </g>
      )}
    </svg>
  );
}

const isFan = (o: BoardObject) => o.type === 'aoe' && o.props.shape === 'fan';

/**
 * 扇の形（論理単位）。
 *   L = 長さ（根元〜先端）＝枠の高さ、θ = 開く角度（1〜180度）、k = 弧の大きさ（0〜1）
 *   根元から角度 θ で2本の直線をのばし、その先を弧でつなぐ。
 *   k = 1 で円の一部（きれいな扇形）、k = 0 で弧が平らになり三角形になる。
 *   弧は常に真円の一部なので、どれだけ伸ばしても形はゆがまない。
 */
export function fanGeom(o: BoardObject) {
  const L = o.h * o.size * W;
  const half = (Math.min(180, Math.max(1, o.props.angle ?? 90)) * Math.PI) / 360;
  const k = Math.min(1, Math.max(0, o.props.bulge ?? 1));
  const cos = Math.cos(half);
  const s = L / Math.max(0.1, cos + k * (1 - cos)); // 直線部分の長さ
  const hw = s * Math.sin(half); // 弧の両端の横位置（枠の幅の半分）
  const c = k * s * (1 - cos); // 弧のふくらみ（弦から先端まで）
  return { L, hw, c };
}

/** 扇の横幅（半分）から角度を逆算する */
function solveFanAngle(hwTarget: number, L: number, k: number) {
  const hwOf = (deg: number) => {
    const half = (deg * Math.PI) / 360, cos = Math.cos(half);
    return (L / Math.max(0.1, cos + k * (1 - cos))) * Math.sin(half);
  };
  if (hwTarget >= hwOf(180)) return 180;
  let lo = 1, hi = 180;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (hwOf(mid) < hwTarget) lo = mid;
    else hi = mid;
  }
  return Math.max(1, Math.round(lo));
}

function fanPath(o: BoardObject) {
  const { L, hw, c } = fanGeom(o);
  const apexY = L / 2, chordY = -L / 2 + c;
  if (c < 0.5) return `M 0 ${apexY} L ${-hw} ${chordY} L ${hw} ${chordY} Z`;
  const r = (hw * hw + c * c) / (2 * c); // 弦の両端と先端を通る円の半径
  return `M 0 ${apexY} L ${-hw} ${chordY} A ${r} ${r} 0 ${c > hw ? 1 : 0} 1 ${hw} ${chordY} Z`;
}

/** 扇の根元（枠の下辺中央）の盤面上の位置 */
function fanApex(o: BoardObject, H: number) {
  const d = (o.h * o.size * W) / 2;
  const rad = (o.rotation * Math.PI) / 180;
  return { x: o.x * W - d * Math.sin(rad), y: o.y * H + d * Math.cos(rad) };
}

/** 向きを変えるときの変更内容。扇は根元を固定したまま回す */
export function rotatePatch(o: BoardObject, rotation: number, H: number): Partial<BoardObject> {
  if (!isFan(o)) return { rotation };
  const ap = fanApex(o, H);
  const d = (o.h * o.size * W) / 2;
  const rad = (rotation * Math.PI) / 180;
  return { rotation, x: clamp01((ap.x + d * Math.sin(rad)) / W), y: clamp01((ap.y - d * Math.cos(rad)) / H) };
}

function toPath(pts: Pt[]) {
  return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
}

function ellipsePath(a: number, b: number) {
  return `M ${-a} 0 A ${a} ${b} 0 1 0 ${a} 0 A ${a} ${b} 0 1 0 ${-a} 0 Z`;
}

function BoxHandles(p: {
  o: BoardObject; H: number; ppu: number; readOnly: boolean;
  onResize(e: React.PointerEvent, hx: number, hy: number): void;
  onRotate(e: React.PointerEvent): void;
}) {
  const { o } = p;
  const bh = o.h * o.size * W;
  const bw = isFan(o) ? fanGeom(o).hw * 2 : o.w * o.size * W; // 扇の幅は角度と長さから決まる
  const hs = 11 / p.ppu; // ハンドルは画面上で常に同じ大きさ
  const sw = 1.5 / p.ppu;
  const rotY = -bh / 2 - 26 / p.ppu;
  const handles: [number, number, string][] = [
    [-1, -1, 'nwse'], [0, -1, 'ns'], [1, -1, 'nesw'], [1, 0, 'ew'],
    [1, 1, 'nwse'], [0, 1, 'ns'], [-1, 1, 'nesw'], [-1, 0, 'ew'],
  ].filter(([, hy]) => !(isFan(o) && hy === 1)) as [number, number, string][]; // 扇は根元側（下辺）のハンドルを出さない
  return (
    <g className="box-handles" style={{ transform: `translate(${o.x * W}px, ${o.y * p.H}px) rotate(${o.rotation}deg)` }}>
      <rect
        x={-bw / 2} y={-bh / 2} width={bw} height={bh}
        fill="none" stroke="#ffd84d" strokeWidth={sw} strokeDasharray={`${6 / p.ppu} ${4 / p.ppu}`}
        pointerEvents="none"
      />
      {o.type === 'aoe' && (o.props.shape ?? 'circle') === 'circle' && (o.props.arc ?? 360) < 360 && (
        // 角度付きの円：円全体をうっすら表示
        <ellipse rx={bw / 2} ry={bh / 2} fill="none" stroke="#ffd84d" strokeOpacity={0.35} strokeWidth={sw} strokeDasharray={`${3 / p.ppu} ${4 / p.ppu}`} pointerEvents="none" />
      )}
      {isFan(o) && (
        // 扇は枠の下辺中央が根元。根元に印を付ける
        <>
          <circle cx={0} cy={bh / 2} r={4 / p.ppu} fill="#ffd84d" stroke="#000" strokeWidth={sw} pointerEvents="none" />
        </>
      )}
      {!p.readOnly && (
        <>
          <line x1={0} y1={-bh / 2} x2={0} y2={rotY} stroke="#ffd84d" strokeWidth={sw} pointerEvents="none" />
          <circle
            cx={0} cy={rotY} r={hs * 0.6} fill="#ffd84d" stroke="#000" strokeWidth={sw}
            className="h-rotate" onPointerDown={p.onRotate}
          >
            <title>ドラッグで回転（Shiftで15度刻み）</title>
          </circle>
          {handles.map(([hx, hy, cur]) => (
            <rect
              key={`${hx},${hy}`}
              x={(hx * bw) / 2 - hs / 2} y={(hy * bh) / 2 - hs / 2} width={hs} height={hs}
              fill="#fff" stroke="#000" strokeWidth={sw}
              style={{ cursor: `${cur}-resize` }}
              data-handle={`${hx},${hy}`}
              onPointerDown={(e) => p.onResize(e, hx, hy)}
            >
              <title>ドラッグで拡大縮小（角はShiftで縦横比を維持）</title>
            </rect>
          ))}
        </>
      )}
    </g>
  );
}

function Shape({ o, unit, selected }: { o: BoardObject; unit: number; selected: boolean }) {
  if (o.type === 'aoe') return <AoeShape o={o} />;
  if (o.type === 'drawing') return <DrawingShape o={o} unit={unit} />;
  const ringR = (o.type === 'waymark' ? 34 * 1.35 : o.type === 'enemy' ? 48 * 1.2 : 28 * 1.3) * unit * o.size;
  return (
    <>
      <PieceShape o={o} unit={unit} />
      {selected && <SelectRing r={ringR} locked={o.locked} />}
      {selected && o.locked && <LockBadge x={ringR * 0.75} y={-ringR * 0.75} size={ringR * 0.5} rotation={0} />}
    </>
  );
}

function PieceShape({ o, unit }: { o: BoardObject; unit: number }) {
  if (o.type === 'waymark') {
    const r = 34 * unit * o.size;
    const isSquare = /^[0-9]$/.test(o.label);
    return (
      <>
        {isSquare ? (
          <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={r * 0.12} fill={`${o.color}40`} stroke={o.color} strokeWidth={r * 0.14} />
        ) : (
          <circle r={r} fill={`${o.color}40`} stroke={o.color} strokeWidth={r * 0.14} />
        )}
        <WaymarkLabel id={o.id} text={o.label} size={r * 1.05} color={o.color} />
      </>
    );
  }
  if (o.type === 'enemy') {
    const r = 48 * unit * o.size;
    return (
      <>
        <circle r={r} fill={o.color} fillOpacity={0.85} stroke="#000" strokeOpacity={0.6} strokeWidth={r * 0.08} />
        <circle r={r * 0.82} fill="none" stroke="#fff" strokeOpacity={0.5} strokeWidth={r * 0.05} />
        <Label text={o.label} size={fitSize(o.label, r)} />
      </>
    );
  }
  const r = 28 * unit * o.size;
  return (
    <>
      <circle r={r} fill={o.color} stroke="#0b0d12" strokeWidth={r * 0.12} />
      <circle r={r * 0.88} fill="none" stroke="#ffffff" strokeOpacity={0.35} strokeWidth={r * 0.06} />
      <Label text={o.label} size={fitSize(o.label, r)} />
    </>
  );
}

function AoeShape({ o }: { o: BoardObject }) {
  const a = (o.w * o.size * W) / 2; // 横半径
  const b = (o.h * o.size * W) / 2; // 縦半径
  const shape = o.props.shape ?? 'circle';
  const common = { fill: o.color, stroke: o.color, strokeWidth: 2 };
  let el: JSX.Element;
  if (shape === 'donut') {
    const k = Math.min(0.95, Math.max(0.05, o.props.inner ?? 0.5));
    el = <path d={`${ellipsePath(a, b)} ${ellipsePath(a * k, b * k)}`} fillRule="evenodd" {...common} />;
  } else if (shape === 'fan') {
    el = <path d={fanPath(o)} strokeLinejoin="round" {...common} />;
  } else if (shape === 'line') {
    el = <rect x={-a} y={-b} width={a * 2} height={b * 2} {...common} />;
  } else {
    // 円：角度を指定すると中心から上向きに開く扇形（360度で円全体）
    const arc = Math.min(360, Math.max(1, o.props.arc ?? 360));
    if (arc >= 360) el = <ellipse rx={a} ry={b} {...common} />;
    else {
      const t1 = ((-90 - arc / 2) * Math.PI) / 180;
      const t2 = ((-90 + arc / 2) * Math.PI) / 180;
      const x1 = a * Math.cos(t1), y1 = b * Math.sin(t1);
      const x2 = a * Math.cos(t2), y2 = b * Math.sin(t2);
      el = <path d={`M 0 0 L ${x1} ${y1} A ${a} ${b} 0 ${arc > 180 ? 1 : 0} 1 ${x2} ${y2} Z`} strokeLinejoin="round" {...common} />;
    }
  }
  return (
    <>
      {el}
      {o.label && <Label text={o.label} size={Math.max(14, Math.min(40, Math.min(a, b) * 0.35))} />}
    </>
  );
}

function DrawingShape({ o, unit }: { o: BoardObject; unit: number }) {
  const paths = o.props.paths ?? [];
  const bw = o.w * o.size * W, bh = o.h * o.size * W;
  if (paths.length === 0) {
    // 描画前の目印
    const r = 26 * unit;
    return (
      <>
        <circle r={r} fill="#00000066" stroke={o.color} strokeWidth={2} strokeDasharray="5 4" />
        <Label text="✎" size={r} color={o.color} />
      </>
    );
  }
  const sw = (o.props.sw ?? 0.006) * W * o.size;
  return (
    <>
      <rect x={-bw / 2} y={-bh / 2} width={bw} height={bh} fill="transparent" />
      {paths.map((s, i) => (
        <path
          key={i}
          d={toPath(s.map(([x, y]) => [(x - 0.5) * bw, (y - 0.5) * bh]))}
          fill="none"
          stroke={o.color}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </>
  );
}

/** 文字数に応じて円に収まるサイズにする */
function fitSize(text: string, r: number) {
  const len = [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0) || 1;
  return Math.min(r * 0.95, (r * 2.4) / len);
}

function Label({ text, size, color = '#fff' }: { text: string; size: number; color?: string }) {
  return (
    <text
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={size}
      fontWeight={700}
      fill={color}
      stroke="#000"
      strokeOpacity={0.75}
      strokeWidth={size * 0.12}
      paintOrder="stroke"
      pointerEvents="none"
      style={{ userSelect: 'none' }}
    >
      {text}
    </text>
  );
}

function SelectRing({ r, locked }: { r: number; locked: boolean }) {
  return (
    <circle r={r} fill="none" stroke={locked ? '#9aa1ad' : '#ffd84d'} strokeWidth={Math.max(3, r * 0.1)}
      strokeDasharray={`${r * 0.35} ${r * 0.2}`} pointerEvents="none" />
  );
}

/** ロック中の目印 */
function LockBadge({ x, y, size, rotation }: { x: number; y: number; size: number; rotation: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotation})`} pointerEvents="none">
      <circle r={size * 0.75} fill="#20242d" stroke="#9aa1ad" strokeWidth={size * 0.08} />
      <text textAnchor="middle" dominantBaseline="central" fontSize={size * 0.8}>🔒</text>
    </g>
  );
}

/** フィールドマーカーの文字：白文字＋マーカー色の縁取り＋全方向に同じ色の光彩 */
function WaymarkLabel({ id, text, size, color }: { id: string; text: string; size: number; color: string }) {
  const fid = `wm-glow-${id}`;
  return (
    <>
      <defs>
        <filter id={fid} x="-50%" y="-50%" width="200%" height="200%">
          <feDropShadow dx={0} dy={0} stdDeviation={size * 0.08} floodColor={color} floodOpacity={1} />
          <feDropShadow dx={0} dy={0} stdDeviation={size * 0.16} floodColor={color} floodOpacity={0.9} />
        </filter>
      </defs>
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={size}
        fontWeight={800}
        fill="#ffffff"
        stroke={color}
        strokeWidth={size * 0.09}
        strokeLinejoin="round"
        paintOrder="stroke"
        filter={`url(#${fid})`}
        pointerEvents="none"
        style={{ userSelect: 'none' }}
      >
        {text}
      </text>
    </>
  );
}
