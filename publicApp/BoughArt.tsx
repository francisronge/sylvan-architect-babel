import { useId, useState, type ReactNode } from 'react';

const blade = 'M0 -27C-10 -21 -19 -13 -18 0C-17 15 -7 20 0 30C6 19 18 14 18 -1C18 -12 11 -21 0 -27Z';

function Sprig({ side, small }: { side: number; small: boolean }) {
  const x = 195 + side * (small ? 6 : 12);
  return <g transform={`translate(${x} ${small ? 31 : 29}) rotate(${70 * side}) scale(.76)`}
    opacity=".78" stroke="#85c19d" fill="#27785b">
    <path d="M0 0Q-3 -20 3 -47" fill="none" />
    {Array.from({ length: 7 }, (_, i) => {
      const tilt = i === 6 ? 13 : (i % 2 ? 1 : -1) * (64 - i * 5);
      const dx = -.9 + Math.max(0, i - 3) * .65;
      return <g key={i} transform={`translate(${dx} ${-5 - i * 5.55}) rotate(${tilt}) scale(${1 - i * .065})`}>
        <path d="M0 0Q-7 -6 0 -20Q7 -6 0 0Z" strokeWidth=".75" />
        <path d="M0 0L0 -16" strokeWidth=".6" />
      </g>;
    })}
  </g>;
}

function Veins() {
  return <g fill="none" stroke="currentColor">
    <path d="M0 -27Q-2 -13 0 -7M.6 10Q2 19 0 28" strokeWidth=".9" />
    {[-1, 1].map(side => <g key={side} transform={`scale(${side} 1)`} strokeWidth=".55">
      {Array.from({ length: 4 }, (_, i) => {
        const y = 8 + i * 4.2;
        return <path key={i} d={`M0 ${y}Q${9 - i * 1.5} ${y - 2} ${16 - i * 2.5} ${y - 9}
          M0 ${-y}Q${7 - i} ${-y - 3} ${14 - i * 2.4} ${-y - 2}`} />;
      })}
    </g>)}
  </g>;
}

type Leaf = { index: number; x: number; y: number; angle: number };
type Light = 'selected' | 'preview' | undefined;

function LeafArt({ leaf, light, id }: { leaf: Leaf; light: Light; id: string }) {
  const { x, y, angle, index } = leaf;
  const selected = light === 'selected';
  return <g transform={`translate(${x} ${y})`}>
    <g className="bough-bud" data-light={light} style={{ animationDelay: `${140 + Math.abs(x - 195) * .85}ms` }}>
      <circle className="bough-halo" r="48" fill={`url(#${id}-halo)`} />
      <g transform={`rotate(${angle})`}>
        <path d={blade} className="bough-blade" />
        <path d="M0 -26Q-4 -12 0 29C6 19 18 14 18 -1Q18 -17 0 -26" fill={selected ? '#eaffd824' : '#00080630'} opacity=".35" />
        <use href={`#${id}-veins`} color={selected ? '#166c4a' : '#83cda0'} opacity=".27" />
      </g>
      <text y="6.4" textAnchor="middle" fill={selected ? '#042219' : '#d3eee1'} fontWeight={selected ? 700 : 500}
        fontSize={index >= 99 ? 16 : 20}>{index + 1}</text>
    </g>
  </g>;
}

