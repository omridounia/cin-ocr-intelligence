import { buildCinExtractionPrompt, CIN_VISION_MODEL } from "./cin.prompt";

const OLLAMA_CHAT_URL =
  process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434/api/chat";

export type OllamaVisionErrorCode =
  | "OLLAMA_UNAVAILABLE"
  | "OLLAMA_REQUEST_FAILED"
  | "OLLAMA_INVALID_RESPONSE";

export type LocalVisionEngineStatus = {
  status: "ready" | "model-missing" | "unavailable";
  model: string;
};

export type FieldVisibilityAuditField = {
  fullyVisible: boolean;
  transcription: string | null;
};

export type FieldVisibilityAudit = {
  documentClassification?: "cin" | "not-cin" | "uncertain";
  documentCompleteness?: "complete" | "incomplete" | "uncertain";
  identityLine1?: FieldVisibilityAuditField | null;
  identityLine2?: FieldVisibilityAuditField | null;
  nom: FieldVisibilityAuditField | null;
  prénom: FieldVisibilityAuditField | null;
  dateNaissance: FieldVisibilityAuditField | null;
  numeroCIN: FieldVisibilityAuditField | null;
  dateFinValidite: FieldVisibilityAuditField | null;
};

export class OllamaVisionError extends Error {
  constructor(
    public readonly code: OllamaVisionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "OllamaVisionError";
  }
}

interface OllamaChatResponse {
  done: true;
  message: {
    content: string;
  };
}

interface OllamaTagsResponse {
  models: Array<{
    name: string;
  }>;
}

function isOllamaChatResponse(value: unknown): value is OllamaChatResponse {
  if (!value || typeof value !== "object") return false;
  const response = value as Record<string, unknown>;
  if (response["done"] !== true) return false;
  const message = response["message"];
  if (!message || typeof message !== "object") return false;
  return typeof (message as Record<string, unknown>)["content"] === "string";
}

function isOllamaTagsResponse(value: unknown): value is OllamaTagsResponse {
  if (!value || typeof value !== "object") return false;
  const models = (value as Record<string, unknown>)["models"];
  return Array.isArray(models) && models.every((model) => (
    Boolean(model) && typeof model === "object" && typeof (model as Record<string, unknown>)["name"] === "string"
  ));
}

function parseFieldVisibilityAuditField(value: unknown): FieldVisibilityAuditField | null {
  if (!value || typeof value !== "object") return null;
  const field = value as Record<string, unknown>;
  const isValid = (
    typeof field["fullyVisible"] === "boolean" &&
    (field["transcription"] === null || typeof field["transcription"] === "string")
  );
  if (!isValid) return null;
  return {
    fullyVisible: field["fullyVisible"] as boolean,
    transcription: field["transcription"] as string | null,
  };
}

function parseFieldVisibilityAudit(value: unknown): FieldVisibilityAudit | null {
  if (!value || typeof value !== "object") return null;
  const audit = value as Record<string, unknown>;
  const fields: FieldVisibilityAudit = {
    identityLine1: parseFieldVisibilityAuditField(audit["identityLine1"]),
    identityLine2: parseFieldVisibilityAuditField(audit["identityLine2"]),
    nom: parseFieldVisibilityAuditField(audit["nom"]),
    prénom: parseFieldVisibilityAuditField(audit["prénom"]),
    dateNaissance: parseFieldVisibilityAuditField(audit["dateNaissance"]),
    numeroCIN: parseFieldVisibilityAuditField(audit["numeroCIN"]),
    dateFinValidite: parseFieldVisibilityAuditField(audit["dateFinValidite"]),
  };
  const classification = audit["documentClassification"];
  if (classification === "cin" || classification === "not-cin" || classification === "uncertain") {
    fields.documentClassification = classification;
  }
  const completeness = audit["documentCompleteness"];
  if (completeness === "complete" || completeness === "incomplete" || completeness === "uncertain") {
    fields.documentCompleteness = completeness;
  }
  return fields;
}

function ollamaTagsUrl(): string {
  return OLLAMA_CHAT_URL.replace(/\/api\/chat(?:\?.*)?$/, "/api/tags");
}

/**
 * Vérifie localement qu’Ollama répond et que le modèle de vision configuré est
 * réellement installé. Aucune image ni donnée utilisateur n’est envoyée.
 */
export async function getLocalVisionEngineStatus(): Promise<LocalVisionEngineStatus> {
  let response: Response;

  try {
    response = await fetch(ollamaTagsUrl());
  } catch {
    return { status: "unavailable", model: CIN_VISION_MODEL };
  }

  if (!response.ok) {
    return { status: "unavailable", model: CIN_VISION_MODEL };
  }

  try {
    const payload = (await response.json()) as unknown;
    if (!isOllamaTagsResponse(payload)) {
      return { status: "unavailable", model: CIN_VISION_MODEL };
    }

    const hasConfiguredModel = payload.models.some((model) => model.name === CIN_VISION_MODEL);
    return {
      status: hasConfiguredModel ? "ready" : "model-missing",
      model: CIN_VISION_MODEL,
    };
  } catch {
    return { status: "unavailable", model: CIN_VISION_MODEL };
  }
}

/**
 * Envoie une image au modèle de vision configuré exécuté localement par Ollama.
 * La sortie n'est pas encore considérée comme fiable : elle sera parsée puis
 * validée par Zod dans le module d'orchestration suivant.
 */
