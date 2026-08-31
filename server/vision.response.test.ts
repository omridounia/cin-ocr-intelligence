import { describe, expect, it } from "vitest";
import {
  parseVisionResponse,
  VisionResponseError,
} from "./vision.response";

type ModelField = {
  value: string | null;
  status: "verified" | "uncertain";
  evidence: string | null;
};

function verified(value: string, evidence = value): ModelField {
  return { value, status: "verified", evidence };
}

function uncertain(evidence: string | null = null): ModelField {
  return { value: null, status: "uncertain", evidence };
}

function completeFields() {
  return {
    nom: verified("NOM SYNTHESE"),
    prénom: verified("PRENOM SYNTHESE"),
    dateNaissance: verified("2000-01-01", "01/01/2000"),
    numeroCIN: verified("ZZ000000"),
    dateFinValidite: verified("2030-12-31", "31/12/2030"),
  };
}

function modelResponse(
  fields: ReturnType<typeof completeFields>,
  classification: "cin" | "not-cin" | "unreadable" = "cin",
): string {
  return JSON.stringify({ classification, fields });
}

function expectVisionResponseError(
  callback: () => unknown,
  expectedCode: "INVALID_MODEL_JSON" | "INVALID_MODEL_SCHEMA",
): void {
  expect.assertions(2);

  try {
    callback();
  } catch (error) {
    expect(error).toBeInstanceOf(VisionResponseError);
    expect((error as VisionResponseError).code).toBe(expectedCode);
  }
}