// The small bough has one pendant per fork. Larger boughs stagger pairs so
// that a phone can fit fourteen separate touch targets across just seven forks.
function branches(count: number, start: number, active: number, preview: number | null) {
  const paired = count > 3;
  const columns = paired ? Math.ceil(count / 2) : count;
  const leaves: Leaf[] = [];
  const twigs: ReactNode[] = [];
  const joints: ReactNode[] = [];
  // A shared branch keeps the selection colour while another leaf is previewed.
  const light = (first: number, end = first + 1): Light => {
    if (active >= first && active < end) return 'selected';
    if (preview !== null && preview >= first && preview < end) return 'preview';
  };
  const twig = (d: string, state: Light, delay = 0) => {
    twigs.push(<path key={d} d={d} data-light={state} pathLength="1" style={{ animationDelay: `${delay}ms` }} />);
  };
  twig('M195 0V20', light(start, start + count));
  if (columns >= 6) {
    for (const side of [-1, 1]) {
      const fork = 195 + side * 65;
      const first = side < 0 ? start : start + (columns - 2) * 2;
      twig(`M195 20C195 40 ${195 + side * 42} 31 ${fork} 46`, light(first, Math.min(first + 4, start + count)));
      joints.push(<circle key={side} cx={fork} cy="46" r="1.65" fill="#588476" />);
    }
  }

  for (let col = 0; col < columns; col++) {
    const first = start + (paired ? col * 2 : col);
    const pair = paired && first + 1 < start + count;
    const state = light(first, first + (pair ? 2 : 1));
    const offset = col - (columns - 1) / 2;
    const dx = offset * (paired ? Math.min(86, 300 / (columns - 1)) : 86);
    const side = Math.sign(dx);
    const edge = Math.min(col, columns - 1 - col);
    const cx = 195 + dx;
    const cy = paired ? 54 + Math.round(34 * (dx / 150) ** 2) : 67 + Math.abs(dx) * .09;
    const bend = 15 + Math.abs(dx) * .093;
    const fork = 195 + side * 65;
    twig(columns >= 6 && edge < 2
      ? `M${fork} 46C${fork + side * 14} ${edge ? 61 : 55} ${cx} ${cy - (edge ? 13 : 32)} ${cx} ${cy}`
      : `M195 20C195 ${20 + bend} ${cx} ${cy - bend - 6} ${cx} ${cy}`, state);
    joints.push(<circle key={`joint${col}`} cx={cx} cy={cy} r={state ? 2.4 : 1.65} fill={state ? '#9eedca' : '#588476'} />);

    for (let row = 0; row <= Number(pair); row++) {
      const index = first + row;
      const x = cx + (pair ? (row - .5) * 25 : 0);
      const y = paired ? (row ? 183 : 114) + Math.round(28 * (Math.abs(dx) / 150) ** 1.45) : 132 + Math.abs(dx) * .08;
      const angle = paired ? Math.round((x - 195) * .07) + (row ? 2 : -2) : dx * .17;
      // The stem ends at the rotated tip, not the centre of the number.
      const radians = angle * Math.PI / 180;
      const a = x + 27 * Math.sin(radians);
      const b = y - 27 * Math.cos(radians);
      twig(row
        ? `M${cx} ${cy}C${cx} ${cy + 13} ${x} ${cy + 13} ${x} ${cy + 34}S${a} ${b - 16} ${a} ${b}`
        : `M${cx} ${cy}C${cx} ${cy + 16} ${a} ${b - 16} ${a} ${b}`, light(index), 95);
      leaves.push({ index, x, y, angle });
    }
  }
  return { leaves, twigs, joints, light };
}

export function BoughArt({ count, start, active, onChoose }: {
  count: number; start: number; active: number; onChoose: (index: number, keyboard: boolean) => void;
}) {
  const id = useId();
  const [preview, setPreview] = useState<number | null>(null);
  const { leaves, twigs, joints, light } = branches(count, start, active, preview);
  return <div className="bough-art">
    <svg viewBox="0 0 390 266" aria-hidden="true">
      <defs>
        <radialGradient id={id + '-halo'}>
          <stop stopColor="#80ffc6" stopOpacity=".59" /><stop offset=".31" stopColor="#80ffc6" stopOpacity=".23" />
          <stop offset="1" stopColor="#80ffc6" stopOpacity="0" />
        </radialGradient>
        <g id={id + '-veins'}><Veins /></g>
      </defs>
      <g className="bough-sprigs">
        <Sprig side={-1} small={count === 2} />
        <Sprig side={1} small={count === 2} />
      </g>
      <g className="bough-twigs" strokeLinecap="round" fill="none">{twigs}</g>
      <circle cx="195" cy="20" r="2.4" fill="#9eedca" />
      {joints}
      {leaves.map(leaf => <LeafArt key={leaf.index} leaf={leaf} light={light(leaf.index)} id={id} />)}
    </svg>
    {leaves.map(({ index, x, y }) => <button key={index} type="button" aria-label={`Parse ${index + 1}`}
      aria-pressed={index === active} className="bough-leaf" style={{ left: x / 3.9 + '%', top: y / 2.66 + '%' }}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setPreview(index); }}
      onPointerLeave={() => setPreview(null)}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setPreview(index); }}
      onBlur={() => setPreview(null)}
      onClick={event => onChoose(index, event.detail === 0)} />)}
  </div>;
}
