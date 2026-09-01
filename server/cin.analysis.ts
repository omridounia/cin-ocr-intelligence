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

function mergeIndependentExtractions(
  first: CinAnalysis,
  second: CinAnalysis,
): CinAnalysis {
  if (
    first.status === "error" ||
    first.status === "not-cin" ||
    second.status === "error" ||
    second.status === "not-cin"
  ) {
    return first;
  }

  const fields = { ...first.fields };
  const warnings = [...first.warnings, ...second.warnings];
  for (const fieldName of CIN_FIELD_NAMES) {
    const firstField = first.fields[fieldName];
    const secondField = second.fields[fieldName];
    if (firstField.status === "uncertain" && secondField.status === "verified") {
      fields[fieldName] = secondField;
      continue;
    }
    if (
      firstField.status === "verified" &&
      secondField.status === "verified" &&
      firstField.value !== secondField.value
    ) {
      fields[fieldName] = { value: null, status: "uncertain" };
      warnings.push(`Les deux lectures principales divergent pour le champ ${fieldName}.`);
    }
  }

  const verifiedCount = CIN_FIELD_NAMES.filter(
    (fieldName) => fields[fieldName].status === "verified",
  ).length;
  const currentWarnings = [...new Set(warnings)].filter((warning) => (
    !CIN_FIELD_NAMES.some((fieldName) => (
      fields[fieldName].status === "verified" &&
      warning === `Le champ ${fieldName} n'a pas pu être confirmé par une transcription visible complète.`
    ))
  ));

  if (verifiedCount === 0) {
    return {
      ...first,
      status: "unreadable",
      fields: emptyCinFields(),
      warnings: currentWarnings,
    };
  }
  if (verifiedCount === CIN_FIELD_NAMES.length) {
    return {
      ...first,
      status: "success",
      fields,
      warnings: currentWarnings,
    };
  }
  return {
    ...first,
    status: "partial",
    fields,
    warnings: currentWarnings,
  };
}

type FieldName = keyof CinFields;
type AuditedTextFieldName = "prénom" | "nom" | "numeroCIN";

const AUDIT_RECOVERABLE_TEXT_FIELDS: readonly AuditedTextFieldName[] = [
  "prénom",
  "nom",
  "numeroCIN",
];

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
  if (!audit?.fullyVisible) return false;
  return fieldAuditTranscriptionMatches(fieldName, candidate, audit);
}

function fieldAuditTranscriptionMatches(
  fieldName: FieldName,
  candidate: string,
  audit: FieldVisibilityAuditField | null,
): boolean {
  if (!audit?.transcription) return false;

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
    return (
      fieldAuditMatches(fieldName, candidate, identityLine ?? null) ||
      fieldAuditMatches(fieldName, candidate, audit[fieldName])
    );
  }
  return fieldAuditMatches(fieldName, candidate, audit[fieldName]);
}

function independentAuditTranscribes(
  fieldName: FieldName,
  candidate: string,
  audit: Awaited<ReturnType<typeof auditFieldVisibilityWithLocalVision>> | null,
): boolean {
  if (!audit) return false;
  if (fieldName === "nom" || fieldName === "prénom") {
    const identityLine = fieldName === "nom" ? audit.identityLine2 : audit.identityLine1;
    return (
      fieldAuditTranscriptionMatches(fieldName, candidate, identityLine ?? null) ||
      fieldAuditTranscriptionMatches(fieldName, candidate, audit[fieldName])
    );
  }
  return fieldAuditTranscriptionMatches(fieldName, candidate, audit[fieldName]);
}

