import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { DOCUMENT_CONTEXT, emptyCinFields } from "../shared/cin.contract";
import { createApp } from "./app";
import { analyzeCinUpload } from "./cin.analysis";

vi.mock("./cin.analysis", () => ({
  analyzeCinUpload: vi.fn(),
}));

const analyzeCinUploadMock = vi.mocked(analyzeCinUpload);

const validInput = {
  fileName: "specimen-fictif.png",
  mimeType: "image/png",
  size: 12,
  dataUrl: "data:image/png;base64,iVBORw0KGgo=",
};

afterEach(() => {
  vi.resetAllMocks();
});

describe("API CIN", () => {
  it("expose un endpoint de santé", async () => {
    const response = await request(createApp()).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("délègue l’analyse et retourne un résultat structuré", async () => {
    analyzeCinUploadMock.mockResolvedValue({
      schemaVersion: "cin-reader.v1",
      engineVersion: "ocr-v1",
      document: DOCUMENT_CONTEXT,
      warnings: [],
      status: "success",
      fields: {
        prénom: { value: "AMINA", status: "verified" },
        nom: { value: "TESTEUR", status: "verified" },
        dateNaissance: { value: "2000-01-01", status: "verified" },
        numeroCIN: { value: "ZZ000000", status: "verified" },
        dateFinValidite: { value: "2030-12-31", status: "verified" },
      },
    });

    const response = await request(createApp()).post("/api/analyze").send(validInput);

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("success");
    expect(analyzeCinUploadMock).toHaveBeenCalledWith(validInput);
  });

  it.each([
    ["FILE_REJECTED", 400],
    ["OCR_UNAVAILABLE", 503],
    ["INTERNAL_ERROR", 500],
  ] as const)("associe %s au statut HTTP attendu", async (code, expectedStatus) => {
    analyzeCinUploadMock.mockResolvedValue({
      schemaVersion: "cin-reader.v1",
      engineVersion: "ocr-v1",
      document: DOCUMENT_CONTEXT,
      warnings: ["Erreur sûre."],
      status: "error",
      fields: emptyCinFields(),
      code,
    });

    const response = await request(createApp()).post("/api/analyze").send(validInput);

    expect(response.status).toBe(expectedStatus);
    expect(response.body.code).toBe(code);
  });

  it("rejette un JSON HTTP malformé sans appeler l’analyse métier", async () => {
    const response = await request(createApp())
      .post("/api/analyze")
      .set("Content-Type", "application/json")
      .send("{");

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("FILE_REJECTED");
    expect(analyzeCinUploadMock).not.toHaveBeenCalled();
  });
});
