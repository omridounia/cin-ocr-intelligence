import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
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

  it("valide les cinq zones d'un spécimen complet et lisible", async () => {
    const image = await readFile(
      new URL("../test-data/01-cin-complete-frontale.jpg", import.meta.url),
    );

    await expect(auditFieldPixels(image)).resolves.toEqual({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });
  });

  it("ne confond pas un masque uniforme avec un reflet localisé", async () => {
    const image = await readFile(
      new URL("../test-data/03-cin-numero-masque.jpg", import.meta.url),
    );

    const audit = await auditFieldPixels(image);
    // La non-publication du numéro masqué reste assurée par les preuves
    // de transcription. Ce contrôle de pixels vise uniquement les reflets.
    expect(audit.numeroCIN).toBe(true);
  });

});