async function requestVisionJson(
  imageBuffer: Buffer,
  prompt: string,
  numPredict: number,
): Promise<string> {
  const imageBase64 = imageBuffer.toString("base64");

  let response: Response;

  try {
    response = await fetch(OLLAMA_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: CIN_VISION_MODEL,
        stream: false,
        format: "json",
        options: {
          temperature: 0,
          num_predict: numPredict,
        },
        messages: [
          {
            role: "user",
            content: prompt,
            images: [imageBase64],
          },
        ],
      }),
    });
  } catch {
    throw new OllamaVisionError(
      "OLLAMA_UNAVAILABLE",
      "Le moteur de vision local est indisponible.",
    );
  }

  if (!response.ok) {
    throw new OllamaVisionError(
      "OLLAMA_REQUEST_FAILED",
      "Le moteur de vision local a refusé l'analyse de l'image.",
    );
  }

  let payload: unknown;

  try {
    payload = (await response.json()) as unknown;
  } catch {
    throw new OllamaVisionError(
      "OLLAMA_INVALID_RESPONSE",
      "Le moteur de vision local a retourné une réponse non exploitable.",
    );
  }

  if (!isOllamaChatResponse(payload) || payload.message.content.trim() === "") {
    throw new OllamaVisionError(
      "OLLAMA_INVALID_RESPONSE",
      "Le moteur de vision local a retourné une réponse non exploitable.",
    );
  }

  return payload.message.content;
}

export async function analyzeImageWithLocalVision(
  imageBuffer: Buffer,
): Promise<string> {
  return requestVisionJson(imageBuffer, buildCinExtractionPrompt(), 800);
}

const FIELD_VISIBILITY_AUDIT_PROMPT = `
Commence par classifier indépendamment le document, sans supposer qu'il s'agit d'une CIN. Utilise "cin" uniquement si l'image montre clairement le recto d'une CIN marocaine avec ses marqueurs officiels, notamment « ROYAUME DU MAROC » et « CARTE NATIONALE D'IDENTITE ». Une carte de bibliothèque, carte d'adhérent, badge ou autre carte avec portrait est "not-cin". Si les marqueurs sont trop coupés ou illisibles pour conclure, utilise "uncertain".

Contrôle ensuite la complétude physique de la CIN redressée. Utilise "complete" seulement si les quatre coins physiques, les quatre bords et toute la mise en page du recto sont visibles. Les bords peuvent coïncider avec le cadre après redressement, mais aucun coin, texte ou élément de la carte ne doit sortir de l'image. Utilise "incomplete" dès qu'un bord ou un coin est coupé. Utilise "uncertain" si l'image ne permet pas de décider. Ne conserve aucun champ d'une CIN incomplète.

Effectue ensuite une seconde lecture optique indépendante. Transcris d'abord sans interprétation les deux lignes latines de l'identité : "identityLine1" est la première ligne (le prénom sur les spécimens de ce projet) et "identityLine2" est la deuxième ligne (le nom de famille). Puis renseigne les cinq valeurs latines : nom de famille ou patronyme, prénom, date de naissance après « Né(e) le », numéro CIN après « N° », et date de fin de validité après « Valable jusqu'au ».

Pour chaque champ, "fullyVisible" est true seulement si tous ses caractères sont directement visibles, sans reflet blanc, surexposition, flou, masque ni bord coupé. Pour une date, les huit chiffres JJ/MM/AAAA doivent être visibles. Pour le numéro CIN, chaque lettre et chaque chiffre doit être visible. Ne complète, ne corrige et ne devine jamais un caractère. "transcription" contient exactement les caractères réellement visibles, même s'ils sont partiels, ou null. Ne consulte aucune valeur issue d'une lecture précédente.

Réponds uniquement avec cet objet JSON, sans clé supplémentaire :
{
  "documentClassification": "cin ou not-cin ou uncertain",
  "documentCompleteness": "complete ou incomplete ou uncertain",
  "identityLine1": { "fullyVisible": true ou false, "transcription": "string ou null" },
  "identityLine2": { "fullyVisible": true ou false, "transcription": "string ou null" },
  "nom": { "fullyVisible": true ou false, "transcription": "string ou null" },
  "prénom": { "fullyVisible": true ou false, "transcription": "string ou null" },
  "dateNaissance": { "fullyVisible": true ou false, "transcription": "string ou null" },
  "numeroCIN": { "fullyVisible": true ou false, "transcription": "string ou null" },
  "dateFinValidite": { "fullyVisible": true ou false, "transcription": "string ou null" }
}
`.trim();

/**
 * Deuxième lecture indépendante de l'extraction principale. Le serveur compare
 * ensuite chacune des cinq transcriptions à sa valeur candidate.
 */
export async function auditFieldVisibilityWithLocalVision(
  imageBuffer: Buffer,
): Promise<FieldVisibilityAudit> {
  const responseText = await requestVisionJson(
    imageBuffer,
    FIELD_VISIBILITY_AUDIT_PROMPT,
    420,
  );

  let payload: unknown;
  try {
    payload = JSON.parse(responseText) as unknown;
  } catch {
    throw new OllamaVisionError(
      "OLLAMA_INVALID_RESPONSE",
      "Le second contrôle optique a retourné un JSON invalide.",
    );
  }

  const audit = parseFieldVisibilityAudit(payload);
  if (!audit) {
    throw new OllamaVisionError(
      "OLLAMA_INVALID_RESPONSE",
      "Le second contrôle optique ne respecte pas le contrat attendu.",
    );
  }

  return audit;
}
