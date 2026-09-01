import {
  CIN_FIELD_NAMES,
  CIN_SCHEMA_VERSION,
  DOCUMENT_CONTEXT,
  emptyCinFields,
  OCR_ENGINE_VERSION,
} from "../shared/cin.contract";
import type { CinAnalysis, CinFields } from "../shared/cin.contract";
import {
  analyzeImageWithLocalVision,
  auditFieldVisibilityWithLocalVision,
  OllamaVisionError,
} from "./ollama.vision";
import type { FieldVisibilityAuditField } from "./ollama.vision";
import {
  UploadValidationError,
  validateUpload,
} from "./upload.validation";
import {
  parseVisionResponse,
  VisionResponseError,
} from "./vision.response";
import {
  auditDocumentCompletenessPixels,
  auditFieldPixels,
} from "./image.integrity";

const ERROR_MESSAGES = {
  FILE_REJECTED: "Le fichier envoyé a été rejeté avant toute analyse.",
  OCR_UNAVAILABLE: "Le moteur de vision local est indisponible.",
  INTERNAL_ERROR: "L'analyse n'a pas pu être finalisée en toute sécurité.",
} as const;

function createErrorAnalysis(
  code: "FILE_REJECTED" | "OCR_UNAVAILABLE" | "INTERNAL_ERROR",
): CinAnalysis {
  return {
    schemaVersion: CIN_SCHEMA_VERSION,
    status: "error",
    document: DOCUMENT_CONTEXT,
    engineVersion: OCR_ENGINE_VERSION,
    fields: emptyCinFields(),
    warnings: [ERROR_MESSAGES[code]],
    code,
  };
}

function createNotCinAnalysis(): CinAnalysis {
  return {
    schemaVersion: CIN_SCHEMA_VERSION,
    status: "not-cin",
    document: DOCUMENT_CONTEXT,
    engineVersion: OCR_ENGINE_VERSION,
    fields: emptyCinFields(),
    warnings: [
      "Le support ne présente pas les marqueurs officiels du recto d'une CIN marocaine.",
    ],
  };
}

function createIncompleteCinAnalysis(): CinAnalysis {
  return {
    schemaVersion: CIN_SCHEMA_VERSION,
    status: "unreadable",
    document: DOCUMENT_CONTEXT,
    engineVersion: OCR_ENGINE_VERSION,
    fields: emptyCinFields(),
    warnings: [
      "CIN incomplète : aucun champ n'est publié. Importez une nouvelle photo montrant la carte entière.",
    ],
  };
}

type FieldName = keyof CinFields;

const SECOND_AUDIT_WARNING: Record<FieldName, string> = {
  nom: "Le nom n'a pas été confirmé par la seconde lecture optique.",
  prénom: "Le prénom n'a pas été confirmé par la seconde lecture optique.",
  dateNaissance: "La date de naissance n'a pas été confirmée par la seconde lecture optique.",
  numeroCIN: "Le numéro CIN n'a pas été confirmé par la seconde lecture optique.",
  dateFinValidite: "La date de fin de validité n'a pas été confirmée par la seconde lecture optique.",
};

