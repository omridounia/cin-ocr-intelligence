import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeCinUpload } from "./cin.analysis";
import * as ollamaVision from "./ollama.vision";
import * as imageIntegrity from "./image.integrity";
import * as uploadValidation from "./upload.validation";
import * as visionResponse from "./vision.response";

function validUpload(): uploadValidation.ValidatedUpload {
  return {
    fileName: "specimen-fictif.png",
    mimeType: "image/png",
    size: 12,
    buffer: Buffer.from("image-fictive"),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("cin.analysis", () => {
  it("enchaîne la validation, la vision locale et le parseur strict", async () => {
    const input = { fichier: "fictif" };
    const modelText = '{"classification":"cin"}';
    const expectedAnalysis = {
      schemaVersion: "cin-reader.v1" as const,
      status: "success" as const,
      document: { type: "cin_marocaine", side: "recto", script: "latin" } as const,
      engineVersion: "ocr-v1" as const,
      warnings: [] as string[],
      fields: {
        nom: { value: "TESTEUR", status: "verified" as const },
        prénom: { value: "AMINA", status: "verified" as const },
        dateNaissance: { value: "2000-01-01", status: "verified" as const },
        numeroCIN: { value: "ZZ000000", status: "verified" as const },
        dateFinValidite: { value: "2030-12-31", status: "verified" as const },
      },
    };

    const uploadSpy = vi
      .spyOn(uploadValidation, "validateUpload")
      .mockReturnValue(validUpload());
    const visionSpy = vi
      .spyOn(ollamaVision, "analyzeImageWithLocalVision")
      .mockResolvedValue(modelText);
    const parserSpy = vi
      .spyOn(visionResponse, "parseVisionResponse")
      .mockReturnValue(expectedAnalysis);
    const auditSpy = vi
      .spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision")
      .mockResolvedValue({
        nom: { fullyVisible: true, transcription: "TESTEUR" },
        prénom: { fullyVisible: true, transcription: "A MINA" },
        dateNaissance: { fullyVisible: true, transcription: "01/01/2000" },
        numeroCIN: { fullyVisible: true, transcription: "ZZ000000" },
        dateFinValidite: { fullyVisible: true, transcription: "31/12/2030" },
      });
    const integrityAuditSpy = vi
      .spyOn(imageIntegrity, "auditFieldPixels")
      .mockResolvedValue({
        nom: true,
        prénom: true,
        dateNaissance: true,
        numeroCIN: true,
        dateFinValidite: true,
      });

    await expect(analyzeCinUpload(input)).resolves.toEqual(expectedAnalysis);
    expect(uploadSpy).toHaveBeenCalledWith(input);
    expect(visionSpy).toHaveBeenCalledWith(Buffer.from("image-fictive"));
    expect(parserSpy).toHaveBeenCalledWith(modelText);
    expect(auditSpy).toHaveBeenCalledWith(Buffer.from("image-fictive"));
    expect(integrityAuditSpy).toHaveBeenCalledWith(Buffer.from("image-fictive"));
  });

  it("complète une première extraction partielle avec une seconde lecture principale", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision")
      .mockResolvedValueOnce("première lecture")
      .mockResolvedValueOnce("seconde lecture");
    vi.spyOn(visionResponse, "parseVisionResponse")
      .mockReturnValueOnce({
        schemaVersion: "cin-reader.v1",
        status: "partial",
        document: { type: "cin_marocaine", side: "recto", script: "latin" },
        engineVersion: "ocr-v1",
        warnings: ["Le champ nom n'a pas pu être confirmé par une transcription visible complète."],
        fields: {
          nom: { value: null, status: "uncertain" },
          prénom: { value: "YASMINE", status: "verified" },
          dateNaissance: { value: "1994-04-17", status: "verified" },
          numeroCIN: { value: "D112387", status: "verified" },
          dateFinValidite: { value: "2034-11-30", status: "verified" },
        },
      })
      .mockReturnValueOnce({
        schemaVersion: "cin-reader.v1",
        status: "success",
        document: { type: "cin_marocaine", side: "recto", script: "latin" },
        engineVersion: "ocr-v1",
        warnings: [],
        fields: {
          nom: { value: "EL MANSOURI", status: "verified" },
          prénom: { value: "YASMINE", status: "verified" },
          dateNaissance: { value: "1994-04-17", status: "verified" },
          numeroCIN: { value: "D112387", status: "verified" },
          dateFinValidite: { value: "2034-11-30", status: "verified" },
        },
      });
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision").mockResolvedValue({
      identityLine1: { fullyVisible: true, transcription: "YASMINE" },
      identityLine2: { fullyVisible: true, transcription: "EL MANSOURI" },
      nom: { fullyVisible: true, transcription: "EL MANSOURI" },
      prénom: { fullyVisible: true, transcription: "YASMINE" },
      dateNaissance: { fullyVisible: true, transcription: "17/04/1994" },
      numeroCIN: { fullyVisible: true, transcription: "D112387" },
      dateFinValidite: { fullyVisible: true, transcription: "30/11/2034" },
    });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "success",
      warnings: [],
      fields: {
        nom: { value: "EL MANSOURI", status: "verified" },
        prénom: { value: "YASMINE", status: "verified" },
        numeroCIN: { value: "D112387", status: "verified" },
      },
    });
  });

  it("annule tous les champs lorsqu'une seconde lecture identifie un autre type de carte", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "partial",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        nom: { value: "RAYANE HADDAD", status: "verified" },
        prénom: { value: "RAYANE", status: "verified" },
        dateNaissance: { value: null, status: "uncertain" },
        numeroCIN: { value: null, status: "uncertain" },
        dateFinValidite: { value: "2030-12-31", status: "verified" },
      },
    });
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision").mockResolvedValue({
      documentClassification: "not-cin",
      nom: { fullyVisible: true, transcription: "RAYANE HADDAD" },
      prénom: null,
      dateNaissance: null,
      numeroCIN: null,
      dateFinValidite: null,
    });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "not-cin",
      fields: {
        nom: { value: null, status: "uncertain" },
        prénom: { value: null, status: "uncertain" },
        dateNaissance: { value: null, status: "uncertain" },
        numeroCIN: { value: null, status: "uncertain" },
        dateFinValidite: { value: null, status: "uncertain" },
      },
    });
  });

  it("rejette un fichier avant tout appel au moteur local", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockImplementation(() => {
      throw new uploadValidation.UploadValidationError(
        "INVALID_INPUT",
        "Fichier invalide.",
      );
    });
    const visionSpy = vi.spyOn(ollamaVision, "analyzeImageWithLocalVision");

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "error",
      code: "FILE_REJECTED",
      fields: {
        nom: { value: null, status: "uncertain" },
        prénom: { value: null, status: "uncertain" },
        dateNaissance: { value: null, status: "uncertain" },
        numeroCIN: { value: null, status: "uncertain" },
        dateFinValidite: { value: null, status: "uncertain" },
      },
    });
    expect(visionSpy).not.toHaveBeenCalled();
  });

  it("retourne une erreur sûre lorsque le moteur local est indisponible", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockRejectedValue(
      new ollamaVision.OllamaVisionError(
        "OLLAMA_UNAVAILABLE",
        "Moteur local indisponible.",
      ),
    );

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "error",
      code: "OCR_UNAVAILABLE",
    });
  });

  it("distingue une réponse Ollama invalide d'un moteur indisponible", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockRejectedValue(
      new ollamaVision.OllamaVisionError(
        "OLLAMA_INVALID_RESPONSE",
        "Génération interrompue.",
      ),
    );

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "error",
      code: "INTERNAL_ERROR",
    });
  });

  it("conserve les champs textuels lisibles et exige une date entièrement visible", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "success",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        nom: { value: "TESTEUR", status: "verified" },
        prénom: { value: "AMINA", status: "verified" },
        dateNaissance: { value: "2000-01-01", status: "verified" },
        numeroCIN: { value: "ZZ000000", status: "verified" },
        dateFinValidite: { value: "2030-12-31", status: "verified" },
      },
    });
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision").mockResolvedValue({
      nom: { fullyVisible: false, transcription: "TEST" },
      prénom: null,
      dateNaissance: { fullyVisible: true, transcription: "01/01" },
      numeroCIN: { fullyVisible: true, transcription: "ZZ000001" },
      dateFinValidite: { fullyVisible: false, transcription: "31/12/2030" },
    });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "partial",
      fields: {
        nom: { value: "TESTEUR", status: "verified" },
        prénom: { value: "AMINA", status: "verified" },
        dateNaissance: { value: null, status: "uncertain" },
        numeroCIN: { value: "ZZ000000", status: "verified" },
        dateFinValidite: { value: null, status: "uncertain" },
      },
    });
  });

  it("retire les champs dont l'intégrité visuelle est compromise", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "success",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        nom: { value: "TESTEUR", status: "verified" },
        prénom: { value: "AMINA", status: "verified" },
        dateNaissance: { value: "2000-01-01", status: "verified" },
        numeroCIN: { value: "ZZ000000", status: "verified" },
        dateFinValidite: { value: "2030-12-31", status: "verified" },
      },
    });
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision").mockResolvedValue({
      nom: { fullyVisible: true, transcription: "TESTEUR" },
      prénom: { fullyVisible: true, transcription: "AMINA" },
      dateNaissance: { fullyVisible: true, transcription: "01/01/2000" },
      numeroCIN: { fullyVisible: true, transcription: "ZZ000000" },
      dateFinValidite: { fullyVisible: true, transcription: "31/12/2030" },
    });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: false,
      numeroCIN: false,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "partial",
      fields: {
        dateNaissance: { value: null, status: "uncertain" },
        numeroCIN: { value: null, status: "uncertain" },
      },
      warnings: expect.arrayContaining([
        "La date de naissance n'a pas été confirmée par la seconde lecture optique.",
        "Le numéro CIN n'a pas été confirmé par la seconde lecture optique.",
      ]),
    });
  });

  it("relance une fois la transcription d'un champ intact rejeté ponctuellement", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "success",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        nom: { value: "YASMINE", status: "verified" },
        prénom: { value: "EL MANSOURI", status: "verified" },
        dateNaissance: { value: "1994-04-17", status: "verified" },
        numeroCIN: { value: "D112387", status: "verified" },
        dateFinValidite: { value: "2034-11-30", status: "verified" },
      },
    });
    const transcriptionSpy = vi
      .spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision")
      .mockResolvedValueOnce({
        identityLine1: null,
        identityLine2: null,
        nom: { fullyVisible: false, transcription: null },
        prénom: { fullyVisible: false, transcription: null },
        dateNaissance: { fullyVisible: true, transcription: "17/04/1994" },
        numeroCIN: { fullyVisible: false, transcription: "D112387" },
        dateFinValidite: { fullyVisible: true, transcription: "30/11/2034" },
      })
      .mockResolvedValueOnce({
        identityLine1: { fullyVisible: true, transcription: "YASMINE" },
        identityLine2: { fullyVisible: true, transcription: "EL MANSOURI" },
        nom: { fullyVisible: true, transcription: "YASMINE" },
        prénom: { fullyVisible: true, transcription: "EL MANSOURI" },
        dateNaissance: { fullyVisible: true, transcription: "17/04/1994" },
        numeroCIN: { fullyVisible: false, transcription: "D112387" },
        dateFinValidite: { fullyVisible: true, transcription: "30/11/2034" },
      });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "success",
      fields: {
        nom: { value: "EL MANSOURI", status: "verified" },
        prénom: { value: "YASMINE", status: "verified" },
        numeroCIN: { value: "D112387", status: "verified" },
      },
    });
    expect(transcriptionSpy).toHaveBeenCalledTimes(2);
  });

  it("rétablit le nom de famille et le prénom lorsque l'extraction inverse les deux lignes", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "success",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        nom: { value: "YASMINE", status: "verified" },
        prénom: { value: "EL MANSOURI", status: "verified" },
        dateNaissance: { value: "1994-04-17", status: "verified" },
        numeroCIN: { value: "D112387", status: "verified" },
        dateFinValidite: { value: "2034-11-30", status: "verified" },
      },
    });
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision").mockResolvedValue({
      identityLine1: { fullyVisible: true, transcription: "YASMINE" },
      identityLine2: { fullyVisible: true, transcription: "EL MANSOURI" },
      nom: { fullyVisible: true, transcription: "EL MANSOURI" },
      prénom: { fullyVisible: true, transcription: "YASMINE" },
      dateNaissance: { fullyVisible: true, transcription: "17/04/1994" },
      numeroCIN: { fullyVisible: true, transcription: "D112387" },
      dateFinValidite: { fullyVisible: true, transcription: "30/11/2034" },
    });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "success",
      fields: {
        nom: { value: "EL MANSOURI", status: "verified" },
        prénom: { value: "YASMINE", status: "verified" },
      },
    });
  });

  it("confirme l'identité lorsque deux lectures incertaines transcrivent exactement les mêmes lignes", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "success",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        nom: { value: "LINA", status: "verified" },
        prénom: { value: "IDRISSI", status: "verified" },
        dateNaissance: { value: "1995-07-29", status: "verified" },
        numeroCIN: { value: "A749204", status: "verified" },
        dateFinValidite: { value: "2032-08-18", status: "verified" },
      },
    });
    const uncertainIdentityAudit = {
      identityLine1: { fullyVisible: false, transcription: "LINA" },
      identityLine2: { fullyVisible: false, transcription: "IDRISSI" },
      nom: { fullyVisible: false, transcription: "IDRISSI" },
      prénom: { fullyVisible: false, transcription: "LINA" },
      dateNaissance: { fullyVisible: true, transcription: "29/07/1995" },
      numeroCIN: { fullyVisible: true, transcription: "A749204" },
      dateFinValidite: { fullyVisible: true, transcription: "18/08/2032" },
    };
    const transcriptionSpy = vi
      .spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision")
      .mockResolvedValueOnce(uncertainIdentityAudit)
      .mockResolvedValueOnce(uncertainIdentityAudit);
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "success",
      fields: {
        nom: { value: "IDRISSI", status: "verified" },
        prénom: { value: "LINA", status: "verified" },
      },
    });
    expect(transcriptionSpy).toHaveBeenCalledTimes(2);
  });

  it("récupère un nom et un numéro omis par la première lecture lorsque l'audit les voit entièrement", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "partial",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [
        "Le champ nom n'a pas pu être confirmé par une transcription visible complète.",
        "Le champ numeroCIN n'a pas pu être confirmé par une transcription visible complète.",
      ],
      fields: {
        nom: { value: null, status: "uncertain" },
        prénom: { value: "LINA", status: "verified" },
        dateNaissance: { value: "1995-07-29", status: "verified" },
        numeroCIN: { value: null, status: "uncertain" },
        dateFinValidite: { value: "2032-08-18", status: "verified" },
      },
    });
    const audit = {
      identityLine1: { fullyVisible: true, transcription: "LINA" },
      identityLine2: { fullyVisible: false, transcription: "IDRISSI" },
      nom: { fullyVisible: false, transcription: "IDRISSI" },
      prénom: { fullyVisible: true, transcription: "LINA" },
      dateNaissance: { fullyVisible: true, transcription: "29/07/1995" },
      numeroCIN: { fullyVisible: false, transcription: "A749204" },
      dateFinValidite: { fullyVisible: true, transcription: "18/08/2032" },
    };
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision")
      .mockResolvedValueOnce(audit)
      .mockResolvedValueOnce({
        ...audit,
        identityLine2: null,
        nom: null,
        numeroCIN: null,
      });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "success",
      warnings: [],
      fields: {
        nom: { value: "IDRISSI", status: "verified" },
        prénom: { value: "LINA", status: "verified" },
        numeroCIN: { value: "A749204", status: "verified" },
      },
    });
  });

  it("ne récupère pas une date que deux lectures disent non entièrement visible", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "partial",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [
        "Le champ dateNaissance n'a pas pu être confirmé par une transcription visible complète.",
      ],
      fields: {
        nom: { value: "EL ALAMI", status: "verified" },
        prénom: { value: "ZAINEB", status: "verified" },
        dateNaissance: { value: null, status: "uncertain" },
        numeroCIN: { value: "U1234567", status: "verified" },
        dateFinValidite: { value: "2029-07-22", status: "verified" },
      },
    });
    const audit = {
      identityLine1: { fullyVisible: true, transcription: "ZAINEB" },
      identityLine2: { fullyVisible: true, transcription: "EL ALAMI" },
      nom: { fullyVisible: true, transcription: "EL ALAMI" },
      prénom: { fullyVisible: true, transcription: "ZAINEB" },
      dateNaissance: { fullyVisible: false, transcription: "05/12/1983" },
      numeroCIN: { fullyVisible: true, transcription: "U1234567" },
      dateFinValidite: { fullyVisible: true, transcription: "22/07/2029" },
    };
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision").mockResolvedValue(audit);
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "partial",
      fields: {
        dateNaissance: { value: null, status: "uncertain" },
      },
    });
  });

  it("masque une réponse invalide du modèle derrière une erreur interne sûre", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue(
      "réponse malformée",
    );
    vi.spyOn(visionResponse, "parseVisionResponse").mockImplementation(() => {
      throw new visionResponse.VisionResponseError(
        "INVALID_MODEL_JSON",
        "JSON invalide.",
      );
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "error",
      code: "INTERNAL_ERROR",
    });
  });
});
