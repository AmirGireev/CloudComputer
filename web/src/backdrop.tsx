// Draws the page outside of the PCs: everyone's pointer arriving on its own path.
import { useEffect, useState } from "react";

const HEAD = "M0 0V158L46 116 108 114Z";
const PATHS = [
  { color: "#ffe3c4", d: "M-100 760C300 900 900 490 740 130", x: 700, y: 40 },
  { color: "#8d6df0", d: "M1700 900C1400 1100 1060 1105 920 790", x: 880, y: 700 },
  { color: "#ff5f8f", d: "M420 1100C420 860 220 690 100 420", x: 60, y: 330 },
  { color: "#ff9d57", d: "M1760 640C1560 720 1290 545 1150 230", x: 1110, y: 140 },
  { color: "#2ec4ae", d: "M1180 1100C1180 800 1640 735 1500 420", x: 1460, y: 330 },
];
let seen = false;

export function Backdrop() {
  const [arrived, setArrived] = useState(seen);
  useEffect(() => {
    const timer = setTimeout(() => setArrived((seen = true)), 2000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <svg className="backdrop" data-arrived={arrived} viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {PATHS.map(({ color, d, x, y }, number) => (
        <g key={color} style={{ animationDelay: `${number * 0.12}s` }}>
          <path className="way edge" d={d} pathLength={1} />
          <path className="way" d={d} pathLength={1} stroke={color} />
          <g transform={`translate(${x} ${y})`}><path className="tip" d={HEAD} fill={color} /></g>
        </g>
      ))}
    </svg>
  );
}
