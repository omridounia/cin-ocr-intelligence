import { z } from "zod";
import {
  CIN_FIELD_NAMES,
  CIN_SCHEMA_VERSION,
  DOCUMENT_CONTEXT,
  emptyCinFields,
  OCR_ENGINE_VERSION,
} from "../shared/cin.contract";
import type { CinAnalysis, CinFields } from "../shared/cin.contract";

const nullableModelText = z.string().trim().min(1).max(120).nullable();

const MODEL_FIELD_KEYS = [
  "prénom",
  "nom",
  "dateNaissance",
  "numeroCIN",
  "dateFinValidite",
] as const;

const modelFieldSchema = z
  .object({
    value: nullableModelText,
    status: z.enum(["verified", "uncertain"]),
    evidence: nullableModelText,
  })
  .strict();

type ModelField = z.infer<typeof modelFieldSchema>;
type ModelClassification = "cin" | "not-cin" | "unreadable";
type ModelFields = Record<(typeof MODEL_FIELD_KEYS)[number], unknown>;

type ModelEnvelope = {
  classification: ModelClassification;
  fields: ModelFields;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Tolère uniquement la perte d'accent ou de casse dans le nom d'une clé. */
function normalizeFieldKeys(rawFields: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawFields)) {
    const canonicalKey = MODEL_FIELD_KEYS.find(
      (candidate) => stripAccents(candidate).toLowerCase() === stripAccents(key).toLowerCase(),
    );
    normalized[canonicalKey ?? key] = value;
  }
  return normalized;
}

/**
 * Ollama peut ajouter une clé de métadonnée, omettre un champ illisible ou
 * employer l'ancien nom `status`. Ces variations de forme ne doivent pas
 * effacer les autres champs lisibles : seules les cinq clés applicatives sont
 * conservées, puis chacune est validée indépendamment.
 */
function normalizeModelEnvelope(candidate: unknown): ModelEnvelope | null {
  if (!isRecord(candidate)) return null;

  const rawClassification = candidate.classification ?? candidate.status;
  let classification: ModelClassification;
  if (rawClassification === "not-cin" || rawClassification === "unreadable") {
    classification = rawClassification;
  } else if (rawClassification === "error") {
    classification = "unreadable";
  } else {
    // `cin`, `success`, `partial` et une classification omise avec des champs
    // passent tous par la validation champ par champ ci-dessous.
    classification = "cin";
  }

  const normalizedFields = normalizeFieldKeys(
    isRecord(candidate.fields) ? candidate.fields : {},
  );

  return {
    classification,
    fields: Object.fromEntries(
      MODEL_FIELD_KEYS.map((key) => [key, normalizedFields[key]]),
    ) as ModelFields,
  };
}

function verifiedModelField(rawField: unknown): ModelField | null {
  const parsed = modelFieldSchema.safeParse(rawField);
  if (!parsed.success) return null;
  if (
    parsed.data.status !== "verified" ||
    parsed.data.value === null ||
    parsed.data.evidence === null
  ) {
    return null;
  }
  return parsed.data;
}

