import { describe, expect, it } from "vitest";
import {
  cinAnalysisSchema,
  cinFieldsSchema,
  DOCUMENT_CONTEXT,
  emptyCinFields,
} from "./cin.contract";

const verified = (value: string) => ({ value, status: "verified" as const });
const uncertain = { value: null, status: "uncertain" as const };

describe("cin.contract", () => {
  it("accepte les cinq champs structurés dans un résultat success", () => {
    const result = cinAnalysisSchema.safeParse({
      schemaVersion: "cin-reader.v1",
      status: "success",
      document: DOCUMENT_CONTEXT,
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        nom: verified("EL AMRANI"),
        prénom: verified("DOUNIA"),
        dateNaissance: verified("1998-08-04"),
        numeroCIN: verified("AB123456"),
        dateFinValidite: verified("2030-05-18"),
      },
    });

    expect(result.success).toBe(true);
  });

  it("accepte l’état not-cin uniquement avec cinq champs incertains", () => {
    const result = cinAnalysisSchema.safeParse({
      schemaVersion: "cin-reader.v1",
      status: "not-cin",
      document: DOCUMENT_CONTEXT,
      engineVersion: "ocr-v1",
      warnings: ["Le support ne correspond pas au périmètre attendu."],
      fields: emptyCinFields(),
    });

    expect(result.success).toBe(true);
  });

  it("rejette un champ vérifié qui porterait une valeur nulle", () => {
    const result = cinFieldsSchema.safeParse({
      nom: { value: null, status: "verified" },
      prénom: uncertain,
      dateNaissance: uncertain,
      numeroCIN: uncertain,
      dateFinValidite: uncertain,
    });

    expect(result.success).toBe(false);
  });

  it("rejette un numéro CIN hors du format autorisé", () => {
    const result = cinFieldsSchema.safeParse({
      nom: verified("TEST"),
      prénom: verified("TEST"),
      dateNaissance: verified("2000-01-01"),
      numeroCIN: verified("NUMERO-INVENTE"),
      dateFinValidite: verified("2030-01-01"),
    });

    expect(result.success).toBe(false);
  });

  it("rejette un numéro CIN tronqué à seulement quatre chiffres", () => {
    const result = cinFieldsSchema.safeParse({
      nom: verified("OUAZZANI"),
      prénom: verified("SALMA"),
      dateNaissance: verified("1997-12-25"),
      numeroCIN: verified("A9235"),
      dateFinValidite: verified("2035-05-07"),
    });

    expect(result.success).toBe(false);
  });

  it("rejette une clé inattendue dans les champs OCR", () => {
    const result = cinFieldsSchema.safeParse({
      nom: uncertain,
      prénom: uncertain,
      dateNaissance: uncertain,
      numeroCIN: uncertain,
      dateFinValidite: uncertain,
      confiance: 99,
    });

    expect(result.success).toBe(false);
  });

  it("exige un code d’erreur sûr pour l’état error", () => {
    const result = cinAnalysisSchema.safeParse({
      schemaVersion: "cin-reader.v1",
      status: "error",
      document: DOCUMENT_CONTEXT,
      engineVersion: "ocr-v1",
      warnings: ["Le moteur de vision local est indisponible."],
      fields: emptyCinFields(),
      code: "OCR_UNAVAILABLE",
    });

    expect(result.success).toBe(true);
  });
});
