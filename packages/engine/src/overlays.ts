import type { Diagram } from './schema.js';
import { clamp, ease, escapeXml, invLerp, r1, STAGE_W } from './util.js';

/**
 * Screen-space overlays: educational diagrams and captions. Text uses the bundled
 * Poppins font (OFL) so output is identical on every machine.
 */
export const FONT = 'Poppins';
const OUT = '#14131d';

function appear(p: number, start: number, end: number): number {
  if (p < start || p > end) return 0;
  const span = end - start;
  const fadeIn = clamp((p - start) / Math.min(0.12, span / 3));
  const fadeOut = clamp((end - p) / Math.min(0.08, span / 4));
  return Math.min(fadeIn, fadeOut);
}

/** Greedy word wrap to at most `maxLines` lines of ~`maxChars`; the last line absorbs the overflow with an ellipsis. */
function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > maxChars) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1]!.replace(/[ ,.;:-]+$/, '') + '…';
    return kept;
  }
  return lines.length ? lines : [''];
}

export function drawDiagram(d: Diagram, p: number): string {
  const a = r1(appear(p, d.start, d.end));
  if (a <= 0) return '';
  const pop = ease.outBack(clamp(invLerp(d.start, d.start + 0.08, p)));
  switch (d.type) {
    case 'title': {
      const lines = wrapLines(d.text, 15, 3);
      const size = lines.some((l) => l.length > 13) ? 78 : 92;
      const lh = size * 1.12;
      const tspans = lines.map((l, i) => `<text x="540" y="${r1(d.y + i * lh)}" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="${size}" fill="#f2b84b" stroke="${OUT}" stroke-width="18" paint-order="stroke" stroke-linejoin="round">${escapeXml(l)}</text>`).join('');
      const subY = d.y + (lines.length - 1) * lh + 86;
      const sub = d.sub ? `<text x="540" y="${r1(subY)}" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="44" fill="#fff" stroke="${OUT}" stroke-width="10" paint-order="stroke" stroke-linejoin="round">${escapeXml(d.sub)}</text>` : '';
      return `<g opacity="${r1(a)}" transform="translate(540 ${d.y}) scale(${r1(0.85 + 0.15 * pop)}) translate(-540 ${-d.y})">${tspans}${sub}</g>`;
    }
    case 'label': {
      const fs = Math.max(30, Math.min(46, Math.floor(880 / Math.max(1, d.text.length * 0.62))));
      const w = Math.min(960, Math.max(160, Math.round(d.text.length * fs * 0.62) + 60));
      const arrow = d.pointTo ? `<path d="M${d.x} ${d.y + 40} L${d.pointTo[0]} ${d.pointTo[1]}" stroke="#fff" stroke-width="8" stroke-linecap="round"/><circle cx="${d.pointTo[0]}" cy="${d.pointTo[1]}" r="10" fill="#f2b84b" stroke="${OUT}" stroke-width="4"/>` : '';
      return `<g opacity="${r1(a)}">${arrow}<g transform="translate(${d.x} ${d.y}) scale(${r1(pop)})"><rect x="${-w / 2}" y="-44" width="${w}" height="84" rx="20" fill="#fff" stroke="${OUT}" stroke-width="6"/><text x="0" y="16" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="${fs}" fill="${OUT}">${escapeXml(d.text)}</text></g></g>`;
    }
    case 'counter': {
      const k = ease.outCubic(clamp(invLerp(d.start, d.start + (d.end - d.start) * 0.7, p)));
      const v = d.from + (d.to - d.from) * k;
      const s = `${d.prefix}${v.toFixed(d.decimals)}${d.suffix}`;
      return `<g opacity="${r1(a)}" transform="translate(${d.x} ${d.y}) scale(${r1(pop)})"><text x="0" y="0" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="150" fill="#fff" stroke="${OUT}" stroke-width="22" paint-order="stroke" stroke-linejoin="round">${escapeXml(s)}</text></g>`;
    }
    case 'timeline': {
      const n = d.items.length;
      const x0 = 120;
      const x1 = STAGE_W - 120;
      const draw = ease.inOutCubic(clamp(invLerp(d.start, d.start + (d.end - d.start) * 0.5, p)));
      let s = `<g opacity="${r1(a)}"><path d="M${x0} ${d.y} L${r1(x0 + (x1 - x0) * draw)} ${d.y}" stroke="#fff" stroke-width="14" stroke-linecap="round"/><path d="M${x0} ${d.y} L${r1(x0 + (x1 - x0) * draw)} ${d.y}" stroke="${OUT}" stroke-width="4" stroke-linecap="round" stroke-opacity="0.3"/>`;
      d.items.forEach((it, i) => {
        const x = x0 + ((x1 - x0) * i) / (n - 1);
        const show = clamp((draw * (n - 1) - i + 0.6) * 2.5);
        if (show <= 0) return;
        const hi = d.highlight === i;
        s += `<g opacity="${r1(show)}"><circle cx="${r1(x)}" cy="${d.y}" r="${hi ? 26 : 18}" fill="${hi ? '#f2b84b' : '#fff'}" stroke="${OUT}" stroke-width="6"/><text x="${r1(x)}" y="${d.y - 46}" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="46" fill="#fff" stroke="${OUT}" stroke-width="10" paint-order="stroke">${escapeXml(it.year)}</text><text x="${r1(x)}" y="${d.y + 76}" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="34" fill="#fff" stroke="${OUT}" stroke-width="8" paint-order="stroke">${escapeXml(it.label)}</text></g>`;
      });
      return s + '</g>';
    }
    case 'year_badge':
      return `<g opacity="${r1(a)}" transform="translate(880 560) rotate(-6) scale(${r1(pop)})"><rect x="-150" y="-62" width="300" height="118" rx="26" fill="#e0566b" stroke="${OUT}" stroke-width="7"/><text x="0" y="22" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="70" fill="#fff">${escapeXml(d.text)}</text></g>`;
    case 'arrow': {
      const k = ease.inOutCubic(clamp(invLerp(d.start, d.start + 0.12, p)));
      const x = d.from[0] + (d.to[0] - d.from[0]) * k;
      const y = d.from[1] + (d.to[1] - d.from[1]) * k;
      const ang = (Math.atan2(d.to[1] - d.from[1], d.to[0] - d.from[0]) * 180) / Math.PI;
      return `<g opacity="${r1(a)}"><path d="M${d.from[0]} ${d.from[1]} L${r1(x)} ${r1(y)}" stroke="#fff" stroke-width="16" stroke-linecap="round"/><path d="M${d.from[0]} ${d.from[1]} L${r1(x)} ${r1(y)}" stroke="#f2b84b" stroke-width="8" stroke-linecap="round"/><g transform="translate(${r1(x)} ${r1(y)}) rotate(${r1(ang)})"><path d="M0 0 L-38 -24 L-38 24 Z" fill="#f2b84b" stroke="${OUT}" stroke-width="5"/></g></g>`;
    }
  }
}

