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
        dateFinValidite: { value: null, status: "uncertain" },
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

  it("annule tous les champs et demande une nouvelle photo lorsque la CIN est coupée", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "success",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        prénom: { value: "LINA", status: "verified" },
        nom: { value: "IDRISSI", status: "verified" },
        dateNaissance: { value: "1995-07-29", status: "verified" },
        numeroCIN: { value: "A749204", status: "verified" },
        dateFinValidite: { value: "2032-08-18", status: "verified" },
      },
    });
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision").mockResolvedValue({
      documentClassification: "cin",
      documentCompleteness: "incomplete",
      nom: { fullyVisible: true, transcription: "IDRISSI" },
      prénom: { fullyVisible: true, transcription: "LINA" },
      dateNaissance: { fullyVisible: true, transcription: "29/07/1995" },
      numeroCIN: { fullyVisible: true, transcription: "A749204" },
      dateFinValidite: { fullyVisible: true, transcription: "18/08/2032" },
    });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "unreadable",
      warnings: [expect.stringContaining("Importez une nouvelle photo")],
      fields: {
        prénom: { value: null, status: "uncertain" },
        nom: { value: null, status: "uncertain" },
        dateNaissance: { value: null, status: "uncertain" },
        numeroCIN: { value: null, status: "uncertain" },
        dateFinValidite: { value: null, status: "uncertain" },
      },
    });
  });

  it("conserve une CIN redressée lorsque la vision confirme sa complétude malgré un faux signal de bord", async () => {
    vi.spyOn(uploadValidation, "validateUpload").mockReturnValue(validUpload());
    vi.spyOn(ollamaVision, "analyzeImageWithLocalVision").mockResolvedValue("{}");
    vi.spyOn(visionResponse, "parseVisionResponse").mockReturnValue({
      schemaVersion: "cin-reader.v1",
      status: "success",
      document: { type: "cin_marocaine", side: "recto", script: "latin" },
      engineVersion: "ocr-v1",
      warnings: [],
      fields: {
        prénom: { value: "AMINE", status: "verified" },
        nom: { value: "BERRADA", status: "verified" },
        dateNaissance: { value: "1988-09-02", status: "verified" },
        numeroCIN: { value: "W223758", status: "verified" },
        dateFinValidite: { value: "2033-06-14", status: "verified" },
      },
    });
    vi.spyOn(ollamaVision, "auditFieldVisibilityWithLocalVision").mockResolvedValue({
      documentClassification: "cin",
      documentCompleteness: "complete",
      identityLine1: { fullyVisible: true, transcription: "AMINE" },
      identityLine2: { fullyVisible: true, transcription: "BERRADA" },
      prénom: { fullyVisible: true, transcription: "AMINE" },
      nom: { fullyVisible: true, transcription: "BERRADA" },
      dateNaissance: { fullyVisible: true, transcription: "02/09/1988" },
      numeroCIN: { fullyVisible: true, transcription: "W223758" },
      dateFinValidite: { fullyVisible: true, transcription: "14/06/2033" },
    });
    vi.spyOn(imageIntegrity, "auditFieldPixels").mockResolvedValue({
      nom: true,
      prénom: true,
      dateNaissance: true,
      numeroCIN: true,
      dateFinValidite: true,
    });
    vi.spyOn(imageIntegrity, "auditDocumentCompletenessPixels").mockResolvedValue(false);

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "success",
      fields: {
        prénom: { value: "AMINE", status: "verified" },
        nom: { value: "BERRADA", status: "verified" },
        dateNaissance: { value: "1988-09-02", status: "verified" },
        numeroCIN: { value: "W223758", status: "verified" },
        dateFinValidite: { value: "2033-06-14", status: "verified" },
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

  it("retire chacun des cinq champs qui échoue à la seconde lecture", async () => {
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
      status: "unreadable",
      fields: {
        nom: { value: null, status: "uncertain" },
        prénom: { value: null, status: "uncertain" },
        dateNaissance: { value: null, status: "uncertain" },
        numeroCIN: { value: null, status: "uncertain" },
        dateFinValidite: { value: null, status: "uncertain" },
      },
    });
  });

  it("retire un champ transcrit lorsque son intégrité visuelle est compromise", async () => {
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
      numeroCIN: true,
      dateFinValidite: true,
    });

    await expect(analyzeCinUpload({})).resolves.toMatchObject({
      status: "partial",
      fields: {
        dateNaissance: { value: null, status: "uncertain" },
      },
      warnings: [
        "La date de naissance n'a pas été confirmée par la seconde lecture optique.",
      ],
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
        numeroCIN: { fullyVisible: false, transcription: null },
        dateFinValidite: { fullyVisible: true, transcription: "30/11/2034" },
      })
      .mockResolvedValueOnce({
        identityLine1: { fullyVisible: true, transcription: "YASMINE" },
        identityLine2: { fullyVisible: true, transcription: "EL MANSOURI" },
        nom: { fullyVisible: true, transcription: "YASMINE" },
        prénom: { fullyVisible: true, transcription: "EL MANSOURI" },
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
