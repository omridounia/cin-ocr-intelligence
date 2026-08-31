import { describe, expect, it } from "vitest";
import { findSimpleCropRectFromPixels } from "./documentPreparation";

function pixelsWithContent(width: number, height: number, content: { x: number; y: number; width: number; height: number }): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = content.y; y < content.y + content.height; y += 1) {
    for (let x = content.x; x < content.x + content.width; x += 1) {
      const index = (y * width + x) * 4;
      pixels[index] = 225;
      pixels[index + 1] = 225;
      pixels[index + 2] = 225;
      pixels[index + 3] = 255;
    }
  }
  return pixels;
}

describe("documentPreparation", () => {
  it("retire les marges uniformes autour d’un support sans modifier sa géométrie", () => {
    const crop = findSimpleCropRectFromPixels(400, 260, pixelsWithContent(400, 260, { x: 60, y: 30, width: 280, height: 190 }));
    expect(crop.x).toBeLessThanOrEqual(60);
    expect(crop.y).toBeLessThanOrEqual(30);
    expect(crop.x + crop.width).toBeGreaterThanOrEqual(340);
    expect(crop.y + crop.height).toBeGreaterThanOrEqual(220);
  });

  it("préserve l’image complète lorsque le support occupe déjà presque tout le cadre", () => {
    expect(findSimpleCropRectFromPixels(400, 260, pixelsWithContent(400, 260, { x: 8, y: 7, width: 384, height: 246 }))).toEqual({ x: 0, y: 0, width: 400, height: 260 });
  });

  it("ne déduit aucun recadrage quand le fond ne contient pas de support exploitable", () => {
    expect(findSimpleCropRectFromPixels(320, 200, new Uint8ClampedArray(320 * 200 * 4))).toEqual({ x: 0, y: 0, width: 320, height: 200 });
  });
});
