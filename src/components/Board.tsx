import { useRef, useState } from 'react';
import type { BoardObject, Room } from '../lib/types';
import { clamp01 } from '../lib/util';

const W = 1000; // 盤面の論理幅（SVG viewBox）。高さは背景画像の縦横比で決まる
const TYPE_ORDER = { waymark: 0, enemy: 1, player: 2 } as const;

interface Props {
  room: Room;
  objects: BoardObject[];
  selectedId: string | null;
  readOnly: boolean;
  remoteDragIds: Set<string>;
  onSelect(id: string | null): void;
  onMove(id: string, x: number, y: number): void;
  onMoveEnd(id: string): void;
  onImageError(): void;
}

/**
 * SVG盤面。viewBox で論理座標を固定し、画面サイズに合わせて縦横比を保ったまま拡大縮小する。
 * オブジェクト座標（0〜1）× 論理サイズ = 描画位置 なので、どの画面でも位置関係が一致する。
 */
export function Board(p: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; pointerId: number } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const H = p.room.bgWidth && p.room.bgHeight ? (W * p.room.bgHeight) / p.room.bgWidth : W;
  const unit = Math.min(W, H) / 1000;

  const toBoard = (clientX: number, clientY: number) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const m = svg.getScreenCTM();
    const r = m ? pt.matrixTransform(m.inverse()) : pt;
    return { x: r.x / W, y: r.y / H };
  };

  const onPiecePointerDown = (e: React.PointerEvent, o: BoardObject) => {
    e.stopPropagation();
    p.onSelect(o.id);
    if (p.readOnly || e.button !== 0) return;
    const pos = toBoard(e.clientX, e.clientY);
    drag.current = { id: o.id, dx: o.x - pos.x, dy: o.y - pos.y, pointerId: e.pointerId };
    svgRef.current?.setPointerCapture(e.pointerId);
    setDraggingId(o.id);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!p.objects.some((o) => o.id === d.id)) {
      // ドラッグ中に他の人に削除された
      drag.current = null;
      setDraggingId(null);
      return;
    }
    const pos = toBoard(e.clientX, e.clientY);
    p.onMove(d.id, clamp01(pos.x + d.dx), clamp01(pos.y + d.dy));
  };

  const endDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setDraggingId(null);
    p.onMoveEnd(d.id);
  };

  const sorted = [...p.objects].sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.z - b.z);

  return (
    <svg
      ref={svgRef}
      className={`board ${p.readOnly ? 'readonly' : ''}`}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={() => p.onSelect(null)}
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
        <image
          href={p.room.bgUrl}
          x={0}
          y={0}
          width={W}
          height={H}
          preserveAspectRatio="none"
          onError={p.onImageError}
        />
      ) : (
        <g pointerEvents="none">
          <rect x={0} y={0} width={W} height={H} fill="url(#grid)" />
          <line x1={W / 2} y1={0} x2={W / 2} y2={H} stroke="#ffffff22" strokeWidth={1.5} />
          <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="#ffffff22" strokeWidth={1.5} />
          <circle cx={W / 2} cy={H / 2} r={Math.min(W, H) * 0.42} fill="none" stroke="#ffffff1f" strokeWidth={2} />
        </g>
      )}
      <rect x={0} y={0} width={W} height={H} fill="none" stroke="#ffffff30" strokeWidth={2} pointerEvents="none" />

      {sorted.map((o) => (
        <g
          key={o.id}
          className={`piece ${draggingId === o.id ? 'dragging' : ''} ${p.remoteDragIds.has(o.id) ? 'remote' : ''}`}
          style={{ transform: `translate(${o.x * W}px, ${o.y * H}px)` }}
          onPointerDown={(e) => onPiecePointerDown(e, o)}
          data-id={o.id}
          data-label={o.label}
        >
          <Shape o={o} unit={unit} selected={p.selectedId === o.id} />
        </g>
      ))}
    </svg>
  );
}

function Shape({ o, unit, selected }: { o: BoardObject; unit: number; selected: boolean }) {
  if (o.type === 'waymark') {
    const r = 34 * unit * o.size;
    const isSquare = /^[0-9]$/.test(o.label);
    return (
      <>
        {selected && <SelectRing r={r * 1.35} />}
        {isSquare ? (
          <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={r * 0.12} fill={`${o.color}40`} stroke={o.color} strokeWidth={r * 0.14} />
        ) : (
          <circle r={r} fill={`${o.color}40`} stroke={o.color} strokeWidth={r * 0.14} />
        )}
        <Label text={o.label} size={r * 1.05} color={o.color} />
      </>
    );
  }
  if (o.type === 'enemy') {
    const r = 48 * unit * o.size;
    return (
      <>
        {selected && <SelectRing r={r * 1.2} />}
        <circle r={r} fill={o.color} fillOpacity={0.85} stroke="#000" strokeOpacity={0.6} strokeWidth={r * 0.08} />
        <circle r={r * 0.82} fill="none" stroke="#fff" strokeOpacity={0.5} strokeWidth={r * 0.05} />
        <Label text={o.label} size={fitSize(o.label, r)} />
      </>
    );
  }
  const r = 28 * unit * o.size;
  return (
    <>
      {selected && <SelectRing r={r * 1.3} />}
      <circle r={r} fill={o.color} stroke="#0b0d12" strokeWidth={r * 0.12} />
      <circle r={r * 0.88} fill="none" stroke="#ffffff" strokeOpacity={0.35} strokeWidth={r * 0.06} />
      <Label text={o.label} size={fitSize(o.label, r)} />
    </>
  );
}

/** 文字数に応じて円に収まるサイズにする */
function fitSize(text: string, r: number) {
  const len = [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0) || 1;
  return Math.min(r * 0.95, (r * 2.8) / len);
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

function SelectRing({ r }: { r: number }) {
  return <circle r={r} fill="none" stroke="#ffd84d" strokeWidth={Math.max(3, r * 0.1)} strokeDasharray={`${r * 0.35} ${r * 0.2}`} />;
}
