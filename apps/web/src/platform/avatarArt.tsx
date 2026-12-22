// AV-1: the drawn characters members (and all learners) may pick as their avatar. Original,
// simple faces drawn for OGC — no outside artwork.
import type { AvatarPreset } from "@ogc/contracts";

const BG: Record<AvatarPreset, string> = {
  owl: "#E8F0FE",
  fox: "#FFF1E0",
  cat: "#EEF2F7",
  bear: "#F6EDE4",
  panda: "#E9F7EF",
  bunny: "#FDECF3",
  penguin: "#E3F2FD",
  frog: "#EAF7E1",
  lion: "#FFF6D6",
  koala: "#EDEFF5",
  tiger: "#FFF0E3",
  whale: "#E0F4FA",
};
export const AVATAR_LABEL: Record<AvatarPreset, string> = {
  owl: "Owl",
  fox: "Fox",
  cat: "Cat",
  bear: "Bear",
  panda: "Panda",
  bunny: "Bunny",
  penguin: "Penguin",
  frog: "Frog",
  lion: "Lion",
  koala: "Koala",
  tiger: "Tiger",
  whale: "Whale",
};

const eyes = (y: number, dx = 8, r = 2.6) => (
  <>
    <circle cx={32 - dx} cy={y} r={r} fill="#1f2937" />
    <circle cx={32 + dx} cy={y} r={r} fill="#1f2937" />
    <circle cx={32 - dx + 0.9} cy={y - 0.9} r={0.8} fill="#fff" />
    <circle cx={32 + dx + 0.9} cy={y - 0.9} r={0.8} fill="#fff" />
  </>
);
const smile = (y: number, w = 4) => (
  <path d={`M${32 - w} ${y} q${w} ${w * 0.8} ${w * 2} 0`} fill="none" stroke="#1f2937" strokeWidth={1.6} strokeLinecap="round" />
);
const cheeks = (y: number, dx = 13) => (
  <>
    <circle cx={32 - dx} cy={y} r={2.6} fill="#f9a8b8" opacity={0.7} />
    <circle cx={32 + dx} cy={y} r={2.6} fill="#f9a8b8" opacity={0.7} />
  </>
);