function normalizeSpaces(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function transcriptionToIsoDate(value: string): string | null {
  const match = value.trim().replace(/\s+/g, "").match(/^(\d{2})[/.\-](\d{2})[/.\-](\d{4})$/);
  if (!match) return null;
  const [, day, month, year] = match;
  return `${year}-${month}-${day}`;
}

function fieldAuditMatches(
  fieldName: FieldName,
  candidate: string,
  audit: FieldVisibilityAuditField | null,
): boolean {
  if (!audit?.fullyVisible || !audit.transcription) return false;

  if (fieldName === "dateNaissance" || fieldName === "dateFinValidite") {
    return transcriptionToIsoDate(audit.transcription) === candidate;
  }

  if (fieldName === "numeroCIN") {
    const normalize = (value: string) => value.trim().toUpperCase().replace(/[\s-]/g, "");
    return normalize(audit.transcription) === normalize(candidate);
  }

  const normalizeNameCharacters = (value: string) => normalizeSpaces(value)
    .replace(/\s/g, "")
    .normalize("NFC")
    .toLocaleUpperCase("fr");
  return normalizeNameCharacters(audit.transcription) === normalizeNameCharacters(candidate);
}

function independentAuditMatches(
  fieldName: FieldName,
  candidate: string,
  audit: Awaited<ReturnType<typeof auditFieldVisibilityWithLocalVision>> | null,
): boolean {
  if (!audit) return false;
  if (fieldName === "nom" || fieldName === "prénom") {
    const identityLine = fieldName === "nom" ? audit.identityLine2 : audit.identityLine1;
    // Dès que le nouveau contrat fournit les lignes brutes, elles priment sur
    // les étiquettes sémantiques nom/prénom, plus fragiles sur un petit modèle.
    if (identityLine !== undefined) {
      return fieldAuditMatches(fieldName, candidate, identityLine);
    }
  }
  return fieldAuditMatches(fieldName, candidate, audit[fieldName]);
}

async function applyIndependentFieldAudit(
  analysis: CinAnalysis,
  imageBuffer: Buffer,
): Promise<CinAnalysis> {
  if (analysis.status === "error" || analysis.status === "not-cin" || analysis.status === "unreadable") {
    return analysis;
  }

  let audit: Awaited<ReturnType<typeof auditFieldVisibilityWithLocalVision>> | null = null;
  let pixelAudit: Awaited<ReturnType<typeof auditFieldPixels>> | null = null;
  let documentPixelsAreComplete: boolean | null = null;
  const [visibilityResult, pixelResult, completenessResult] = await Promise.allSettled([
    auditFieldVisibilityWithLocalVision(imageBuffer),
    auditFieldPixels(imageBuffer),
    auditDocumentCompletenessPixels(imageBuffer),
  ]);
  if (visibilityResult.status === "fulfilled") {
    audit = visibilityResult.value;
  } else {
    console.error("[cin.analysis] La seconde transcription optique a échoué :", visibilityResult.reason);
  }
  if (pixelResult.status === "fulfilled") {
    pixelAudit = pixelResult.value;
  } else {
    console.error("[cin.analysis] Le contrôle déterministe des pixels a échoué :", pixelResult.reason);
  }
  if (completenessResult.status === "fulfilled") {
    documentPixelsAreComplete = completenessResult.value;
  } else {
    console.error("[cin.analysis] Le contrôle déterministe des bords a échoué :", completenessResult.reason);
  }

  if (audit?.documentClassification === "not-cin") {
    return createNotCinAnalysis();
  }
  if (audit?.documentCompleteness === "incomplete") {
    return createIncompleteCinAnalysis();
  }

  const needsCompletenessConfirmation = (
    documentPixelsAreComplete === false &&
    audit?.documentCompleteness !== "complete"
  );
  const needsTranscriptionRetry = needsCompletenessConfirmation || CIN_FIELD_NAMES.some((fieldName) => {
    const field = analysis.fields[fieldName];
    return (
      field.status === "verified" &&
      field.value !== null &&
      pixelAudit?.[fieldName] === true &&
      !independentAuditMatches(fieldName, field.value, audit)
    );
  });
  let retryAudit: Awaited<ReturnType<typeof auditFieldVisibilityWithLocalVision>> | null = null;
  if (needsTranscriptionRetry) {
    try {
      retryAudit = await auditFieldVisibilityWithLocalVision(imageBuffer);
    } catch (error) {
      console.error("[cin.analysis] La relance de transcription optique a échoué :", error);
    }
  }

  if (retryAudit?.documentClassification === "not-cin") {
    return createNotCinAnalysis();
  }
  if (retryAudit?.documentCompleteness === "incomplete") {
    return createIncompleteCinAnalysis();
  }

  // Après un redressement, les bords physiques de la carte coïncident
  // normalement avec ceux de l'image. Le contrôle de pixels peut alors
  // confondre un texte proche du bord avec un texte réellement tronqué.
  // Une confirmation visuelle explicite de complétude prime sur ce signal ;
  // sans confirmation, le rejet strict d'une image suspecte reste conservé.
  const visionConfirmsCompleteness = (
    audit?.documentCompleteness === "complete" ||
    retryAudit?.documentCompleteness === "complete"
  );
  if (documentPixelsAreComplete === false && !visionConfirmsCompleteness) {
    return createIncompleteCinAnalysis();
  }

  const fields = { ...analysis.fields };
  const originalNom = analysis.fields.nom;
  const originalPrénom = analysis.fields.prénom;
  const identityAudits = [audit, retryAudit].filter(
    (candidate): candidate is NonNullable<typeof candidate> => candidate !== null,
  );
  const identityOrderIsReversed = (
    originalNom.status === "verified" &&
    originalNom.value !== null &&
    originalPrénom.status === "verified" &&
    originalPrénom.value !== null &&
    identityAudits.some((identityAudit) => (
      fieldAuditMatches("prénom", originalNom.value!, identityAudit.identityLine1 ?? null) &&
      fieldAuditMatches("nom", originalPrénom.value!, identityAudit.identityLine2 ?? null)
    ))
  );
  if (identityOrderIsReversed) {
    fields.nom = originalPrénom;
    fields.prénom = originalNom;
  }
  const warnings = [...analysis.warnings];

  for (const fieldName of CIN_FIELD_NAMES) {
    const field = fields[fieldName];
    if (field.status !== "verified" || !field.value) continue;

    const fieldPixelsAreIntact = pixelAudit?.[fieldName] === true;
    const transcriptionIsConfirmed = (
      independentAuditMatches(fieldName, field.value, audit) ||
      independentAuditMatches(fieldName, field.value, retryAudit)
    );
    if (
      !fieldPixelsAreIntact ||
      !transcriptionIsConfirmed
    ) {
      fields[fieldName] = { value: null, status: "uncertain" };
      warnings.push(SECOND_AUDIT_WARNING[fieldName]);
    }
  }

  const verifiedCount = CIN_FIELD_NAMES.filter(
    (fieldName) => fields[fieldName].status === "verified",
  ).length;

  const uniqueWarnings = [...new Set(warnings)];
  if (verifiedCount === 0) {
    return {
      ...analysis,
      status: "unreadable",
      fields: emptyCinFields(),
      warnings: uniqueWarnings,
    };
  }

  return {
    ...analysis,
    status: verifiedCount === CIN_FIELD_NAMES.length
      ? "success"
      : "partial",
    fields,
    warnings: uniqueWarnings,
  };
}

/**
 * Orchestre l'analyse d'un spécimen fictif de CIN.
 * Aucune donnée n'est stockée et aucune réponse du modèle n'est renvoyée sans
 * validation stricte préalable.
 */
export async function analyzeCinUpload(input: unknown): Promise<CinAnalysis> {
  let upload: ReturnType<typeof validateUpload>;

  try {
    upload = validateUpload(input);
  } catch (error) {
    if (error instanceof UploadValidationError) {
      return createErrorAnalysis("FILE_REJECTED");
    }

    console.error("[cin.analysis] Échec inattendu à la validation du fichier :", error);
    return createErrorAnalysis("INTERNAL_ERROR");
  }

  let modelText: string;

  try {
    modelText = await analyzeImageWithLocalVision(upload.buffer);
  } catch (error) {
    if (error instanceof OllamaVisionError) {
      console.error(`[cin.analysis] Échec Ollama (${error.code}) :`, error.message);
      return createErrorAnalysis(
        error.code === "OLLAMA_UNAVAILABLE" ? "OCR_UNAVAILABLE" : "INTERNAL_ERROR",
      );
    }

    console.error("[cin.analysis] Échec inattendu à l'appel du moteur de vision :", error);
    return createErrorAnalysis("INTERNAL_ERROR");
  }

  try {
    const parsedAnalysis = parseVisionResponse(modelText);
    return applyIndependentFieldAudit(parsedAnalysis, upload.buffer);
  } catch (error) {
    if (error instanceof VisionResponseError) {
      // Le détail (JSON brut, raison du rejet Zod) est déjà loggé dans vision.response.ts.
      return createErrorAnalysis("INTERNAL_ERROR");
    }

    console.error("[cin.analysis] Échec inattendu au parsing de la réponse du modèle :", error);
    return createErrorAnalysis("INTERNAL_ERROR");
  }
}
