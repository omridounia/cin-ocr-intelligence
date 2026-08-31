import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeImageWithLocalVision,
  auditFieldVisibilityWithLocalVision,
  getLocalVisionEngineStatus,
} from "./ollama.vision";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ollama.vision", () => {
  it("envoie l'image en base64, le prompt et le modèle local à Ollama", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        done: true,
        message: {
          content: '{"classification":"cin","fields":{"nom":null,"prénom":null,"dateNaissance":null,"numeroCIN":null,"dateFinValidite":null}}',
        },
      }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(analyzeImageWithLocalVision(Buffer.from("image-fictive")))
      .resolves.toContain('"classification":"cin"');

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as {
      model: string;
      stream: boolean;
      format: string;
      options: { temperature: number; num_predict: number };
      messages: Array<{ content: string; images: string[] }>;
    };

    expect(body.model).toBe("gemma3:4b");
    expect(body.stream).toBe(false);
    expect(body.format).toBe("json");
    expect(body.options).toEqual({ temperature: 0, num_predict: 800 });
    expect(body.messages[0]?.images).toEqual([Buffer.from("image-fictive").toString("base64")]);
    expect(body.messages[0]?.content).toContain("caractères latins");
  });

  it("retourne prêt lorsque le modèle configuré est installé localement", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ models: [{ name: "gemma3:4b" }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(getLocalVisionEngineStatus()).resolves.toEqual({
      status: "ready",
      model: "gemma3:4b",
    });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/tags"));
  });

  it("signale un modèle manquant lorsque Ollama répond sans le modèle configuré", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ models: [{ name: "llama3.2:3b" }] }), { status: 200 }),
      ),
    );

    await expect(getLocalVisionEngineStatus()).resolves.toEqual({
      status: "model-missing",
      model: "gemma3:4b",
    });
  });

  it("signale un moteur indisponible sans tenter une analyse", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));

    await expect(getLocalVisionEngineStatus()).resolves.toEqual({
      status: "unavailable",
      model: "gemma3:4b",
    });
  });

  it("retourne une erreur sûre lorsque le moteur local est indisponible pendant une analyse", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));

    await expect(analyzeImageWithLocalVision(Buffer.from("image-fictive")))
      .rejects.toMatchObject({ code: "OLLAMA_UNAVAILABLE" });
  });

  it("rejette une réponse Ollama malformée", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: { content: 42 } }), { status: 200 }),
      ),
    );

    await expect(analyzeImageWithLocalVision(Buffer.from("image-fictive")))
      .rejects.toMatchObject({ code: "OLLAMA_INVALID_RESPONSE" });
  });

  it("rejette une génération interrompue même si elle contient du texte partiel", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({
          done: false,
          message: { content: '{"classification":"cin"}' },
        }), { status: 200 }),
      ),
    );

    await expect(analyzeImageWithLocalVision(Buffer.from("image-fictive")))
      .rejects.toMatchObject({ code: "OLLAMA_INVALID_RESPONSE" });
  });

  it("effectue une seconde transcription indépendante des cinq champs", async () => {
    const audit = {
      documentClassification: "cin" as const,
      documentCompleteness: "complete" as const,
      identityLine1: { fullyVisible: true, transcription: "ZAINEB" },
      identityLine2: { fullyVisible: true, transcription: "EL ALAMI" },
      nom: { fullyVisible: true, transcription: "EL ALAMI" },
      prénom: { fullyVisible: true, transcription: "ZAINEB" },
      dateNaissance: { fullyVisible: false, transcription: "05/12" },
      numeroCIN: { fullyVisible: false, transcription: "U123" },
      dateFinValidite: { fullyVisible: true, transcription: "22/07/2029" },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        done: true,
        message: { content: JSON.stringify(audit) },
      }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(auditFieldVisibilityWithLocalVision(Buffer.from("image-fictive")))
      .resolves.toEqual(audit);

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as {
      options: { num_predict: number };
      messages: Array<{ content: string }>;
    };
    expect(body.options.num_predict).toBe(420);
    expect(body.messages[0]?.content).toContain("sans supposer qu'il s'agit d'une CIN");
    expect(body.messages[0]?.content).toContain("documentClassification");
    expect(body.messages[0]?.content).toContain("documentCompleteness");
    expect(body.messages[0]?.content).toContain("identityLine1");
    expect(body.messages[0]?.content).toContain("cinq valeurs latines");
    expect(body.messages[0]?.content).toContain("numeroCIN");
  });

});
