import { Resvg } from '@resvg/resvg-js';
import { fontFiles } from './fonts.js';

let fonts: string[] | undefined;

/** SVG → raw RGBA pixels at exactly width×height (resvg, CPU, deterministic). */
export function rasterizeRgba(svg: string, width: number): { pixels: Buffer; width: number; height: number } {
  fonts ??= fontFiles();
  const r = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: { fontFiles: fonts, loadSystemFonts: false, defaultFontFamily: 'Poppins' },
    shapeRendering: 2,
    textRendering: 1,
    imageRendering: 0,
  });
  const img = r.render();
  return { pixels: Buffer.from(img.pixels), width: img.width, height: img.height };
}

export function rasterizePng(svg: string, width: number): Buffer {
  fonts ??= fontFiles();
  return Buffer.from(
    new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { fontFiles: fonts, loadSystemFonts: false, defaultFontFamily: 'Poppins' } }).render().asPng(),
  );
}
