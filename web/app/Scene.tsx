// The hero: a rider on a scooter in a soft monsoon evening. Pure SVG + CSS, no assets.

const rnd = (i: number) => {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

const DROPS = Array.from({ length: 110 }, (_, i) => ({
  left: rnd(i) * 104 - 2,
  delay: -rnd(i + 300) * 1.2,
  dur: 0.55 + rnd(i + 600) * 0.45,
  len: 14 + rnd(i + 900) * 18,
  op: 0.25 + rnd(i + 1200) * 0.45,
}));

const DOLLAR = "M4.5 -4.5 Q4.5 -7.5 0 -7.5 Q-4.5 -7.5 -4.5 -3.8 Q-4.5 -0.8 0 0 Q4.5 0.8 4.5 3.8 Q4.5 7.5 0 7.5 Q-4.5 7.5 -4.5 4.5 M0 -10.5 V10.5";

const CASH = Array.from({ length: 9 }, (_, i) => ({ left: 8 + rnd(i + 2000) * 88, delay: -rnd(i + 2100) * 6, dur: 4 + rnd(i + 2200) * 3 }));

const SPLASHES = Array.from({ length: 14 }, (_, i) => ({
  x: 40 + rnd(i + 50) * 1360,
  y: 452 + rnd(i + 80) * 90,
  delay: -rnd(i + 110) * 1.6,
}));

const BUILDINGS = Array.from({ length: 22 }, (_, i) => ({
  x: i * 70 - 20 + rnd(i + 7) * 20,
  w: 50 + rnd(i + 17) * 40,
  h: 90 + rnd(i + 27) * 150,
}));

export function Scene() {
  return (
    <div className="scene" aria-hidden="true">
      <svg viewBox="0 0 1440 560" preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3b4f78" />
            <stop offset="0.65" stopColor="#7d93b8" />
            <stop offset="1" stopColor="#b9c6dc" />
          </linearGradient>
          <linearGradient id="road" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#4a5875" />
            <stop offset="1" stopColor="#323d55" />
          </linearGradient>
          <radialGradient id="beam" cx="0" cy="0.5" r="1">
            <stop offset="0" stopColor="#fff2c4" stopOpacity="0.75" />
            <stop offset="1" stopColor="#fff2c4" stopOpacity="0" />
          </radialGradient>
          <filter id="soft"><feGaussianBlur stdDeviation="2.2" /></filter>
        </defs>

        <rect width="1440" height="560" fill="url(#sky)" />
        <rect className="flash" width="1440" height="560" fill="#eef3ff" />

        {/* drifting clouds */}
        <g className="clouds slow" fill="#9fb1cf" opacity="0.7">
          {[80, 420, 760, 1100, 1440, 1780].map((x, i) => (
            <g key={i} transform={`translate(${x} ${40 + (i % 2) * 30})`}>
              <ellipse cx="0" cy="30" rx="110" ry="34" />
              <ellipse cx="60" cy="12" rx="70" ry="40" />
              <ellipse cx="-50" cy="16" rx="60" ry="30" />
            </g>
          ))}
        </g>
        <g className="clouds fast" fill="#c3cfe3" opacity="0.55">
          {[200, 640, 1080, 1520, 1960].map((x, i) => (
            <g key={i} transform={`translate(${x} ${100 + (i % 2) * 24})`}>
              <ellipse cx="0" cy="20" rx="90" ry="24" />
              <ellipse cx="40" cy="6" rx="54" ry="30" />
            </g>
          ))}
        </g>

        {/* city in the haze */}
        <g className="city" filter="url(#soft)">
          {BUILDINGS.map((b, i) => (
            <g key={i}>
              <rect x={b.x} y={440 - b.h} width={b.w} height={b.h} rx="4" fill="#5b6d91" opacity="0.75" />
              {Array.from({ length: Math.floor(b.h / 34) }, (_, r) =>
                [0, 1].map((c) =>
                  rnd(i * 31 + r * 7 + c) > 0.55 ? (
                    <rect key={`${r}-${c}`} className="win" style={{ animationDelay: `${-rnd(i + r + c) * 6}s` }}
                      x={b.x + 10 + c * (b.w / 2 - 4)} y={440 - b.h + 14 + r * 32} width="10" height="12" rx="2" fill="#ffe3a3" />
                  ) : null,
                ),
              )}
            </g>
          ))}
        </g>

        {/* road */}
        <rect y="430" width="1440" height="130" fill="url(#road)" />
        <rect y="428" width="1440" height="6" fill="#8796b3" opacity="0.6" />
        <g className="lanes">
          {Array.from({ length: 12 }, (_, i) => (
            <rect key={i} x={i * 160} y="500" width="80" height="6" rx="3" fill="#e9dfbf" opacity="0.55" />
          ))}
        </g>
        {SPLASHES.map((s, i) => (
          <ellipse key={i} className="splash" style={{ animationDelay: `${s.delay}s` }}
            cx={s.x} cy={s.y} rx="14" ry="3.5" fill="none" stroke="#c9d6ee" strokeWidth="1.4" />
        ))}

        {/* the rider */}
        <g className="riderPos"><g transform="translate(860 318)">
          <ellipse cx="120" cy="140" rx="150" ry="10" fill="#1f283b" opacity="0.35" />
          <ellipse cx="120" cy="150" rx="120" ry="7" fill="#ffd36e" opacity="0.12" />
          <g className="bob">
            <path d="M198 34 L420 -10 L420 110 Z" fill="url(#beam)" className="beam" />
            {/* delivery box */}
            <g transform="rotate(-2 20 40)">
              <rect x="-22" y="4" width="76" height="62" rx="10" fill="#ff9f80" />
              <rect x="-22" y="4" width="76" height="14" rx="7" fill="#ffb59b" />
              <g transform="translate(16 36) scale(.62) translate(-32 -32)">
                <g fill="#fff6ef"><ellipse cx="32" cy="22" rx="23" ry="10" /><circle cx="23" cy="17" r="9.5" /><circle cx="37" cy="13.5" r="11.5" /></g>
                <g stroke="#fff6ef" strokeWidth="3.6" fill="none" strokeLinecap="round" strokeLinejoin="round">
                  {[[19, 43], [33, 50], [47, 42]].map(([x, y]) => <path key={x} d={DOLLAR} transform={`translate(${x} ${y}) rotate(20) scale(.82)`} />)}
                </g>
              </g>
            </g>
            {/* scooter body */}
            <path d="M8 104 Q4 72 42 68 L118 68 Q138 68 146 88 L154 104 Z" fill="#7cc8bd" />
            <rect x="70" y="92" width="96" height="12" rx="6" fill="#5fb0a5" />
            <path d="M160 100 L186 28" stroke="#7cc8bd" strokeWidth="14" strokeLinecap="round" />
            <path d="M170 104 Q200 70 228 104" fill="#7cc8bd" />
            <path d="M176 22 L204 16" stroke="#3a4762" strokeWidth="6" strokeLinecap="round" />
            <circle cx="194" cy="36" r="8" fill="#fff2c4" />
            <rect x="60" y="58" width="56" height="12" rx="6" fill="#3a4762" />
            {/* rider: leg, raincoat, arm, helmet */}
            <path d="M92 62 L140 66 L150 92" stroke="#3d4a66" strokeWidth="16" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <ellipse cx="156" cy="94" rx="12" ry="6" fill="#2a3349" />
            <path className="cape" d="M84 64 Q78 30 98 6 Q112 -6 126 4 Q138 20 128 62 Z" fill="#ffd36e" />
            <path className="tail" d="M86 60 Q60 52 46 30 Q70 30 90 20 Z" fill="#ffc94f" />
            <path d="M118 14 Q150 20 182 20" stroke="#ffd36e" strokeWidth="14" fill="none" strokeLinecap="round" />
            <circle cx="184" cy="20" r="6" fill="#f2c9a5" />
            <circle cx="116" cy="-8" r="20" fill="#f7f3ea" />
            <path d="M118 -14 Q138 -14 136 0 L120 0 Z" fill="#2b3a55" />
            <path d="M98 -16 Q114 -34 132 -18" stroke="#ffd36e" strokeWidth="5" fill="none" strokeLinecap="round" />
          </g>
          {/* wheels */}
          {[40, 200].map((x) => (
            <g key={x} transform={`translate(${x} 112)`}>
              <circle r="27" fill="#232c40" />
              <circle r="15" fill="#c9d3df" />
              <g className="spin">
                <path d="M-15 0 H15 M0 -15 V15" stroke="#8b99b2" strokeWidth="3" />
              </g>
              <circle r="4" fill="#3a4762" />
            </g>
          ))}
          <g className="spray">
            <circle cx="6" cy="132" r="3" fill="#d5e0f2" />
            <circle cx="-8" cy="126" r="2.4" fill="#d5e0f2" />
            <circle cx="-20" cy="134" r="2" fill="#d5e0f2" />
          </g>
        </g></g>
      </svg>
      <div className="rain">
        {DROPS.map((d, i) => (
          <i key={i} style={{ left: `${d.left}%`, animationDelay: `${d.delay}s`, animationDuration: `${d.dur}s`, height: d.len, opacity: d.op }} />
        ))}
        {CASH.map((c, i) => (
          <svg key={`c${i}`} className="cash" viewBox="-12 -12 24 24" width="18" height="18" style={{ left: `${c.left}%`, animationDelay: `${c.delay}s`, animationDuration: `${c.dur}s` }}>
            <path d={DOLLAR} stroke="#7dffb7" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ))}
      </div>
    </div>
  );
}

export function MiniCloud({ intensity }: { intensity: number }) {
  // intensity 0..1 sets how many drops fall from the little cloud
  const n = Math.round(2 + intensity * 7);
  return (
    <div className="mini" aria-hidden="true">
      <svg viewBox="0 0 80 44" width="80" height="44">
        <g fill="#c6d3e8">
          <ellipse cx="40" cy="28" rx="30" ry="13" />
          <ellipse cx="50" cy="18" rx="16" ry="14" />
          <ellipse cx="30" cy="20" rx="13" ry="11" />
        </g>
      </svg>
      <div className="minirain">
        {Array.from({ length: n }, (_, i) => (
          <i key={i} style={{ left: `${18 + (i * 64) / n}%`, animationDelay: `${-rnd(i + 40) * 0.9}s` }} />
        ))}
      </div>
    </div>
  );
}
