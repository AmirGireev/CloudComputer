// Draws the page outside of the PCs: soft waves of colour that roll in slowly.
const WAVES = [
  { from: "#8d6df0", to: "#3a1f5c", high: 78, lift: 60, seconds: 95 },
  { from: "#ff5f8f", to: "#7a2a6e", high: 58, lift: 46, seconds: 70 },
  { from: "#ff9d57", to: "#c9446d", high: 40, lift: 34, seconds: 54 },
  { from: "#ffd9a8", to: "#ff8a5c", high: 23, lift: 24, seconds: 42 },
];

export function Backdrop() {
  return (
    <div className="backdrop" aria-hidden="true">
      {WAVES.map(({ from, to, high, lift, seconds }, number) => (
        <div key={from} style={{ height: `${high}%`, animationDelay: `${number * 0.25}s` }}>
          <svg viewBox="0 0 2000 500" preserveAspectRatio="none" style={{ animationDuration: `${seconds}s`, animationDelay: `${number * -13}s`, animationDirection: number % 2 ? "reverse" : "normal" }}>
            <linearGradient id={`wave${number}`} x2="0" y2="1"><stop stopColor={from} /><stop offset="1" stopColor={to} /></linearGradient>
            <path fill={`url(#wave${number})`} d={`M0 100C170 ${100 - lift * 1.6} 330 ${100 - lift * 1.6} 500 100S830 ${100 + lift * 1.6} 1000 100S1330 ${100 - lift * 1.6} 1500 100S1830 ${100 + lift * 1.6} 2000 100V500H0Z`} />
          </svg>
        </div>
      ))}
    </div>
  );
}