const FACE: Record<AvatarPreset, JSX.Element> = {
  owl: (
    <>
      <path d="M16 20 L20 10 L26 17 Z M48 20 L44 10 L38 17 Z" fill="#8d6e63" />
      <ellipse cx={32} cy={36} rx={18} ry={19} fill="#a1887f" />
      <ellipse cx={32} cy={42} rx={10} ry={10} fill="#d7ccc8" />
      <circle cx={24} cy={30} r={7} fill="#fff" />
      <circle cx={40} cy={30} r={7} fill="#fff" />
      {eyes(30, 8, 3.4)}
      <path d="M29 36 L35 36 L32 41 Z" fill="#f59e0b" />
    </>
  ),
  fox: (
    <>
      <path d="M13 12 L24 24 L16 30 Z M51 12 L40 24 L48 30 Z" fill="#f97316" />
      <path d="M15 15 L20 22 L17 25 Z M49 15 L44 22 L47 25 Z" fill="#fff7ed" />
      <path d="M12 28 Q32 6 52 28 Q50 48 32 54 Q14 48 12 28 Z" fill="#fb923c" />
      <path d="M18 38 Q26 40 32 54 Q38 40 46 38 Q40 50 32 54 Q24 50 18 38 Z" fill="#fff7ed" />
      {eyes(32, 9)}
      <ellipse cx={32} cy={44} rx={2.8} ry={2} fill="#1f2937" />
    </>
  ),
  cat: (
    <>
      <path d="M14 14 L26 22 L16 32 Z M50 14 L38 22 L48 32 Z" fill="#94a3b8" />
      <path d="M17 18 L23 23 L18 28 Z M47 18 L41 23 L46 28 Z" fill="#f9a8b8" />
      <circle cx={32} cy={36} r={18} fill="#cbd5e1" />
      {eyes(33, 8)}
      <path d="M30 39 L34 39 L32 41.5 Z" fill="#f472b6" />
      {smile(42.5, 2.5)}
      <path d="M14 38 H22 M14 42 L22 41 M50 38 H42 M50 42 L42 41" stroke="#64748b" strokeWidth={1} strokeLinecap="round" />
    </>
  ),
  bear: (
    <>
      <circle cx={17} cy={20} r={7} fill="#8d5a3b" />
      <circle cx={47} cy={20} r={7} fill="#8d5a3b" />
      <circle cx={17} cy={20} r={3.5} fill="#d6a77a" />
      <circle cx={47} cy={20} r={3.5} fill="#d6a77a" />
      <circle cx={32} cy={35} r={19} fill="#a0693f" />
      <ellipse cx={32} cy={42} rx={9} ry={7} fill="#e2b98f" />
      {eyes(31, 8)}
      <ellipse cx={32} cy={39.5} rx={3} ry={2.2} fill="#1f2937" />
      {smile(43, 2.5)}
    </>
  ),
  panda: (
    <>
      <circle cx={17} cy={19} r={7} fill="#1f2937" />
      <circle cx={47} cy={19} r={7} fill="#1f2937" />
      <circle cx={32} cy={35} r={19} fill="#fff" stroke="#e5e7eb" />
      <ellipse cx={24} cy={32} rx={5} ry={6.5} fill="#1f2937" transform="rotate(-20 24 32)" />
      <ellipse cx={40} cy={32} rx={5} ry={6.5} fill="#1f2937" transform="rotate(20 40 32)" />
      <circle cx={24.5} cy={31.5} r={1.8} fill="#fff" />
      <circle cx={39.5} cy={31.5} r={1.8} fill="#fff" />
      <ellipse cx={32} cy={40} rx={2.8} ry={2} fill="#1f2937" />
      {smile(43, 2.5)}
      {cheeks(41, 12)}
    </>
  ),
  bunny: (
    <>
      <ellipse cx={24} cy={14} rx={5} ry={12} fill="#f8fafc" stroke="#e5e7eb" />
      <ellipse cx={40} cy={14} rx={5} ry={12} fill="#f8fafc" stroke="#e5e7eb" />
      <ellipse cx={24} cy={15} rx={2.2} ry={8} fill="#f9a8b8" />
      <ellipse cx={40} cy={15} rx={2.2} ry={8} fill="#f9a8b8" />
      <circle cx={32} cy={38} r={17} fill="#f8fafc" stroke="#e5e7eb" />
      {eyes(35, 7)}
      <path d="M30 41 L34 41 L32 43 Z" fill="#f472b6" />
      {smile(44, 2.2)}
      {cheeks(42, 11)}
    </>
  ),
  penguin: (
    <>
      <circle cx={32} cy={34} r={20} fill="#1e293b" />
      <path d="M32 22 Q46 22 46 36 Q46 50 32 52 Q18 50 18 36 Q18 22 32 22 Z" fill="#fff" />
      {eyes(33, 7)}
      <path d="M28 39 L36 39 L32 44 Z" fill="#f59e0b" />
      {cheeks(41, 11)}
    </>
  ),
  frog: (
    <>
      <circle cx={21} cy={22} r={8} fill="#4ade80" />
      <circle cx={43} cy={22} r={8} fill="#4ade80" />
      <ellipse cx={32} cy={39} rx={21} ry={15} fill="#4ade80" />
      <circle cx={21} cy={22} r={5} fill="#fff" />
      <circle cx={43} cy={22} r={5} fill="#fff" />
      {eyes(22, 11, 2.6)}
      <path d="M20 41 Q32 51 44 41" fill="none" stroke="#166534" strokeWidth={1.8} strokeLinecap="round" />
      {cheeks(40, 15)}
    </>
  ),
  lion: (
    <>
      <circle cx={32} cy={34} r={24} fill="#b45309" />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2;
        return <circle key={i} cx={32 + Math.cos(a) * 21} cy={34 + Math.sin(a) * 21} r={6} fill="#d97706" />;
      })}
      <circle cx={32} cy={35} r={15} fill="#fcd34d" />
      {eyes(32, 6)}
      <path d="M29 38 L35 38 L32 41 Z" fill="#7c2d12" />
      {smile(42.5, 2.5)}
    </>
  ),
  koala: (
    <>
      <circle cx={15} cy={26} r={10} fill="#9ca3af" />
      <circle cx={49} cy={26} r={10} fill="#9ca3af" />
      <circle cx={15} cy={26} r={6} fill="#f3f4f6" />
      <circle cx={49} cy={26} r={6} fill="#f3f4f6" />
      <circle cx={32} cy={36} r={17} fill="#b8bec9" />
      {eyes(32, 7)}
      <ellipse cx={32} cy={40} rx={4.5} ry={5.5} fill="#374151" />
      {cheeks(42, 11)}
    </>
  ),
  tiger: (
    <>
      <circle cx={18} cy={18} r={6} fill="#f97316" />
      <circle cx={46} cy={18} r={6} fill="#f97316" />
      <circle cx={32} cy={35} r={19} fill="#fb923c" />
      <path d="M32 16 V23 M25 17 L27 23 M39 17 L37 23 M13 33 H19 M13 39 H18 M51 33 H45 M51 39 H46" stroke="#1f2937" strokeWidth={2} strokeLinecap="round" />
      <ellipse cx={32} cy={43} rx={9} ry={6.5} fill="#fff7ed" />
      {eyes(31, 8)}
      <path d="M29.5 39 L34.5 39 L32 41.5 Z" fill="#1f2937" />
      {smile(43.5, 2.5)}
    </>
  ),
  whale: (
    <>
      <path d="M32 8 V14 M28 10 Q32 4 36 10" stroke="#38bdf8" strokeWidth={2} fill="none" strokeLinecap="round" />
      <path d="M10 36 Q10 18 32 18 Q54 18 54 36 Q54 50 32 50 Q10 50 10 36 Z" fill="#3b82f6" />
      <path d="M14 40 Q32 54 50 40 Q46 50 32 50 Q18 50 14 40 Z" fill="#bfdbfe" />
      {eyes(33, 9)}
      {smile(40, 3)}
      {cheeks(38, 15)}
    </>
  ),
};

export function AvatarArt({ preset, className = "" }: { preset: AvatarPreset; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <circle cx={32} cy={32} r={32} fill={BG[preset]} />
      {FACE[preset]}
    </svg>
  );
}
