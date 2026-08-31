import { describe, expect, it } from "vitest";
import {
  computeWarpDimensions,
  defaultDocumentQuad,
  findDocumentQuadFromBackgroundPixels,
  hasPlausibleCinAspectRatio,
  hasVisibleDocumentMargins,
  isValidDocumentQuad,
  orderDocumentCorners,
  polygonArea,
  retainsDetectedDocumentCoverage,
  type DocumentQuad,
} from "./documentScanner.utils";

describe("documentScanner.utils", () => {
  it("ordonne les coins dans le sens haut-gauche, haut-droit, bas-droit, bas-gauche", () => {
    expect(orderDocumentCorners([
      { x: 590, y: 360 },
      { x: 30, y: 40 },
      { x: 610, y: 30 },
      { x: 20, y: 370 },
    ])).toEqual([
      { x: 30, y: 40 },
      { x: 610, y: 30 },
      { x: 590, y: 360 },
      { x: 20, y: 370 },
    ]);
  });

  it("crée une proposition manuelle sûre à l’intérieur de l’image", () => {
    const quad = defaultDocumentQuad(1000, 600);
    expect(isValidDocumentQuad(quad, 1000, 600)).toBe(true);
    expect(polygonArea(quad)).toBeGreaterThan(450_000);
  });

  it("refuse un quadrilatère dont les côtés se croisent", () => {
    const crossed: DocumentQuad = [
      { x: 20, y: 20 },
      { x: 580, y: 360 },
      { x: 580, y: 20 },
      { x: 20, y: 360 },
    ];
    expect(isValidDocumentQuad(crossed, 600, 380)).toBe(false);
  });

  it("limite la taille de sortie tout en conservant les proportions détectées", () => {
    const largeQuad: DocumentQuad = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 2000 },
      { x: 0, y: 2000 },
    ];
    expect(computeWarpDimensions(largeQuad, 2200)).toEqual({ width: 2200, height: 1100 });
  });

  it("refuse un cadrage vertical ou trop tronqué pour une CIN", () => {
    const truncatedQuad: DocumentQuad = [
      { x: 0, y: 0 },
      { x: 650, y: 0 },
      { x: 650, y: 600 },
      { x: 0, y: 600 },
    ];
    const cinShapedQuad: DocumentQuad = [
      { x: 0, y: 0 },
      { x: 856, y: 0 },
      { x: 856, y: 540 },
      { x: 0, y: 540 },
    ];

    expect(hasPlausibleCinAspectRatio(truncatedQuad)).toBe(false);
    expect(hasPlausibleCinAspectRatio(cinShapedQuad)).toBe(true);
  });

  it("refuse un trapèze plausible qui retire une grande partie du document détecté", () => {
    const detected: DocumentQuad = [
      { x: 40, y: 30 },
      { x: 1560, y: 30 },
      { x: 1560, y: 970 },
      { x: 40, y: 970 },
    ];
    const partialTrapezoid: DocumentQuad = [
      { x: 20, y: 50 },
      { x: 1120, y: 50 },
      { x: 1320, y: 950 },
      { x: 20, y: 950 },
    ];
    const slightlyInsideDetectedEdges: DocumentQuad = [
      { x: 50, y: 40 },
      { x: 1550, y: 40 },
      { x: 1550, y: 960 },
      { x: 50, y: 960 },
    ];
    const containingDetectedEdges: DocumentQuad = [
      { x: 10, y: 5 },
      { x: 1590, y: 5 },
      { x: 1590, y: 995 },
      { x: 10, y: 995 },
    ];
    const shiftedWithSimilarArea: DocumentQuad = [
      { x: 250, y: 20 },
      { x: 1810, y: 20 },
      { x: 1810, y: 980 },
      { x: 250, y: 980 },
    ];

    expect(hasPlausibleCinAspectRatio(partialTrapezoid)).toBe(true);
    expect(retainsDetectedDocumentCoverage(partialTrapezoid, detected)).toBe(false);
    expect(retainsDetectedDocumentCoverage(shiftedWithSimilarArea, detected)).toBe(false);
    expect(retainsDetectedDocumentCoverage(slightlyInsideDetectedEdges, detected)).toBe(true);
    expect(retainsDetectedDocumentCoverage(detected, detected)).toBe(true);
    expect(retainsDetectedDocumentCoverage(containingDetectedEdges, detected)).toBe(true);
  });

  it("exige une marge visible autour des quatre coins physiques", () => {
    const completeCard: DocumentQuad = [
      { x: 45, y: 30 },
      { x: 1550, y: 35 },
      { x: 1540, y: 965 },
      { x: 50, y: 970 },
    ];
    const cutAtRightAndBottom: DocumentQuad = [
      { x: 45, y: 30 },
      { x: 1600, y: 35 },
      { x: 1600, y: 1000 },
      { x: 50, y: 1000 },
    ];
    const tooTightlyFramed: DocumentQuad = [
      { x: 19, y: 12 },
      { x: 1581, y: 12 },
      { x: 1581, y: 988 },
      { x: 19, y: 988 },
    ];

    expect(hasVisibleDocumentMargins(completeCard, 1600, 1000)).toBe(true);
    expect(hasVisibleDocumentMargins(cutAtRightAndBottom, 1600, 1000)).toBe(false);
    expect(hasVisibleDocumentMargins(tooTightlyFramed, 1600, 1000)).toBe(false);
  });

  it("retrouve une carte pâle sur un fond blanc sans exiger un fond sombre", () => {
    const width = 400;
    const height = 300;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        const isCard = x >= 80 && x < 320 && y >= 75 && y < 226;
        pixels[index] = isCard ? 220 : 255;
        pixels[index + 1] = isCard ? 236 : 255;
        pixels[index + 2] = isCard ? 230 : 255;
        pixels[index + 3] = 255;
      }
    }

    const detected = findDocumentQuadFromBackgroundPixels(width, height, pixels);
    expect(detected).not.toBeNull();
    expect(detected && hasPlausibleCinAspectRatio(detected)).toBe(true);
    expect(detected && hasVisibleDocumentMargins(detected, width, height)).toBe(true);
  });
});
