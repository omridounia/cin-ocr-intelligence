import { z } from "zod";

export const OCR_ENGINE_VERSION = "ocr-v1" as const;
export const CIN_SCHEMA_VERSION = "cin-reader.v1" as const;

export const CIN_FIELD_NAMES = [
  "prénom",
  "nom",
  "dateNaissance",
  "numeroCIN",
  "dateFinValidite",
] as const;

export type CinFieldName = (typeof CIN_FIELD_NAMES)[number];

export const DOCUMENT_CONTEXT = {
  type: "cin_marocaine",
  side: "recto",
  script: "latin",
} as const;

const documentContextSchema = z
  .object({
    type: z.literal("cin_marocaine"),
    side: z.literal("recto"),
    script: z.literal("latin"),
  })
  .strict();

const fieldStatusSchema = z.enum(["verified", "uncertain"]);

const nullableTextValue = z.string().trim().min(1).max(120).nullable();
const isoDateValue = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();
const cinNumberValue = z
  .string()
  .regex(/^[A-Z]{1,2}\d{5,8}$/)
  .nullable();

/**
 * Un champ structuré porte sa valeur et son statut de confiance. Le modèle
 * propose une valeur, un statut et une preuve interne ; le serveur ne publie
 * ici que la valeur qu'il a pu confirmer à partir de ces trois éléments.
 */
const nameFieldSchema = z.object({ value: nullableTextValue, status: fieldStatusSchema }).strict();
const dateFieldSchema = z.object({ value: isoDateValue, status: fieldStatusSchema }).strict();
const cinNumberFieldSchema = z.object({ value: cinNumberValue, status: fieldStatusSchema }).strict();

/** Un champ vérifié doit porter une valeur ; un champ incertain doit être null. */
function isConsistentField(field: { value: unknown; status: "verified" | "uncertain" }): boolean {
  return field.status === "verified" ? field.value !== null : field.value === null;
}

export const cinFieldsSchema = z
  .object({
    prénom: nameFieldSchema,
    nom: nameFieldSchema,
    dateNaissance: dateFieldSchema,
    numeroCIN: cinNumberFieldSchema,
    dateFinValidite: dateFieldSchema,
  })
  .strict()
  .refine(
    (fields) => Object.values(fields).every(isConsistentField),
    { message: "Un champ vérifié doit porter une valeur ; un champ incertain doit être null." },
  );

export type CinFields = z.infer<typeof cinFieldsSchema>;

const uncertainFieldSchema = z.object({ value: z.null(), status: z.literal("uncertain") }).strict();

const emptyCinFieldsSchema = z
  .object({
    prénom: uncertainFieldSchema,
    nom: uncertainFieldSchema,
    dateNaissance: uncertainFieldSchema,
    numeroCIN: uncertainFieldSchema,
    dateFinValidite: uncertainFieldSchema,
  })
  .strict();

export type EmptyCinFields = z.infer<typeof emptyCinFieldsSchema>;

/** Cinq champs neutres, tous incertains : utilisé pour not-cin, unreadable et error. */
export function emptyCinFields(): EmptyCinFields {
  const uncertainField = { value: null, status: "uncertain" } as const;
  return {
    prénom: uncertainField,
    nom: uncertainField,
    dateNaissance: uncertainField,
    numeroCIN: uncertainField,
    dateFinValidite: uncertainField,
  };
}

export const safeErrorCodeSchema = z.enum([
  "FILE_REJECTED",
  "OCR_UNAVAILABLE",
  "INTERNAL_ERROR",
]);

const analysisMetadataSchema = z
  .object({
    schemaVersion: z.literal(CIN_SCHEMA_VERSION),
    engineVersion: z.literal(OCR_ENGINE_VERSION),
    document: documentContextSchema,
    warnings: z.array(z.string().trim().min(1)).max(10),
  })
  .strict();

export const cinAnalysisSchema = z.discriminatedUnion("status", [
  analysisMetadataSchema.extend({
    status: z.literal("success"),
    fields: cinFieldsSchema,
  }),
  analysisMetadataSchema.extend({
    status: z.literal("partial"),
    fields: cinFieldsSchema,
  }),
  analysisMetadataSchema.extend({
    status: z.literal("not-cin"),
    fields: emptyCinFieldsSchema,
  }),
  analysisMetadataSchema.extend({
    status: z.literal("unreadable"),
    fields: emptyCinFieldsSchema,
  }),
  analysisMetadataSchema.extend({
    status: z.literal("error"),
    fields: emptyCinFieldsSchema,
    code: safeErrorCodeSchema,
  }),
]);

export type CinAnalysis = z.infer<typeof cinAnalysisSchema>;
