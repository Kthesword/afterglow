/** Everything that makes one petal different from the next, clockwise from the top. */
export interface PetalStyle {
  name: string;
  /** Lit centre, lit edge, and resting colour. */
  light: string;
  color: string;
  dark: string;
  /** Note frequency in Hz. The six notes sound pleasant in any order. */
  note: number;
  /** Symbol drawn in a 24 by 24 box, so colour is never the only cue. */
  symbol: string;
}

export const PETALS: readonly PetalStyle[] = [
  { name: 'Sun', light: '#fff3c4', color: '#ffbe3d', dark: '#5b421f', note: 293.66,
    symbol: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8' },
  { name: 'Leaf', light: '#e9ffd0', color: '#8fdc5a', dark: '#33502f', note: 349.23,
    symbol: 'M5 19C4 10 9 4 20 4c0 11-6 16-15 15ZM5 19 14 10' },
  { name: 'Wave', light: '#d2fff6', color: '#35d6c1', dark: '#1d4c50', note: 392.0,
    symbol: 'M2 9c3.3-4 6.7-4 10 0s6.7 4 10 0M2 16c3.3-4 6.7-4 10 0s6.7 4 10 0' },
  { name: 'Moon', light: '#dfe8ff', color: '#6f9bff', dark: '#2c3a6e', note: 440.0,
    symbol: 'M19.5 14.5A8.5 8.5 0 0 1 9.5 4.5a8.5 8.5 0 1 0 10 10Z' },
  { name: 'Star', light: '#f7e0ff', color: '#cb7bf5', dark: '#4f2f66', note: 523.25,
    symbol: 'm12 3 2.7 5.9 6.3.7-4.7 4.3 1.3 6.3-5.6-3.2-5.6 3.2 1.3-6.3L3 9.6l6.3-.7Z' },
  { name: 'Flame', light: '#ffe2d6', color: '#ff6f61', dark: '#642f37', note: 587.33,
    symbol: 'M12 21c-4 0-6.5-2.7-6.5-6.3C5.5 10.5 10 8.5 10.5 3c4.5 2 8 6.5 8 11.5 0 3.8-2.5 6.5-6.5 6.5Z' },
];

export const SHAPE =
  'M0-66C20-66 29-74 39-91L66-136C85-170 50-196 0-196S-85-170-66-136L-39-91C-29-74-20-66 0-66Z';
const SVG = 'http://www.w3.org/2000/svg';

function make<K extends keyof SVGElementTagNameMap>(
  tag: K, attributes: Record<string, string | number>, ...children: SVGElement[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  element.append(...children);
  return element;
}

function gradient(id: string, stops: [string, string, number?][], at: Record<string, string | number>): SVGElement {
  return make('radialGradient', { id, gradientUnits: 'userSpaceOnUse', ...at },
    ...stops.map(([offset, color, opacity = 1]) =>
      make('stop', { offset, 'stop-color': color, 'stop-opacity': opacity })));
}

/** Draws the flower and returns its petals in play order. */
export function drawFlower(svg: SVGSVGElement): SVGGElement[] {
  const defs = make('defs', {});
  const glows = make('g', { 'aria-hidden': 'true' });
  const petals = PETALS.map((style, i) => {
    const turn = i * 60;
    defs.append(
      gradient(`lit-${i}`, [['0%', style.light], ['100%', style.color]], { cx: 0, cy: -128, r: 88 }),
      gradient(`rest-${i}`, [['0%', style.dark], ['100%', style.color, 0.34]], { cx: 0, cy: -60, r: 165 }),
      gradient(`halo-${i}`, [['0%', style.color, 0.75], ['100%', style.color, 0]], { cx: 0, cy: -130, r: 120 }),
    );
    glows.append(
      make('g', { transform: `rotate(${turn})` },
        make('circle', { class: 'halo', id: `glow-${i}`, cx: 0, cy: -130, r: 120, fill: `url(#halo-${i})` })),
    );
    return make('g', {
      class: 'petal', transform: `rotate(${turn})`, role: 'button', tabindex: 0,
      'aria-label': `${style.name}, key ${i + 1}`, 'data-pad': i,
    },
      make('g', { class: 'petal-body' },
        make('path', { class: 'rest', d: SHAPE, fill: `url(#rest-${i})`, stroke: style.color }),
        make('path', { class: 'lit', d: SHAPE, fill: `url(#lit-${i})` }),
        make('g', { transform: `translate(0 -140) rotate(${-turn}) scale(1.55) translate(-12 -12)` },
          make('path', { class: 'symbol', d: style.symbol, stroke: style.light })),
        make('path', { class: 'focus', d: SHAPE })),
    );
  });
  svg.append(defs, glows, ...petals,
    make('circle', { class: 'ring-track', r: 57 }),
    make('circle', { class: 'ring', id: 'ring', r: 57, pathLength: 100, transform: 'rotate(-90)' }));
  return petals;
}
