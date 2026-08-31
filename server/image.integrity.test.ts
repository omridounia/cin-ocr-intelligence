import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  auditDocumentCompletenessPixels,
  auditFieldPixels,
  hasLocalizedGlare,
} from "./image.integrity";

describe("image.integrity", () => {
  it("repère un éclat clair localisé sans confondre toute zone claire avec un reflet", () => {
    const width = 100;
    const height = 40;
    const channels = 3;
    const pixels = new Uint8Array(width * height * channels).fill(205);
    for (let y = 8; y < 34; y += 1) {
      for (let x = 42; x < 58; x += 1) {
        const offset = (y * width + x) * channels;
        pixels[offset] = 248;
        pixels[offset + 1] = 248;
        pixels[offset + 2] = 248;
      }
    }

    expect(hasLocalizedGlare(pixels, width, height, channels)).toBe(true);
    expect(
      hasLocalizedGlare(
        new Uint8Array(width * height * channels).fill(238),
        width,
        height,
        channels,
      ),
    ).toBe(false);
  });

  it("invalide seulement la date de naissance couverte par le reflet du spécimen 04", async () => {
    const image = await readFile(
      new URL("../test-data/04-cin-date-partielle.jpg", import.meta.url),
    );

    await expect(auditFieldPixels(image)).resolves.toEqual({
      nom: true,
      prénom: true,
      dateNaissance: false,
      numeroCIN: true,
      dateFinValidite: true,
    });
  });

  it("ne masque pas la date complète du spécimen surexposé mais lisible", async () => {
    const image = await readFile(
      new URL("../test-data/10-cin-surexposee.jpg", import.meta.url),
    );

    const audit = await auditFieldPixels(image);
    expect(audit.dateNaissance).toBe(true);
    expect(audit.dateFinValidite).toBe(true);
  });

  it("invalide le numéro partiellement masqué du spécimen 03", async () => {
    const image = await readFile(
      new URL("../test-data/03-cin-numero-masque.jpg", import.meta.url),
    );

    const audit = await auditFieldPixels(image);
    expect(audit.numeroCIN).toBe(false);
  });

  it("repère le contenu coupé sur le bord droit sans rejeter une carte complète", async () => {
    const incomplete = await readFile(
      new URL("../test-data/05-cin-coupee.jpg", import.meta.url),
    );
    const complete = await readFile(
      new URL("../test-data/11-cin-lina-bien-prise.jpg", import.meta.url),
    );

    await expect(auditDocumentCompletenessPixels(incomplete)).resolves.toBe(false);
    await expect(auditDocumentCompletenessPixels(complete)).resolves.toBe(true);
  });
});
