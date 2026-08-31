import { describe, expect, it } from "vitest";
import { analysisErrorNotice, chooseSafeDocumentCropRect, dataUrlByteLength, resultSummary, shouldAutoRotateToLandscape } from "./App";

describe("dataUrlByteLength", () => {
  it("calcule la taille binaire du PNG recadré envoyé au serveur", () => {
    expect(dataUrlByteLength("data:image/png;base64,QUJDRA==")).toBe(4);
  });

  it("refuse un Data URL qui ne contient pas de payload base64 valide", () => {
    expect(dataUrlByteLength("data:image/png;base64,AB?D")).toBeNull();
  });

  it("explique un rejet d’import sans l’attribuer au prompt", () => {
    expect(analysisErrorNotice("FILE_REJECTED")).toContain("contrôle de cohérence");
  });

  it("résume les états métier sans prétendre qu’une donnée est disponible", () => {
    expect(resultSummary("success")).toMatchObject({ title: "Lecture terminée", tone: "success" });
    expect(resultSummary("unreadable")).toMatchObject({ title: "Lecture non exploitable", tone: "warning" });
    expect(resultSummary("idle")).toMatchObject({ title: "En attente d’un spécimen", tone: "quiet" });
  });

  it("préserve intégralement les bords d’une image déjà au format proche d’une carte", () => {
    expect(chooseSafeDocumentCropRect(650, 390, { x: 68, y: 14, width: 566, height: 358 })).toEqual({ x: 0, y: 0, width: 650, height: 390 });
  });

  it("ajoute une marge protectrice autour d’un support détecté dans une image plus large", () => {
    const crop = chooseSafeDocumentCropRect(1920, 1080, { x: 300, y: 200, width: 1200, height: 700 });
    expect(crop).not.toBeNull();
    expect(crop?.x).toBeLessThanOrEqual(180);
    expect(crop ? crop.x + crop.width : 0).toBeGreaterThanOrEqual(1620);
  });

  it("réoriente seulement une photo encore verticale après lecture EXIF", () => {
    expect(shouldAutoRotateToLandscape(1200, 1800)).toBe(true);
    expect(shouldAutoRotateToLandscape(1800, 1200)).toBe(false);
    expect(shouldAutoRotateToLandscape(1800, 1200, "portrait")).toBe(true);
    expect(shouldAutoRotateToLandscape(1000, 1000)).toBe(false);
  });
});
