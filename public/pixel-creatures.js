// Original 16 × 16 pixel art. The role shapes read separately even without color:
// mushroom cap (producer), split horns (predator), square shell (guardian).
const art = {
  PRODUCER: {
    colors: { o:'#14272a', s:'#317c65', b:'#63cd85', l:'#c3f790', w:'#fff1b4', e:'#17283b' },
    rows: [
      '................','................','.....oooooo.....','...oosbbbllo....',
      '..osbbllbbblo...','.osbbwbblbblbo..','.osbbbbbwbbsso..','..ooosssssooo...',
      '.....olwwo......','....olwwewo.....','....olwewlo.....','....osllsso.....',
      '...oosooosoo....','....oo....oo....','................','................',
    ],
  },
  PREDATOR: {
    colors: { o:'#291830', s:'#873747', b:'#dd6051', l:'#ff9a52', w:'#ffe3a0', e:'#35213b' },
    rows: [
      '................','................','..oo........oo..','..olo......olo..',
      '...obo....obo...','...osooooooso...','..osbbblbbbsso..','.osbbwlblwbbsso.',
      '.osbbebbbebsso..','..oobloolboo....','....oswwso......','...oosbbsoo.....',
      '..ossoooosso....','..ooo....ooo....','................','................',
    ],
  },
  GUARDIAN: {
    colors: { o:'#141c36', s:'#334f80', b:'#507eb3', l:'#85d9e4', w:'#dcfbeb', e:'#203052' },
    rows: [
      '................','................','....ooooooo.....','...ollllllso....',
      '..olbblwbbbsso..','..olbbbbbbbsso..','.olbboooobbsso..','.osbowewobbsso..',
      '.osbowewebbsso..','..osboooobssso..','..ossbbbsssoo...','...osssssoo.....',
      '..oosososoo.....','..ooo..ooo......','................','................',
    ],
  },
};

const svgNs = 'http://www.w3.org/2000/svg';
const tiles = Object.fromEntries(Object.entries(art).map(([role, { colors, rows }]) => [
  role, Object.entries(colors).map(([color, fill]) => [
    fill,
    rows.map((row, y) => [...row].map((c, x) => c === color ? `M${x} ${y}h1v1h-1z` : '').join('')).join(''),
  ]),
]));

export function pixelCreature(role, tier) {
  const svg = document.createElementNS(svgNs, 'svg');
  svg.classList.add('pixel-creature');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('aria-hidden', 'true');
  const path = (fill, points) => {
    const el = document.createElementNS(svgNs, 'path');
    el.setAttribute('fill', fill);
    el.setAttribute('d', points);
    svg.append(el);
  };
  for (const [fill, points] of tiles[role]) path(fill, points);
  if (tier >= 2) path('#ffdf89', 'M7 0h2v2h-2z');
  if (tier >= 3) path('#ffdf89', 'M4 1h1v2H4zM11 1h1v2h-1z');
  return svg;
}
