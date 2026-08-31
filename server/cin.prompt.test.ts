import { describe, expect, it } from "vitest";
import {
  buildCinExtractionPrompt,
  CIN_VISION_MODEL,
  CIN_VISION_PROMPT_VERSION,
  DEFAULT_CIN_VISION_MODEL,
} from "./cin.prompt";

describe("cin.prompt", () => {
  it("versionne explicitement le prompt anti-hallucination et le modèle local", () => {
    expect(CIN_VISION_PROMPT_VERSION).toBe("cin-v7");
    expect(DEFAULT_CIN_VISION_MODEL).toBe("gemma3:4b");
    expect(CIN_VISION_MODEL).toBe("gemma3:4b");
  });

  it("impose le périmètre latin et l'absence d'invention", () => {
    const prompt = buildCinExtractionPrompt();

    expect(prompt).toContain("caractères latins");
    expect(prompt).toContain("Ignore totalement l'arabe");
    expect(prompt).toContain("n'invente aucune information");
    expect(prompt).toContain("retourne la valeur null");
  });

  it("exige un JSON strict avec cinq champs, statuts et preuves", () => {
    const prompt = buildCinExtractionPrompt();

    expect(prompt).toContain("sans clé supplémentaire");
    expect(prompt).toContain('"classification"');
    expect(prompt).toContain('"nom"');
    expect(prompt).toContain('"prénom"');
    expect(prompt).toContain('"dateNaissance"');
    expect(prompt).toContain('"numeroCIN"');
    expect(prompt).toContain('"dateFinValidite"');
    expect(prompt).toContain('"status"');
    expect(prompt).toContain('"evidence"');
    expect(prompt).toContain('"not-cin"');
    expect(prompt).toContain('"unreadable"');
  });

  it("interdit explicitement de compléter une date partielle", () => {
    const prompt = buildCinExtractionPrompt();

    expect(prompt).toContain("jour, le mois et l'année à quatre chiffres");
    expect(prompt).toContain('si l\'image montre seulement "05/12", retourne la valeur null');
    expect(prompt).toContain("n'ajoute jamais une année");
    expect(prompt).toContain("zone blanche brillante");
    expect(prompt).toContain("huit chiffres non masqués");
    expect(prompt).toContain("preuve exacte");
  });

  it("distingue une CIN d'une autre carte comportant un portrait", () => {
    const prompt = buildCinExtractionPrompt();

    expect(prompt).toContain("ROYAUME DU MAROC");
    expect(prompt).toContain("CARTE NATIONALE D'IDENTITE");
    expect(prompt).toContain("carte de bibliothèque");
    expect(prompt).toContain("n'est jamais une CIN");
  });
});
