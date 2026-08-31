import express from "express";
import type { ErrorRequestHandler } from "express";
import {
  CIN_SCHEMA_VERSION,
  cinAnalysisSchema,
  DOCUMENT_CONTEXT,
  emptyCinFields,
  OCR_ENGINE_VERSION,
} from "../shared/cin.contract";
import type { CinAnalysis } from "../shared/cin.contract";
import { analyzeCinUpload } from "./cin.analysis";
import { getLocalVisionEngineStatus } from "./ollama.vision";

function createErrorAnalysis(
  code: "FILE_REJECTED" | "OCR_UNAVAILABLE" | "INTERNAL_ERROR",
): CinAnalysis {
  return {
    schemaVersion: CIN_SCHEMA_VERSION,
    status: "error",
    document: DOCUMENT_CONTEXT,
    engineVersion: OCR_ENGINE_VERSION,
    fields: emptyCinFields(),
    warnings: ["Une erreur interne sûre a été renvoyée sans exposer de détail technique."],
    code,
  };
}

function statusForAnalysis(analysis: CinAnalysis): number {
  if (analysis.status !== "error") return 200;
  if (analysis.code === "FILE_REJECTED") return 400;
  if (analysis.code === "OCR_UNAVAILABLE") return 503;
  return 500;
}

/**
 * Construit l’API HTTP. L’application ne persiste aucune image et ne révèle
 * jamais la réponse brute du modèle de vision.
 */
export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "10mb", strict: true }));

  app.get("/api/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  app.get("/api/engine-status", async (_request, response) => {
    const engineStatus = await getLocalVisionEngineStatus();
    response.status(200).json(engineStatus);
  });

  app.post("/api/analyze", async (request, response) => {
    try {
      const analysis = cinAnalysisSchema.parse(
        await analyzeCinUpload(request.body),
      );

      response.status(statusForAnalysis(analysis)).json(analysis);
    } catch (error) {
      console.error(
        "[app] Échec inattendu sur POST /api/analyze (probablement un rejet de cinAnalysisSchema.parse) :",
        error,
      );
      const safeError = createErrorAnalysis("INTERNAL_ERROR");
      response.status(500).json(safeError);
    }
  });

  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    if (response.headersSent) return;
    console.error("[app] Erreur Express non gérée en amont :", error);
    const safeError = createErrorAnalysis("FILE_REJECTED");
    response.status(400).json(safeError);
  };

  app.use(errorHandler);
  return app;
}