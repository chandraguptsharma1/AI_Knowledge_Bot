import { actionPose, drawCharacter } from '../characters/rig.js';
import { characterPreset } from '../characters/library.js';
import type { CompiledVideo } from '../compiler.js';
import { environmentDef } from '../environments/library.js';
import { renderFrameSvg } from '../frame.js';
import { propDef } from '../props/library.js';
import type { Timeline } from '../timeline.js';
import { escapeXml } from '../util.js';
import { rasterizePng } from './rasterize.js';

/** PNG previews for the Asset Library (characters, props, environments). */
export function characterPreviewPng(key: string, width = 360): Buffer {
  const c = characterPreset(key);
  if (!c) throw new Error(`unknown character ${key}`);
  const poses: [Parameters<typeof actionPose>[0], number, 'neutral' | 'happy' | 'surprised'][] = [['idle', 0.5, 'neutral'], ['wave', 0.6, 'happy'], ['surprise', 0.15, 'surprised']];
  let body = '';
  poses.forEach(([a, t, e], i) => {
    const d = drawCharacter(c.look, { pose: actionPose(a, t, 0.5, 2), expression: e, time: 0.5, identity: key });
    body += `<g transform="translate(${180 + i * 360} 900) scale(1.05)">${d.svg}</g>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1000" viewBox="0 0 1080 1000"><rect width="1080" height="1000" fill="#ece6d8"/>${body}<text x="540" y="975" text-anchor="middle" font-family="Poppins" font-weight="800" font-size="40" fill="#2b2b33">${escapeXml(c.title)}</text></svg>`;
  return rasterizePng(svg, width * 3);
}

export function propPreviewPng(key: string, width = 320): Buffer {
  const p = propDef(key);
  if (!p) throw new Error(`unknown prop ${key}`);
  const s = Math.min(1.6, 600 / Math.max(p.width, p.height));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800"><rect width="800" height="800" fill="#ece6d8"/><ellipse cx="400" cy="690" rx="${(p.width * s) / 2 + 20}" ry="18" fill="#000" opacity="0.12"/><g transform="translate(400 690) scale(${s})">${p.draw({ t: 0.6, phase: p.animations.length ? 0.6 : 0 })}</g></svg>`;
  return rasterizePng(svg, width);
}

export function environmentPreviewPng(key: string, width = 270): Buffer {
  const e = environmentDef(key);
  if (!e) throw new Error(`unknown environment ${key}`);
  const layers = e.layers(1).map((l) => l.svg).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">${layers}</svg>`;
  return rasterizePng(svg, width);
}

/**
 * Thumbnail candidates: a representative frame from the actual video plus bold SVG
 * typography. Three layouts. Vertical 1080×1920 (Shorts frame) — custom thumbnail
 * support for Shorts must be re-checked before publishing integration.
 */
export function thumbnailCandidates(cv: CompiledVideo, tl: Timeline, title: string, frames: number[]): { frame: number; layout: string; png: Buffer }[] {
  const words = title.toUpperCase().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last && (last + ' ' + w).length <= 14) lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  const text = lines.slice(0, 4);
  const layouts = ['top_band', 'bottom_block', 'diagonal_tag'];
  return frames.slice(0, 3).map((frame, i) => {
    const base = renderFrameSvg(cv, tl, frame, { captions: false, diagrams: false });
    const inner = base.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
    const layout = layouts[i % layouts.length]!;
    const size = 118;
    let overlay = '';
    const y0 = layout === 'top_band' ? 250 : layout === 'bottom_block' ? 1380 : 430;
    if (layout === 'top_band') overlay += `<rect x="0" y="${y0 - 150}" width="1080" height="${text.length * size * 1.05 + 110}" fill="#14131d" opacity="0.72"/>`;
    if (layout === 'bottom_block') overlay += `<rect x="50" y="${y0 - 130}" width="980" height="${text.length * size * 1.05 + 90}" rx="40" fill="#f2b84b" stroke="#14131d" stroke-width="12"/>`;
    const fill = layout === 'bottom_block' ? '#14131d' : '#ffffff';
    const tilt = layout === 'diagonal_tag' ? ' transform="rotate(-5 540 500)"' : '';
    overlay += `<g${tilt}>` + text.map((ln, li) => `<text x="540" y="${y0 + li * size * 1.05}" text-anchor="middle" font-family="Poppins" font-weight="800" font-size="${size}" fill="${li === text.length - 1 && layout !== 'bottom_block' ? '#f2b84b' : fill}" ${layout === 'bottom_block' ? '' : 'stroke="#14131d" stroke-width="22" paint-order="stroke" stroke-linejoin="round"'}>${escapeXml(ln)}</text>`).join('') + '</g>';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">${inner}${overlay}</svg>`;
    return { frame, layout, png: rasterizePng(svg, 1080) };
  });
}