describe("vision.response", () => {
  it("vérifie les cinq champs lorsque valeur, statut et preuve concordent", () => {
    const result = parseVisionResponse(modelResponse(completeFields()));

    expect(result.status).toBe("success");
    expect(result.fields).toEqual({
      nom: { value: "NOM SYNTHESE", status: "verified" },
      prénom: { value: "PRENOM SYNTHESE", status: "verified" },
      dateNaissance: { value: "2000-01-01", status: "verified" },
      numeroCIN: { value: "ZZ000000", status: "verified" },
      dateFinValidite: { value: "2030-12-31", status: "verified" },
    });
    expect(result.warnings).toEqual([]);
  });

  it("conserve les champs lisibles et passe en partial pour un champ incertain", () => {
    const fields = completeFields();
    fields.nom = uncertain("NOM PARTIEL");
    const result = parseVisionResponse(modelResponse(fields));

    expect(result.status).toBe("partial");
    expect(result.fields.nom).toEqual({ value: null, status: "uncertain" });
    expect(result.fields.prénom).toEqual({ value: "PRENOM SYNTHESE", status: "verified" });
    expect(result.warnings).toContain(
      "Le champ nom n'a pas pu être confirmé par une transcription visible complète.",
    );
  });

  it("refuse une année inventée quand la preuve ne montre que le jour et le mois", () => {
    const fields = completeFields();
    fields.dateNaissance = verified("1995-12-05", "05/12");
    fields.dateFinValidite = verified("2035-12-31", "Valable jusqu'au");
    const result = parseVisionResponse(modelResponse(fields));

    expect(result.status).toBe("partial");
    expect(result.fields.dateNaissance).toEqual({ value: null, status: "uncertain" });
    expect(result.fields.dateFinValidite).toEqual({ value: null, status: "uncertain" });
    expect(result.fields.numeroCIN).toEqual({ value: "ZZ000000", status: "verified" });
  });

  it("ne promeut jamais une valeur que le modèle déclare incertaine", () => {
    const fields = completeFields();
    fields.dateNaissance = {
      value: "1995-12-05",
      status: "uncertain",
      evidence: "05/12/1995",
    };
    const result = parseVisionResponse(modelResponse(fields));

    expect(result.status).toBe("partial");
    expect(result.fields.dateNaissance).toEqual({ value: null, status: "uncertain" });
  });

  it("refuse une valeur qui ne correspond pas à sa preuve", () => {
    const fields = completeFields();
    fields.nom = verified("ELALAMI", "EL ALAMI");
    fields.numeroCIN = verified("U1234567", "U1234561");
    const result = parseVisionResponse(modelResponse(fields));

    expect(result.status).toBe("partial");
    expect(result.fields.nom).toEqual({ value: null, status: "uncertain" });
    expect(result.fields.numeroCIN).toEqual({ value: null, status: "uncertain" });
  });

  it("traite une date impossible comme incertaine sans perdre les autres champs", () => {
    const fields = completeFields();
    fields.dateNaissance = verified("2000-02-30", "30/02/2000");
    const result = parseVisionResponse(modelResponse(fields));

    expect(result.status).toBe("partial");
    expect(result.fields.dateNaissance).toEqual({ value: null, status: "uncertain" });
    expect(result.fields.prénom.status).toBe("verified");
  });

  it("passe en unreadable quand aucun champ ne porte une preuve vérifiable", () => {
    const fields = {
      nom: uncertain(),
      prénom: uncertain(),
      dateNaissance: uncertain("05/12"),
      numeroCIN: uncertain(),
      dateFinValidite: uncertain(),
    };
    const result = parseVisionResponse(modelResponse(fields));

    expect(result.status).toBe("unreadable");
    expect(Object.values(result.fields).every((field) => field.status === "uncertain")).toBe(true);
  });

  it("mappe explicitement un document non-CIN vers not-cin", () => {
    const result = parseVisionResponse(modelResponse(completeFields(), "not-cin"));

    expect(result.status).toBe("not-cin");
    expect(result.document).toEqual({ type: "cin_marocaine", side: "recto", script: "latin" });
    expect(Object.values(result.fields).every((field) => field.status === "uncertain")).toBe(true);
  });

  it("respecte une classification unreadable", () => {
    const result = parseVisionResponse(modelResponse(completeFields(), "unreadable"));

    expect(result.status).toBe("unreadable");
    expect(Object.values(result.fields).every((field) => field.value === null)).toBe(true);
  });

  it("dégrade les anciennes valeurs brutes en champs incertains", () => {
    const result = parseVisionResponse(JSON.stringify({
      classification: "cin",
      fields: {
        nom: "NOM-SYNTHESE",
        prénom: "PRENOM-SYNTHESE",
        dateNaissance: "2000-01-01",
        numeroCIN: "ZZ000000",
        dateFinValidite: "2030-12-31",
      },
    }));

    expect(result.status).toBe("unreadable");
  });

  it("rejette une réponse qui n'est pas du JSON", () => {
    expectVisionResponseError(
      () => parseVisionResponse("ceci n'est pas du JSON"),
      "INVALID_MODEL_JSON",
    );
  });

  it("ignore une métadonnée inattendue sans perdre les champs vérifiés", () => {
    const result = parseVisionResponse(JSON.stringify({
      classification: "cin",
      fields: completeFields(),
      confidence: 100,
    }));

    expect(result.status).toBe("success");
    expect(result.fields.numeroCIN).toEqual({ value: "ZZ000000", status: "verified" });
  });

  it("conserve les champs visibles lorsqu'un autre champ est omis", () => {
    const { dateFinValidite: _omitted, ...visibleFields } = completeFields();
    const result = parseVisionResponse(JSON.stringify({
      classification: "cin",
      fields: visibleFields,
    }));

    expect(result.status).toBe("partial");
    expect(result.fields.nom).toEqual({ value: "NOM SYNTHESE", status: "verified" });
    expect(result.fields.numeroCIN).toEqual({ value: "ZZ000000", status: "verified" });
    expect(result.fields.dateFinValidite).toEqual({ value: null, status: "uncertain" });
  });

  it("tolère l'ancien statut partial tout en revalidant chaque preuve", () => {
    const fields = completeFields();
    fields.dateNaissance = verified("1995-12-05", "05/12");
    const result = parseVisionResponse(JSON.stringify({ status: "partial", fields }));

    expect(result.status).toBe("partial");
    expect(result.fields.nom).toEqual({ value: "NOM SYNTHESE", status: "verified" });
    expect(result.fields.dateNaissance).toEqual({ value: null, status: "uncertain" });
  });
});