function normalizeSpaces(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function comparableName(text: string): string {
  return normalizeSpaces(text).normalize("NFC").toLocaleUpperCase("fr");
}

/** Une identité n'est retenue que si valeur et transcription visible concordent. */
function validateNameField(rawField: unknown): string | null {
  const field = verifiedModelField(rawField);
  if (!field || field.value === null || field.evidence === null) return null;
  const value = normalizeSpaces(field.value);
  const evidence = normalizeSpaces(field.evidence);
  if (comparableName(value) !== comparableName(evidence)) return null;
  return evidence;
}

function isPlausibleIsoDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    year < 1900 ||
    year > 2100
  ) {
    return false;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Convertit seulement une date complète ; une preuve comme 05/12 reste null. */
function coerceCompleteDateToIso(value: string): string | null {
  const compact = value.trim().replace(/\s+/g, "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(compact)) {
    return isPlausibleIsoDate(compact) ? compact : null;
  }

  const localizedMatch = /^(\d{2})[\/.\-](\d{2})[\/.\-](\d{4})$/.exec(compact);
  if (!localizedMatch) return null;
  const [, day, month, year] = localizedMatch;
  const iso = `${year}-${month}-${day}`;
  return isPlausibleIsoDate(iso) ? iso : null;
}

/** Une date est dérivée de la preuve complète, jamais de la seule valeur proposée. */
function validateDateField(rawField: unknown): string | null {
  const field = verifiedModelField(rawField);
  if (!field || field.value === null || field.evidence === null) return null;
  const valueDate = coerceCompleteDateToIso(field.value);
  const evidenceDate = coerceCompleteDateToIso(field.evidence);
  if (!valueDate || !evidenceDate || valueDate !== evidenceDate) return null;
  return evidenceDate;
}

function normalizeCinNumber(value: string): string | null {
  const normalized = value.trim().toUpperCase().replace(/[\s-]/g, "");
  return /^[A-Z]{1,2}\d{5,8}$/.test(normalized) ? normalized : null;
}

/** Le numéro final doit pouvoir être obtenu exactement depuis la preuve visible. */
function validateCinNumberField(rawField: unknown): string | null {
  const field = verifiedModelField(rawField);
  if (!field || field.value === null || field.evidence === null) return null;
  const value = normalizeCinNumber(field.value);
  const evidence = normalizeCinNumber(field.evidence);
  if (!value || !evidence || value !== evidence) return null;
  return evidence;
}

function toValidatedField(value: string | null): { value: string | null; status: "verified" | "uncertain" } {
  return value === null
    ? { value: null, status: "uncertain" }
    : { value, status: "verified" };
}

/**
 * Chaque champ est validé indépendamment. Une entrée mal formée ou une preuve
 * insuffisante invalide uniquement ce champ afin de conserver un résultat
 * partiel pour les autres valeurs réellement lisibles.
 */
function extractValidatedFields(rawFields: ModelFields): CinFields {
  return {
    prénom: toValidatedField(validateNameField(rawFields.prénom)),
    nom: toValidatedField(validateNameField(rawFields.nom)),
    dateNaissance: toValidatedField(validateDateField(rawFields.dateNaissance)),
    numeroCIN: toValidatedField(validateCinNumberField(rawFields.numeroCIN)),
    dateFinValidite: toValidatedField(validateDateField(rawFields.dateFinValidite)),
  };
}

export type VisionResponseErrorCode =
  | "INVALID_MODEL_JSON"
  | "INVALID_MODEL_SCHEMA";

export class VisionResponseError extends Error {
  constructor(
    public readonly code: VisionResponseErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "VisionResponseError";
  }
}

function warningsForFields(fields: CinFields): string[] {
  return CIN_FIELD_NAMES.filter((key) => fields[key].status === "uncertain").map(
    (key) => `Le champ ${key} n'a pas pu être confirmé par une transcription visible complète.`,
  );
}

function statusForFields(fields: CinFields): "success" | "partial" | "unreadable" {
  const verifiedCount = CIN_FIELD_NAMES.filter(
    (key) => fields[key].status === "verified",
  ).length;

  if (verifiedCount === 0) return "unreadable";
  if (verifiedCount === CIN_FIELD_NAMES.length) return "success";
  return "partial";
}

/** Transforme le contrat interne avec preuves en contrat applicatif public. */
export function parseVisionResponse(modelText: string): CinAnalysis {
  let candidate: unknown;

  try {
    candidate = JSON.parse(modelText) as unknown;
  } catch {
    console.error("[vision.response] JSON invalide renvoyé par le modèle :", modelText);
    throw new VisionResponseError(
      "INVALID_MODEL_JSON",
      "Le modèle de vision n'a pas retourné un JSON valide.",
    );
  }

  const envelope = normalizeModelEnvelope(candidate);
  if (!envelope) {
    console.error("[vision.response] Enveloppe du modèle invalide : un objet JSON était attendu.");
    throw new VisionResponseError(
      "INVALID_MODEL_SCHEMA",
      "Le JSON retourné par le modèle ne respecte pas le contrat interne attendu.",
    );
  }

  if (envelope.classification === "not-cin") {
    return {
      schemaVersion: CIN_SCHEMA_VERSION,
      status: "not-cin",
      document: DOCUMENT_CONTEXT,
      engineVersion: OCR_ENGINE_VERSION,
      fields: emptyCinFields(),
      warnings: [
        "Le support ne correspond pas au périmètre d'une CIN marocaine au recto en caractères latins.",
      ],
    };
  }

  if (envelope.classification === "unreadable") {
    return {
      schemaVersion: CIN_SCHEMA_VERSION,
      status: "unreadable",
      document: DOCUMENT_CONTEXT,
      engineVersion: OCR_ENGINE_VERSION,
      fields: emptyCinFields(),
      warnings: ["L'image ne fournit aucune transcription complète suffisamment fiable."],
    };
  }

  const fields = extractValidatedFields(envelope.fields);
  const status = statusForFields(fields);
  const warnings = warningsForFields(fields);

  if (status === "unreadable") {
    return {
      schemaVersion: CIN_SCHEMA_VERSION,
      status,
      document: DOCUMENT_CONTEXT,
      engineVersion: OCR_ENGINE_VERSION,
      fields: emptyCinFields(),
      warnings,
    };
  }

  return {
    schemaVersion: CIN_SCHEMA_VERSION,
    status,
    document: DOCUMENT_CONTEXT,
    engineVersion: OCR_ENGINE_VERSION,
    fields,
    warnings,
  };
}
