import { useRef } from "react";
import type { JSX, KeyboardEvent, PointerEvent } from "react";
import {
  clampDocumentPoint,
  isValidDocumentQuad,
  type DocumentPoint,
  type DocumentQuad,
  type DocumentScannerSource,
} from "./documentScanner.utils";

const CORNER_LABELS = [
  "Coin supérieur gauche",
  "Coin supérieur droit",
  "Coin inférieur droit",
  "Coin inférieur gauche",
] as const;

type DocumentCropperProps = {
  source: DocumentScannerSource;
  quad: DocumentQuad;
  disabled?: boolean;
  onChange: (quad: DocumentQuad) => void;
};

function replacePoint(quad: DocumentQuad, index: number, point: DocumentPoint): DocumentQuad {
  const next = quad.map((current, currentIndex) => (currentIndex === index ? point : current));
  return [next[0]!, next[1]!, next[2]!, next[3]!];
}

export default function DocumentCropper({
  source,
  quad,
  disabled = false,
  onChange,
}: DocumentCropperProps): JSX.Element {
  const svgRef = useRef<SVGSVGElement>(null);
  const activeCorner = useRef<number | null>(null);
  const handleRadius = Math.max(10, Math.min(source.width, source.height) * 0.022);
  const lineWidth = Math.max(3, Math.min(source.width, source.height) * 0.006);
  const valid = isValidDocumentQuad(quad, source.width, source.height);

  function pointFromPointer(event: PointerEvent<SVGElement>): DocumentPoint | null {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const local = point.matrixTransform(matrix.inverse());
    return clampDocumentPoint(local, source.width, source.height);
  }

  function moveCorner(index: number, point: DocumentPoint): void {
    onChange(replacePoint(quad, index, point));
  }

  function onPointerDown(event: PointerEvent<SVGCircleElement>, index: number): void {
    if (disabled) return;
    activeCorner.current = index;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointFromPointer(event);
    if (point) moveCorner(index, point);
  }

  function onPointerMove(event: PointerEvent<SVGCircleElement>, index: number): void {
    if (disabled || activeCorner.current !== index) return;
    const point = pointFromPointer(event);
    if (point) moveCorner(index, point);
  }

  function stopPointer(event: PointerEvent<SVGCircleElement>): void {
    activeCorner.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function onHandleKeyDown(event: KeyboardEvent<SVGCircleElement>, index: number): void {
    if (disabled) return;
    const step = event.shiftKey ? 12 : 3;
    const point = quad[index];
    if (!point) return;
    let next = point;
    if (event.key === "ArrowLeft") next = { ...point, x: point.x - step };
    else if (event.key === "ArrowRight") next = { ...point, x: point.x + step };
    else if (event.key === "ArrowUp") next = { ...point, y: point.y - step };
    else if (event.key === "ArrowDown") next = { ...point, y: point.y + step };
    else return;
    event.preventDefault();
    moveCorner(index, clampDocumentPoint(next, source.width, source.height));
  }

  const polygonPoints = quad.map((point) => `${point.x},${point.y}`).join(" ");
  const maskPath = `M0 0H${source.width}V${source.height}H0Z M${polygonPoints}Z`;

  return (
    <div className={`document-cropper${valid ? "" : " is-invalid"}`}>
      <svg
        ref={svgRef}
        className="document-cropper__canvas"
        viewBox={`0 0 ${source.width} ${source.height}`}
        role="group"
        aria-label="Ajustement manuel des quatre coins du document"
      >
        <image
          href={source.dataUrl}
          x="0"
          y="0"
          width={source.width}
          height={source.height}
          preserveAspectRatio="none"
        />
        <path className="document-cropper__mask" d={maskPath} fillRule="evenodd" />
        <polygon
          className="document-cropper__selection"
          points={polygonPoints}
          vectorEffect="non-scaling-stroke"
          style={{ strokeWidth: lineWidth }}
        />
        {quad.map((point, index) => (
          <g key={CORNER_LABELS[index]}>
            <circle
              className="document-cropper__handle-hitbox"
              cx={point.x}
              cy={point.y}
              r={handleRadius * 2.15}
              role="slider"
              tabIndex={disabled ? -1 : 0}
              aria-label={CORNER_LABELS[index]}
              aria-valuetext={`${Math.round(point.x)}, ${Math.round(point.y)}`}
              onPointerDown={(event) => onPointerDown(event, index)}
              onPointerMove={(event) => onPointerMove(event, index)}
              onPointerUp={stopPointer}
              onPointerCancel={stopPointer}
              onKeyDown={(event) => onHandleKeyDown(event, index)}
            />
            <circle
              className="document-cropper__handle"
              cx={point.x}
              cy={point.y}
              r={handleRadius}
              vectorEffect="non-scaling-stroke"
              aria-hidden="true"
            />
            <text
              className="document-cropper__handle-label"
              x={point.x}
              y={point.y}
              dy="0.36em"
              fontSize={handleRadius * 0.95}
              aria-hidden="true"
            >
              {index + 1}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
