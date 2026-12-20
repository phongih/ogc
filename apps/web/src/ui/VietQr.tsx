// A VietQR payment code, drawn as SVG from the payload the API builds (ADR-053 / ADR-055).
import { useMemo } from "react";
import { qrMatrix, qrPath } from "../lib/qr";

export function VietQr({ payload, label, className = "h-56 w-56" }: { payload: string; label: string; className?: string }) {
  const { path, size } = useMemo(() => qrPath(qrMatrix(payload)), [payload]);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} className={`rounded-ogc bg-white ${className}`} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