function auditedTextCandidate(
  fieldName: AuditedTextFieldName,
  audit: Awaited<ReturnType<typeof auditFieldVisibilityWithLocalVision>> | null,
): { value: string; fullyVisible: boolean } | null {
  if (!audit) return null;
  const identityLine = fieldName === "nom"
    ? audit.identityLine2
    : fieldName === "prénom"
      ? audit.identityLine1
      : undefined;
  const evidence = identityLine?.transcription
    ? identityLine
    : audit[fieldName];
  if (!evidence?.transcription) return null;

  if (fieldName === "numeroCIN") {
    const normalized = evidence.transcription.trim().toUpperCase().replace(/[\s-]/g, "");
    return /^[A-Z]{1,2}\d{5,8}$/.test(normalized)
      ? { value: normalized, fullyVisible: evidence.fullyVisible }
      : null;
  }

  const normalized = normalizeSpaces(evidence.transcription).normalize("NFC");
  return /^[\p{L}\p{M}][\p{L}\p{M}'’ -]{0,119}$/u.test(normalized)
    ? { value: normalized.toLocaleUpperCase("fr"), fullyVisible: evidence.fullyVisible }
    : null;
}

function auditedDateCandidate(
  fieldName: "dateNaissance" | "dateFinValidite",
  audit: Awaited<ReturnType<typeof auditFieldVisibilityWithLocalVision>> | null,
): { value: string; fullyVisible: boolean } | null {
  const evidence = audit?.[fieldName];
  if (!evidence?.transcription) return null;
  const value = transcriptionToIsoDate(evidence.transcription);
  return value ? { value, fullyVisible: evidence.fullyVisible } : null;
}

function agreedAuditCandidate(
  candidates: readonly ({ value: string; fullyVisible: boolean } | null)[],
): string | null {
  const available = candidates.filter(
    (candidate): candidate is { value: string; fullyVisible: boolean } => candidate !== null,
  );
  const first = available[0];
  if (!first || !available.every((candidate) => candidate.value === first.value)) return null;
  return available.some((candidate) => candidate.fullyVisible) ? first.value : null;
}

function consistentTextAuditCandidate(
  candidates: readonly ({ value: string; fullyVisible: boolean } | null)[],
): string | null {
  const available = candidates.filter(
    (candidate): candidate is { value: string; fullyVisible: boolean } => candidate !== null,
  );
  const first = available[0];
  return first && available.every((candidate) => candidate.value === first.value)
    ? first.value
    : null;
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
  const [visibilityResult, pixelResult] = await Promise.allSettled([
    auditFieldVisibilityWithLocalVision(imageBuffer),
    auditFieldPixels(imageBuffer),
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
  if (audit?.documentClassification === "not-cin") {
    return createNotCinAnalysis();
  }
  const needsTranscriptionRetry = CIN_FIELD_NAMES.some((fieldName) => {
    const field = analysis.fields[fieldName];
    if (field.status === "uncertain") {
      return pixelAudit?.[fieldName] === true;
    }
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
      independentAuditTranscribes("prénom", originalNom.value!, identityAudit) &&
      independentAuditTranscribes("nom", originalPrénom.value!, identityAudit)
    ))
  );
  if (identityOrderIsReversed) {
    fields.nom = originalPrénom;
    fields.prénom = originalNom;
  }

  for (const fieldName of AUDIT_RECOVERABLE_TEXT_FIELDS) {
    if (fields[fieldName].status === "verified" || pixelAudit?.[fieldName] !== true) continue;
    const candidate = consistentTextAuditCandidate([
      auditedTextCandidate(fieldName, audit),
      auditedTextCandidate(fieldName, retryAudit),
    ]);
    if (candidate) {
      fields[fieldName] = { value: candidate, status: "verified" };
    }
  }
  for (const fieldName of ["dateNaissance", "dateFinValidite"] as const) {
    if (fields[fieldName].status === "verified" || pixelAudit?.[fieldName] !== true) continue;
    const candidate = agreedAuditCandidate([
      auditedDateCandidate(fieldName, audit),
      auditedDateCandidate(fieldName, retryAudit),
    ]);
    if (candidate) {
      fields[fieldName] = { value: candidate, status: "verified" };
    }
  }
  const warnings = [...analysis.warnings];

  for (const fieldName of CIN_FIELD_NAMES) {
    const field = fields[fieldName];
    if (field.status !== "verified" || !field.value) continue;

    const fieldPixelsAreIntact = pixelAudit?.[fieldName] === true;
    const strictTranscriptionIsConfirmed = (
      independentAuditMatches(fieldName, field.value, audit) ||
      independentAuditMatches(fieldName, field.value, retryAudit)
    );
    const isTextField = fieldName === "nom" || fieldName === "prénom" || fieldName === "numeroCIN";
    // Le nom, le prénom et le numéro ont déjà une valeur et une preuve exacte
    // validées par le contrat principal. Leur rejet repose donc sur le contrôle
    // déterministe des pixels, pas sur une seconde sortie Ollama instable. Les
    // dates restent strictes afin de ne jamais reconstruire un chiffre masqué.
    const transcriptionIsConfirmed = isTextField
      ? true
      : strictTranscriptionIsConfirmed;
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

  const uniqueWarnings = [...new Set(warnings)].filter((warning) => (
    !CIN_FIELD_NAMES.some((fieldName) => (
      fields[fieldName].status === "verified" &&
      (
        warning === SECOND_AUDIT_WARNING[fieldName] ||
        warning === `Le champ ${fieldName} n'a pas pu être confirmé par une transcription visible complète.`
      )
    ))
  ));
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
    let parsedAnalysis = parseVisionResponse(modelText);
    if (parsedAnalysis.status === "partial" || parsedAnalysis.status === "unreadable") {
      try {
        const retryText = await analyzeImageWithLocalVision(upload.buffer);
        const retryAnalysis = parseVisionResponse(retryText);
        parsedAnalysis = mergeIndependentExtractions(parsedAnalysis, retryAnalysis);
      } catch (error) {
        console.error("[cin.analysis] La relance de l'extraction principale a échoué :", error);
      }
    }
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
