import { type Mode } from '../shared/engine';
import { PETALS, SHAPE } from './petals';

export const GAME_URL = 'https://kthesword.github.io/afterglow/';
const SIZE = 1080;
const MARGIN = 72;
const FONT = "'Bricolage Grotesque Variable', system-ui, sans-serif";
const INK = '#17132a';
const TEXT = '#fbf1e6';

export interface Result { mode: Mode; score: number; perfect: boolean; day: Date }

/** Draws a finished run as a square PNG: the flower fully lit, with the score at its centre. */
export async function drawCard({ mode, score, perfect, day }: Result): Promise<Blob> {
  // A slow font must not hold up sharing: the system font is a fine stand-in.
  await Promise.race([
    Promise.all([600, 750].map((weight) => document.fonts.load(`${weight} 40px ${FONT}`))),
    new Promise((resolve) => setTimeout(resolve, 1000)),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d')!;

  const sky = c.createLinearGradient(0, SIZE, 0, 0);
  for (const [at, color] of [[0, '#6b3345'], [0.22, '#3c2346'], [0.52, '#221a38'], [0.8, INK]] as const) sky.addColorStop(at, color);
  c.fillStyle = sky;
  c.fillRect(0, 0, SIZE, SIZE);

  const write = (text: string, x: number, y: number, size: number, weight: number, align: CanvasTextAlign, color = TEXT) => {
    c.font = `${weight} ${size}px ${FONT}`;
    c.textAlign = align;
    c.fillStyle = color;
    c.fillText(text, x, y);
  };

  c.save();
  c.translate(SIZE / 2, 526);
  c.scale(1.92, 1.92);
  const shape = new Path2D(SHAPE);
  const glow = (color: string, alpha: string) => {
    const fill = c.createRadialGradient(0, -130, 0, 0, -130, 120);
    fill.addColorStop(0, color + alpha);
    fill.addColorStop(1, `${color}00`);
    return fill;
  };
  const eachPetal = (draw: (petal: (typeof PETALS)[number], turn: number) => void) => PETALS.forEach((petal, i) => {
    const turn = (i * Math.PI) / 3;
    c.save();
    c.rotate(turn);
    draw(petal, turn);
    c.restore();
  });
  eachPetal(({ color }) => {
    c.fillStyle = glow(color, '80');
    c.fillRect(-120, -250, 240, 240);
  });
  eachPetal(({ light, color, symbol }, turn) => {
    const lit = c.createRadialGradient(0, -128, 0, 0, -128, 88);
    lit.addColorStop(0, light);
    lit.addColorStop(1, color);
    c.fillStyle = lit;
    c.fill(shape);
    c.translate(0, -140);
    c.rotate(-turn);
    c.scale(1.55, 1.55);
    c.translate(-12, -12);
    c.strokeStyle = INK;
    c.lineWidth = 1.7;
    c.lineCap = c.lineJoin = 'round';
    c.stroke(new Path2D(symbol));
  });
  c.beginPath();
  c.arc(0, 0, 56, 0, Math.PI * 2);
  c.fillStyle = TEXT;
  c.fill();
  c.restore();

  write(String(score), SIZE / 2, 548, score > 99 ? 84 : 104, 750, 'center', INK);
  write(score === 1 ? 'round' : 'rounds', SIZE / 2, 588, 32, 600, 'center', INK);

  write('Afterglow', MARGIN, 112, 56, 750, 'left');
  const label = { classic: 'Classic', relaxed: 'Relaxed', daily: 'Daily' }[mode];
  const date = day.toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  write(mode === 'daily' ? `${label}, ${date}` : label, SIZE - MARGIN, 108, 34, 600, 'right');
  write(perfect ? 'A perfect run!' : score === 0 ? 'How far can you get?' : 'Can you beat that?', MARGIN, 1012, 40, 750, 'left');
  write(GAME_URL.replace(/^https:\/\/|\/$/g, ''), SIZE - MARGIN, 1010, 32, 600, 'right');

  // canvas.toBlob waits for the browser to be idle, which can take seconds. This does not wait.
  const bytes = atob(canvas.toDataURL('image/png').split(',')[1]!);
  return new Blob([Uint8Array.from(bytes, (byte) => byte.charCodeAt(0))], { type: 'image/png' });
}