export interface CaptionCue {
  startFrame: number;
  endFrame: number;
  text: string;
}

export interface CaptionStyle {
  position: 'top' | 'center' | 'bottom';
  accent: string;
}

const CAPTION_Y = { top: 330, center: 960, bottom: 1500 };

/** Phrase caption: bold white text, dark outline, accent on numbers and capitalised key words. */
export function drawCaption(cue: CaptionCue | undefined, frame: number, style: CaptionStyle): string {
  if (!cue) return '';
  const local = frame - cue.startFrame;
  const pop = ease.outBack(clamp(local / 5));
  const words = cue.text.split(/\s+/).filter(Boolean);
  const y = CAPTION_Y[style.position];
  // Split into at most two lines of ~18 characters.
  const lines: string[][] = [[]];
  for (const w of words) {
    const cur = lines[lines.length - 1]!;
    if (cur.join(' ').length + w.length > 18 && cur.length) lines.push([w]);
    else cur.push(w);
  }
  const size = 76;
  const tspans = lines
    .map((ln, li) => {
      const parts = ln
        .map((w) => {
          const key = /\d/.test(w) || (/^[A-Z][a-z]{2,}/.test(w) && w !== ln[0]);
          return `<tspan${key ? ` fill="${style.accent}"` : ''}>${escapeXml(w)}</tspan>`;
        })
        .join(' ');
      return `<text x="540" y="${r1(y + li * size * 1.12)}" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="${size}" fill="#ffffff" stroke="${OUT}" stroke-width="16" paint-order="stroke" stroke-linejoin="round">${parts}</text>`;
    })
    .join('');
  return `<g transform="translate(540 ${y}) scale(${r1(0.9 + 0.1 * pop)}) translate(-540 ${-y})">${tspans}</g>`;
}
