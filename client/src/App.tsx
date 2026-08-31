import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileImage,
  ImagePlus,
  LoaderCircle,
  ZoomIn,
  ZoomOut,
  LockKeyhole,
  Moon,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  TriangleAlert,
  UploadCloud,
  Sun,
  Workflow,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, CSSProperties, DragEvent, JSX } from "react";
import { ThemeProvider, useTheme } from "./contexts/ThemeContext";
import DocumentScanner from "./components/document-scanner/DocumentScanner";
import type {
  DocumentScannerSource,
  ScannedDocument,
} from "./components/document-scanner/DocumentScanner";
import { detectDocumentQuad } from "./components/document-scanner/documentScanner.utils";
import {
  assessCaptureQuality,
  type CaptureQualityAssessment,
  type DocumentCropRect as QualityDocumentCropRect,
} from "./imageQuality";

const MAX_UPLOAD_BYTES = 7 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const DOCUMENT_CROP_ASPECT_RATIO = 1.58;
const DOCUMENT_LIKE_ASPECT_TOLERANCE = 0.16;

type View = "home" | "workflow" | "security" | "analysis";
type AnalysisStatus = "idle" | "ready" | "scanning" | "success" | "partial" | "not-cin" | "unreadable" | "error";

type StructuredField = { value: string | null; status: "verified" | "uncertain" };

type CinFields = {
  nom: StructuredField;
  prénom: StructuredField;
  dateNaissance: StructuredField;
  numeroCIN: StructuredField;
  dateFinValidite: StructuredField;
};

type CinAnalysis = {
  schemaVersion: "cin-reader.v1";
  status: "success" | "partial" | "not-cin" | "unreadable" | "error";
  document: { type: "cin_marocaine"; side: "recto"; script: "latin" };
  engineVersion: "ocr-v1";
  fields: CinFields;
  warnings: string[];
  code?: "FILE_REJECTED" | "OCR_UNAVAILABLE" | "INTERNAL_ERROR";
};

type LocalImage = DocumentScannerSource;
type DocumentCropRect = QualityDocumentCropRect;
type ForegroundBounds = DocumentCropRect;
type CropProposal = ScannedDocument;
type EngineState = "checking" | "ready" | "model-missing" | "unavailable";
type LocalEngineStatus = {
  status: "ready" | "model-missing" | "unavailable";
  model?: string;
};

const emptyField = (): StructuredField => ({ value: null, status: "uncertain" });
const verifiedField = (value: string): StructuredField => ({ value, status: "verified" });

const emptyFields: CinFields = {
  prénom: emptyField(),
  nom: emptyField(),
  dateNaissance: emptyField(),
  numeroCIN: emptyField(),
  dateFinValidite: emptyField(),
};

const heroDemoFields: CinFields = {
  prénom: verifiedField("AMAL"),
  nom: verifiedField("BENSAID"),
  dateNaissance: verifiedField("1994-06-14"),
  numeroCIN: verifiedField("FA123456"),
  dateFinValidite: verifiedField("2034-06-14"),
};

export function serializeAnalysisJson(analysis: CinAnalysis): string {
  return JSON.stringify(analysis, null, 2);
}

function buildClientError(code: "FILE_REJECTED" | "OCR_UNAVAILABLE" | "INTERNAL_ERROR"): CinAnalysis {
  return {
    schemaVersion: "cin-reader.v1",
    status: "error",
    document: { type: "cin_marocaine", side: "recto", script: "latin" },
    fields: emptyFields,
    engineVersion: "ocr-v1",
    warnings: [code === "OCR_UNAVAILABLE" ? "Le moteur local n’est pas disponible." : code === "FILE_REJECTED" ? "Le fichier n’a pas passé les contrôles de préparation." : "Une erreur interne a interrompu l’analyse."],
    code,
  };
}

const scanSteps = [
  "Préparation de l’analyse locale",
  "Lecture visuelle du document",
  "Validation des données structurées",
];

function formatDate(value: string | null): string {
  if (!value) return "Non déterminé";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function displayValue(value: string | null): string {
  return value ?? "Non déterminé";
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Image illisible")));
    reader.onerror = () => reject(new Error("Image illisible"));
    reader.readAsDataURL(file);
  });
}

export function clampDocumentZoom(value: number): number {
  return Math.min(2.4, Math.max(1, Number.isFinite(value) ? value : 1));
}

export function dataUrlByteLength(dataUrl: string): number | null {
  const separatorIndex = dataUrl.indexOf(",");
  if (separatorIndex === -1) return null;
  const payload = dataUrl.slice(separatorIndex + 1);
  if (!payload || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return (payload.length * 3) / 4 - padding;
}

export function analysisErrorNotice(code: CinAnalysis["code"]): string {
  if (code === "FILE_REJECTED") {
    return "L’image transmise ne respecte pas le contrôle de cohérence du serveur. Sélectionnez de nouveau le spécimen pour recréer son recadrage.";
  }
  if (code === "OCR_UNAVAILABLE") {
    return "Le moteur local est indisponible. Vérifiez qu’Ollama est ouvert, puis réessayez.";
  }
  return "La réponse du moteur local n’a pas passé la validation structurée. Ce n’est pas une donnée extraite : réessayez avec un spécimen fictif plus lisible.";
}

function loadBrowserImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Image illisible"));
    image.src = dataUrl;
  });
}

/**
 * Une CIN recto doit être présentée horizontalement au scanner. Les dimensions
 * sont lues après application de l'orientation EXIF par le navigateur : une
 * image encore verticale correspond donc bien à un contenu tourné à 90°.
 */
export function shouldAutoRotateToLandscape(
  width: number,
  height: number,
  detectedOrientation: "landscape" | "portrait" | "unknown" = "unknown",
): boolean {
  return (
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0 &&
    (height > width || detectedOrientation === "portrait")
  );
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.94): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Image illisible"))),
      "image/jpeg",
      quality,
    );
  });
}

function landscapeFileName(fileName: string): string {
  const baseName = fileName.replace(/\.[^.]+$/, "");
  return `${baseName || "specimen"}-paysage.jpg`;
}

async function normalizeDocumentOrientation(
  file: File,
  dataUrl: string,
  image: HTMLImageElement,
): Promise<LocalImage> {
  let detectedOrientation: "landscape" | "portrait" | "unknown" = "unknown";
  if (image.naturalWidth >= image.naturalHeight) {
    try {
      detectedOrientation = (await detectDocumentQuad(dataUrl)).orientation;
    } catch {
      // La détection détaillée sera retentée dans le scanner. Ici, les
      // dimensions du fichier restent un repli sûr pour l'orientation.
    }
  }

  if (!shouldAutoRotateToLandscape(image.naturalWidth, image.naturalHeight, detectedOrientation)) {
    return { file, dataUrl, width: image.naturalWidth, height: image.naturalHeight };
  }

  const canvas = document.createElement("canvas");
  canvas.width = image.naturalHeight;
  canvas.height = image.naturalWidth;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image illisible");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.translate(0, image.naturalWidth);
  context.rotate(-Math.PI / 2);
  context.drawImage(image, 0, 0);

  const blob = await canvasToJpegBlob(canvas);
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new Error("L'image réorientée dépasse 7 Mo");
  }
  const orientedFile = new File([blob], landscapeFileName(file.name), { type: "image/jpeg" });
  return {
    file: orientedFile,
    dataUrl: await fileToDataUrl(orientedFile),
    width: canvas.width,
    height: canvas.height,
  };
}

function computeCenteredDocumentCropRect(sourceWidth: number, sourceHeight: number): DocumentCropRect | null {
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) return null;
  const usableWidth = Math.floor(sourceWidth * 0.86);
  const usableHeight = Math.floor(sourceHeight * 0.86);
  const width = Math.min(usableWidth, Math.floor(usableHeight * DOCUMENT_CROP_ASPECT_RATIO));
  const height = Math.floor(width / DOCUMENT_CROP_ASPECT_RATIO);
  if (width < 2 || height < 2) return null;
  return { x: Math.floor((sourceWidth - width) / 2), y: Math.floor((sourceHeight - height) / 2), width, height };
}

function computeForegroundDocumentCropRect(sourceWidth: number, sourceHeight: number, foreground: ForegroundBounds): DocumentCropRect | null {
  if (sourceWidth <= 0 || sourceHeight <= 0 || foreground.width <= 0 || foreground.height <= 0) return null;
  const horizontalMargin = Math.max(24, Math.round(foreground.width * 0.1));
  const verticalMargin = Math.max(20, Math.round(foreground.height * 0.1));
  const x = Math.max(0, Math.floor(foreground.x - horizontalMargin));
  const y = Math.max(0, Math.floor(foreground.y - verticalMargin));
  const right = Math.min(sourceWidth, Math.ceil(foreground.x + foreground.width + horizontalMargin));
  const bottom = Math.min(sourceHeight, Math.ceil(foreground.y + foreground.height + verticalMargin));
  if (right - x < 2 || bottom - y < 2) return null;
  return { x, y, width: right - x, height: bottom - y };
}

function normalizeCropToDocumentRatio(sourceWidth: number, sourceHeight: number, crop: DocumentCropRect): DocumentCropRect | null {
  if (sourceWidth <= 0 || sourceHeight <= 0 || crop.width <= 0 || crop.height <= 0) return null;
  let width = crop.width;
  let height = crop.height;
  if (width / height < DOCUMENT_CROP_ASPECT_RATIO) width = height * DOCUMENT_CROP_ASPECT_RATIO;
  else height = width / DOCUMENT_CROP_ASPECT_RATIO;
  const scale = Math.min(1, sourceWidth / width, sourceHeight / height);
  width = Math.round(width * scale);
  height = Math.round(height * scale);
  const centerX = crop.x + crop.width / 2;
  const centerY = crop.y + crop.height / 2;
  const x = Math.max(0, Math.min(sourceWidth - width, Math.round(centerX - width / 2)));
  const y = Math.max(0, Math.min(sourceHeight - height, Math.round(centerY - height / 2)));
  return { x, y, width, height };
}

function findContentBoundsFromPixels(width: number, height: number, pixels: Uint8ClampedArray): DocumentCropRect | null {
  if (width < 2 || height < 2 || pixels.length < width * height * 4) return null;
  const corners: ReadonlyArray<readonly [number, number]> = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]];
  let red = 0;
  let green = 0;
  let blue = 0;
  for (const [x, y] of corners) {
    const index = (y * width + x) * 4;
    red += pixels[index] ?? 0;
    green += pixels[index + 1] ?? 0;
    blue += pixels[index + 2] ?? 0;
  }
  const backgroundRed = red / corners.length;
  const backgroundGreen = green / corners.length;
  const backgroundBlue = blue / corners.length;
  const pixelDistance = (x: number, y: number): number => {
    const index = (y * width + x) * 4;
    return Math.hypot((pixels[index] ?? 0) - backgroundRed, (pixels[index + 1] ?? 0) - backgroundGreen, (pixels[index + 2] ?? 0) - backgroundBlue);
  };
  const rowContainsContent = (y: number): boolean => {
    let count = 0;
    for (let x = 0; x < width; x += 2) if (pixelDistance(x, y) > 38) count += 1;
    return count > width * 0.09;
  };
  let top = 0;
  let bottom = height - 1;
  while (top < bottom && !rowContainsContent(top)) top += 1;
  while (bottom > top && !rowContainsContent(bottom)) bottom -= 1;
  const columnContainsContent = (x: number): boolean => {
    let count = 0;
    for (let y = top; y <= bottom; y += 2) if (pixelDistance(x, y) > 38) count += 1;
    return count > Math.max(4, (bottom - top) * 0.09);
  };
  let left = 0;
  let right = width - 1;
  while (left < right && !columnContainsContent(left)) left += 1;
  while (right > left && !columnContainsContent(right)) right -= 1;
  const contentWidth = right - left + 1;
  const contentHeight = bottom - top + 1;
  if (contentWidth < width * 0.45 || contentHeight < height * 0.45) return null;
  return { x: left, y: top, width: contentWidth, height: contentHeight };
}

function detectForegroundBounds(image: HTMLImageElement): ForegroundBounds | null {
  const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
  const scale = Math.min(1, 560 / longestSide);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, width, height);
  const detected = findContentBoundsFromPixels(width, height, context.getImageData(0, 0, width, height).data);
  if (!detected) return null;
  return { x: Math.round(detected.x / scale), y: Math.round(detected.y / scale), width: Math.round(detected.width / scale), height: Math.round(detected.height / scale) };
}

export function chooseSafeDocumentCropRect(sourceWidth: number, sourceHeight: number, detectedForeground: ForegroundBounds | null): DocumentCropRect | null {
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) return null;
  const sourceAspectRatio = sourceWidth / sourceHeight;
  const isAlreadyDocumentLike = Math.abs(sourceAspectRatio - DOCUMENT_CROP_ASPECT_RATIO) <= DOCUMENT_LIKE_ASPECT_TOLERANCE;

  if (isAlreadyDocumentLike) {
    return { x: 0, y: 0, width: sourceWidth, height: sourceHeight };
  }

  const detectedRect = detectedForeground
    ? computeForegroundDocumentCropRect(sourceWidth, sourceHeight, detectedForeground)
    : computeCenteredDocumentCropRect(sourceWidth, sourceHeight);
  return detectedRect ? normalizeCropToDocumentRatio(sourceWidth, sourceHeight, detectedRect) : null;
}

function statusCopy(status: AnalysisStatus): string {
  switch (status) {
    case "ready": return "Spécimen prêt";
    case "scanning": return "Analyse locale en cours";
    case "success": return "Données validées";
    case "not-cin": return "Document non reconnu";
    case "unreadable": return "Image insuffisamment lisible";
    case "error": return "Analyse indisponible";
    default: return "Espace prêt";
  }
}

function engineStatusCopy(state: EngineState): string {
  switch (state) {
    case "ready": return "Moteur local prêt";
    case "model-missing": return "Modèle local absent";
    case "unavailable": return "Moteur local indisponible";
    default: return "Vérification du moteur";
  }
}

function engineStatusNotice(state: EngineState): string {
  if (state === "model-missing") {
    return "Le service Ollama répond, mais le modèle de vision configuré n’est pas installé. Vérifiez CIN_VISION_MODEL, installez ce modèle avec Ollama, puis actualisez le contrôle.";
  }
  if (state === "unavailable") {
    return "Le moteur local ne répond pas. Ouvrez Ollama, vérifiez que l’API Node.js est démarrée, puis actualisez le contrôle.";
  }
  return "La disponibilité du moteur local est en cours de vérification.";
}

function CaptureQualityPanel({ assessment }: { assessment: CaptureQualityAssessment }): JSX.Element {
  return (
    <aside className={assessment.hasAttention ? "capture-quality is-attention" : "capture-quality"} aria-label="Contrôles de préparation de l’image">
      <div className="capture-quality__header"><div><span>Pré-contrôles de capture</span><p>Des aides déterministes avant l’analyse ; elles ne remplacent pas la lecture locale.</p></div><ShieldCheck size={17} /></div>
      <ul>
        {assessment.checks.map((check) => (
          <li key={check.id} className={`capture-check capture-check--${check.state}`}>
            <span aria-hidden="true">{check.state === "ready" ? <Check size={13} /> : check.state === "attention" ? <TriangleAlert size={13} /> : <LoaderCircle className="spin" size={13} />}</span>
            <div><strong>{check.label}</strong><p>{check.detail}</p></div>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function BrandMark(): JSX.Element {
  return (
    <span className="brand-wordmark" aria-hidden="true">
      <b>CIN</b><i>Reader</i>
    </span>
  );
}

function GitHubMark(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M12 2.2a9.8 9.8 0 0 0-3.1 19.1c.5.1.7-.2.7-.5v-1.9c-2.7.6-3.3-1.2-3.3-1.2-.4-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-4.9 0-1.1.4-2 1-2.7-.1-.2-.4-1.3.1-2.7 0 0 .8-.3 2.7 1a9.5 9.5 0 0 1 4.9 0c1.9-1.3 2.7-1 2.7-1 .5 1.4.2 2.5.1 2.7.6.7 1 1.6 1 2.7 0 3.8-2.3 4.6-4.6 4.9.4.3.7 1 .7 1.9v2.8c0 .3.2.6.7.5A9.8 9.8 0 0 0 12 2.2Z" />
    </svg>
  );
}

function ThemeToggle(): JSX.Element {
  const { theme, toggleTheme } = useTheme();
  const nextThemeLabel = theme === "light" ? "Activer le mode sombre" : "Activer le mode clair";

  return (
    <button className="theme-toggle" type="button" onClick={toggleTheme} aria-label={nextThemeLabel} title={nextThemeLabel} aria-pressed={theme === "dark"}>
      <Sun size={14} aria-hidden="true" />
      <span className="theme-toggle__track" aria-hidden="true"><i /></span>
      <Moon size={13} aria-hidden="true" />
    </button>
  );
}

function JsonFieldLine({ line, name, field, comma = true }: { line: number; name: string; field: StructuredField; comma?: boolean }): JSX.Element {
  return (
    <span className="syntax-line">
      <span className="line-number">{line}</span>
      <span className="token-key">&quot;{name}&quot;</span><span className="token-punctuation">: </span><span className="token-punctuation">&#123;</span><span className="token-key">&quot;value&quot;</span><span className="token-punctuation">: </span>
      <span className={field.value ? "token-string" : "token-null"}>{field.value ? `"${field.value}"` : "null"}</span><span className="token-punctuation">, </span><span className="token-key">&quot;status&quot;</span><span className="token-punctuation">: </span><span className="token-string">&quot;{field.status}&quot;</span><span className="token-punctuation">&#125;{comma ? "," : ""}</span>
    </span>
  );
}

function JsonPreview({ status, fields }: { status: AnalysisStatus; fields: CinFields }): JSX.Element {
  const currentStatus = status === "idle" ? "awaiting_image" : status;
  return (
    <pre className="syntax-code" aria-label="Aperçu de réponse JSON structurée"><code>
      <span className="syntax-line"><span className="line-number">1</span><span className="token-punctuation">{"{"}</span></span>
      <span className="syntax-line"><span className="line-number">2</span><span className="token-key">&quot;schemaVersion&quot;</span><span className="token-punctuation">: </span><span className="token-string">&quot;cin-reader.v1&quot;</span><span className="token-punctuation">,</span></span>
      <span className="syntax-line"><span className="line-number">3</span><span className="token-key">&quot;status&quot;</span><span className="token-punctuation">: </span><span className="token-string">&quot;{currentStatus}&quot;</span><span className="token-punctuation">,</span></span>
      <span className="syntax-line"><span className="line-number">4</span><span className="token-key">&quot;document&quot;</span><span className="token-punctuation">: &#123;</span><span className="token-key"> &quot;type&quot;</span><span className="token-punctuation">: </span><span className="token-string">&quot;cin_marocaine&quot;</span><span className="token-punctuation">, ... &#125;,</span></span>
      <span className="syntax-line"><span className="line-number">5</span><span className="token-key">&quot;fields&quot;</span><span className="token-punctuation">: &#123;</span></span>
      <JsonFieldLine line={6} name="prénom" field={fields.prénom} />
      <JsonFieldLine line={7} name="nom" field={fields.nom} />
      <JsonFieldLine line={8} name="dateNaissance" field={fields.dateNaissance} />
      <JsonFieldLine line={9} name="numeroCIN" field={fields.numeroCIN} />
      <JsonFieldLine line={10} name="dateFinValidite" field={fields.dateFinValidite} comma={false} />
      <span className="syntax-line"><span className="line-number">11</span><span className="token-punctuation">&#125;,</span></span>
      <span className="syntax-line"><span className="line-number">12</span><span className="token-key">&quot;engineVersion&quot;</span><span className="token-punctuation">: </span><span className="token-string">&quot;ocr-v1&quot;</span><span className="token-punctuation">,</span></span>
      <span className="syntax-line"><span className="line-number">13</span><span className="token-key">&quot;warnings&quot;</span><span className="token-punctuation">: []</span></span>
      <span className="syntax-line"><span className="line-number">14</span><span className="token-punctuation">{"}"}</span></span>
    </code></pre>
  );
}

function HeroVisual(): JSX.Element {
  return (
    <div className="hero-visual hero-visual--single" aria-label="Aperçu du résultat documentaire structuré">
      <div className="hero-json-stage" aria-hidden="true">
        <JsonPreview status="success" fields={heroDemoFields} />
      </div>
      <div className="hero-specimen-shell" aria-hidden="true">
        <span className="hero-specimen-shell__corner hero-specimen-shell__corner--top-left" />
        <span className="hero-specimen-shell__corner hero-specimen-shell__corner--top-right" />
        <span className="hero-specimen-shell__corner hero-specimen-shell__corner--bottom-left" />
        <span className="hero-specimen-shell__corner hero-specimen-shell__corner--bottom-right" />
        <img className="hero-specimen-image" src="/cin-reader-specimen-carte-identite-nationale-final.png" alt="Carte fictive avec titre de carte d’identité nationale et champs uniques" />
      </div>
    </div>
  );
}

function WorkflowPage({ onBack }: { onBack: () => void }): JSX.Element {
  return (
    <section className="info-view security-view" aria-labelledby="workflow-title">
      <InfoHeader eyebrow="" title="" description="CIN Reader structure l’expérience autour d’un chemin simple : fournir un spécimen fictif, contrôler sa lisibilité et restituer uniquement les informations qui peuvent être lues avec fiabilité." onBack={onBack} />
      <div className="security-grid" aria-label="Les trois temps de la lecture documentaire">
        <article><UploadCloud size={22} /><h2>Déposer un spécimen fictif</h2><p>L’espace d’analyse accepte une image de démonstration et indique immédiatement si son format convient au parcours.</p></article>
        <article><ScanLine size={22} /><h2>Vérifier avant de lire</h2><p>Le support est préparé et contrôlé avant toute lecture afin de préserver une image exploitable et un résultat cohérent.</p></article>
        <article><RefreshCw size={22} /><h2>Lecture temporaire</h2><p>L’image est utilisée le temps du parcours et n’est pas conservée par l’interface.</p></article>
        <article><Check size={22} /><h2>Restituer avec prudence</h2><p>Les informations lues sont présentées clairement. En cas de doute, elles restent non déterminées.</p></article>
      </div>
    </section>
  );
}

function InfoHeader({ eyebrow, title, description, onBack }: { eyebrow: string; title: string; description: string; onBack: () => void }): JSX.Element {
  return (
    <div className="info-header">
      <button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16} /> Retour à l’accueil</button>
      <p className="section-kicker">{eyebrow}</p>
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
  );
}

function CropReview({
  localImage,
  cropProposal,
  isScanning,
  onEdit,
  onReset,
}: {
  localImage: LocalImage;
  cropProposal: CropProposal;
  isScanning: boolean;
  onEdit: () => void;
  onReset: () => void;
}): JSX.Element {
  const [showOriginal, setShowOriginal] = useState(false);
  const [zoom, setZoom] = useState(1);
  const canComparePreviews = !isScanning;
  const isShowingOriginal = canComparePreviews && showOriginal;
  const previewWidth = isShowingOriginal ? localImage.width : cropProposal.width;
  const previewHeight = isShowingOriginal ? localImage.height : cropProposal.height;
  const correctionLabel = cropProposal.correction === "manual-perspective"
    ? "Perspective corrigée manuellement"
    : "Perspective corrigée automatiquement";
  const stageLabel = isScanning ? "Analyse locale en cours" : "Document redressé et prêt";
  return (
    <div className="crop-review">
      <div className="crop-review__header">
        <div><strong>{stageLabel}</strong><p>{isScanning ? "Le moteur local lit uniquement l’image redressée." : "Les quatre coins ont été utilisés pour cadrer le document et corriger sa perspective."}</p></div>
        {!isScanning ? <div className="crop-review__actions"><button className="crop-review__edit" type="button" onClick={onEdit}><ScanLine size={14} /> Ajuster les coins</button><button className="preview-reset" type="button" onClick={onReset} aria-label="Retirer l’image sélectionnée"><X size={16} /></button></div> : null}
      </div>
      <figure className={`auto-crop-preview auto-crop-preview--captured${isScanning ? " is-scanning" : ""}`}>
        <figcaption>{isScanning ? "Analyse de l’image redressée" : isShowingOriginal ? "Image originale" : correctionLabel}</figcaption>
        <div
          className="document-preview-stage"
          style={{
            "--document-zoom": zoom,
            "--document-preview-ratio": `${previewWidth} / ${previewHeight}`,
          } as CSSProperties}
        >
          <img src={isShowingOriginal ? localImage.dataUrl : cropProposal.dataUrl} alt={isShowingOriginal ? "Spécimen avant correction de perspective" : "Document redressé après correction de perspective"} />
        </div>
        {isScanning ? <div className="scan-overlay" aria-hidden="true"><span className="scan-corner top-left" /><span className="scan-corner top-right" /><span className="scan-corner bottom-left" /><span className="scan-corner bottom-right" /><span className="scan-line" /></div> : null}
      </figure>
      {!isScanning ? <div className="document-zoom-toolbar" aria-label="Contrôles de zoom"><button type="button" onClick={() => setZoom((current) => clampDocumentZoom(current - 0.2))} disabled={zoom <= 1} aria-label="Réduire le zoom"><ZoomOut size={15} /></button><output aria-live="polite">{Math.round(zoom * 100)}%</output><button type="button" onClick={() => setZoom((current) => clampDocumentZoom(current + 0.2))} disabled={zoom >= 2.4} aria-label="Augmenter le zoom"><ZoomIn size={15} /></button><button className="document-zoom-reset" type="button" onClick={() => setZoom(1)} disabled={zoom === 1}>Réinitialiser</button></div> : null}
      {canComparePreviews ? <div className="preview-switch" aria-label="Aperçu informatif de l’image"><span>{correctionLabel}</span><div><button className={!showOriginal ? "is-active" : ""} type="button" onClick={() => { setShowOriginal(false); setZoom(1); }} aria-pressed={!showOriginal}>Préparation</button><button className={showOriginal ? "is-active" : ""} type="button" onClick={() => { setShowOriginal(true); setZoom(1); }} aria-pressed={showOriginal}>Original</button></div></div> : null}
    </div>
  );
}

export function resultSummary(status: AnalysisStatus): { title: string; detail: string; tone: "quiet" | "success" | "warning" | "error" } {
  if (status === "success") return { title: "Lecture terminée", detail: "Les informations structurées sont disponibles ci-dessous.", tone: "success" };
  if (status === "partial") return { title: "Lecture partielle", detail: "Les champs clairement visibles sont conservés ; les autres restent non déterminés.", tone: "warning" };
  if (status === "not-cin") return { title: "Support non reconnu", detail: "Le document ne correspond pas au périmètre de démonstration.", tone: "warning" };
  if (status === "unreadable") return { title: "Lecture non exploitable", detail: "Aucun champ n’est assez fiable : choisissez une nouvelle image de la CIN entière.", tone: "warning" };
  if (status === "error") return { title: "Analyse interrompue", detail: "Aucune donnée n’est retenue lorsque le contrôle échoue.", tone: "error" };
  return { title: "En attente d’un spécimen", detail: "Importez une image fictive pour préparer la lecture locale.", tone: "quiet" };
}

function CinReaderApp(): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>("home");
  const [localImage, setLocalImage] = useState<LocalImage | null>(null);
  const [status, setStatus] = useState<AnalysisStatus>("idle");
  const [analysis, setAnalysis] = useState<CinAnalysis | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scanStep, setScanStep] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [cropProposal, setCropProposal] = useState<CropProposal | null>(null);
  const [isEditingDocument, setIsEditingDocument] = useState(false);
  const [engineState, setEngineState] = useState<EngineState>("checking");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [downloadState, setDownloadState] = useState<"idle" | "downloaded" | "error">("idle");
  const copyResetTimer = useRef<number | null>(null);
  const downloadResetTimer = useRef<number | null>(null);

  async function refreshEngineStatus(): Promise<void> {
    setEngineState("checking");
    try {
      const response = await fetch("/api/engine-status");
      const payload = (await response.json()) as LocalEngineStatus;
      setEngineState(payload.status === "ready" ? "ready" : payload.status === "model-missing" ? "model-missing" : "unavailable");
    } catch {
      setEngineState("unavailable");
    }
  }

  useEffect(() => {
    void refreshEngineStatus();
  }, []);
  function resetCopyState(): void {
    if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
    copyResetTimer.current = window.setTimeout(() => setCopyState("idle"), 2200);
  }

  async function copyJson(): Promise<void> {
    if (!analysis) return;
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(serializeAnalysisJson(analysis));
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
    resetCopyState();
  }

  function resetDownloadState(): void {
    if (downloadResetTimer.current !== null) window.clearTimeout(downloadResetTimer.current);
    downloadResetTimer.current = window.setTimeout(() => setDownloadState("idle"), 2200);
  }

  function downloadJson(): void {
    if (!analysis) return;
    try {
      const blob = new Blob([serializeAnalysisJson(analysis)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "cin-reader-result.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setDownloadState("downloaded");
    } catch {
      setDownloadState("error");
    }
    resetDownloadState();
  }

  function resetAnalysis(): void {
    setCopyState("idle");
    setDownloadState("idle");
    setLocalImage(null);
    setAnalysis(null);
    setNotice(null);
    setStatus("idle");
    setScanStep(0);
    setCropProposal(null);
    setIsEditingDocument(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  function openView(nextView: View): void {
    if (view === "analysis" && nextView !== "analysis") resetAnalysis();
    setView(nextView);
    window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  }

  async function selectFile(file: File | undefined): Promise<void> {
    setNotice(null);
    setAnalysis(null);
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setStatus("error");
      setNotice("Le fichier doit être une image JPEG, PNG ou WebP.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setStatus("error");
      setNotice("L’image dépasse la limite autorisée de 7 Mo.");
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      const browserImage = await loadBrowserImage(dataUrl);
      setLocalImage(await normalizeDocumentOrientation(file, dataUrl, browserImage));
      setCropProposal(null);
      setIsEditingDocument(true);
      setStatus("idle");
    } catch {
      setStatus("error");
      setNotice("La lecture locale de l’image a échoué.");
    }
  }

  function onInputChange(event: ChangeEvent<HTMLInputElement>): void {
    void selectFile(event.target.files?.[0]);
  }

  function completeDocumentScan(document: ScannedDocument): void {
    setCropProposal(document);
    setIsEditingDocument(false);
    setAnalysis(null);
    setNotice(null);
    setStatus("ready");
  }

  function editDocumentScan(): void {
    setAnalysis(null);
    setNotice(null);
    setStatus("idle");
    setIsEditingDocument(true);
  }

  function onDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setIsDragging(false);
    void selectFile(event.dataTransfer.files?.[0]);
  }

  async function runAnalysis(): Promise<void> {
    if (!localImage || !cropProposal || status === "scanning") return;
    if (engineState !== "ready") {
      setStatus("error");
      setAnalysis(buildClientError("OCR_UNAVAILABLE"));
      setNotice(engineStatusNotice(engineState));
      return;
    }
    const selectedDataUrl = cropProposal.dataUrl;
    const selectedFileName = cropProposal.fileName;
    const selectedMimeType = cropProposal.mimeType;
    const selectedSize = cropProposal.size || dataUrlByteLength(selectedDataUrl);
    if (!selectedSize) {
      setStatus("error");
      setAnalysis(buildClientError("FILE_REJECTED"));
      setNotice("L’image recadrée ne peut pas être préparée pour l’analyse. Choisissez un autre spécimen fictif.");
      return;
    }
    setStatus("scanning");
    setAnalysis(null);
    setNotice(null);
    setScanStep(0);
    const stepInterval = window.setInterval(() => setScanStep((current) => Math.min(current + 1, scanSteps.length - 1)), 850);
    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: selectedFileName,
          mimeType: selectedMimeType,
          size: selectedSize,
          dataUrl: selectedDataUrl,
        }),
      });
      const payload = (await response.json()) as CinAnalysis;
      setAnalysis(payload);
      setStatus(payload.status);
      if (payload.status === "error") {
        setNotice(analysisErrorNotice(payload.code));
      } else if (payload.status === "unreadable") {
        setNotice(payload.warnings[0] ?? "Importez une nouvelle photo complète et plus lisible.");
      }
    } catch {
      setStatus("error");
      setAnalysis(buildClientError("INTERNAL_ERROR"));
      setNotice("La connexion au serveur local a échoué. Vérifie que l’API Node.js est démarrée.");
    } finally {
      window.clearInterval(stepInterval);
    }
  }

  const fields = analysis?.fields ?? emptyFields;
  const hasResult = status === "success" || status === "partial" || status === "not-cin" || status === "unreadable";
  const currentResultSummary = resultSummary(status);
  const captureAssessment = cropProposal
    ? assessCaptureQuality(
      cropProposal.width,
      cropProposal.height,
      { x: 0, y: 0, width: cropProposal.width, height: cropProposal.height },
    )
    : null;

  return (
    <main className={`app-shell app-shell--${view}`}>
      <header className="topbar">
        <button className="brand-lockup" type="button" onClick={() => openView("home")} aria-label="Retour à l’accueil CINReader">
          <BrandMark />
        </button>
        <nav className="primary-nav" aria-label="Navigation principale">
          <button className={view === "workflow" ? "is-current" : ""} type="button" onClick={() => openView("workflow")}>Workflow</button>
          <button className={view === "security" ? "is-current" : ""} type="button" onClick={() => openView("security")}>Sécurité</button>
          <a className="github-link" href="https://github.com/omridounia/cin-ocr-intelligence" target="_blank" rel="noreferrer" aria-label="Ouvrir le dépôt GitHub CIN OCR Intelligence" title="Dépôt GitHub"><GitHubMark /></a>
        </nav>
        <div className="topbar-actions">
          <span className="local-status"><i aria-hidden="true" /> Local</span>
          <ThemeToggle />
        </div>
      </header>

      {view === "home" ? (
        <section className="hero" aria-labelledby="home-title">
          <div className="hero-copy">
            <h1 id="home-title">Comprendre le document.<br /><span>Agir avec précision.</span></h1>
            <p>Un prototype local pour démontrer la lecture d’un spécimen CIN fictif et la restitution d’informations structurées, avec une approche prudente.</p>
            <div className="hero-actions">
              <button className="primary-button primary-button--hero" type="button" onClick={() => openView("analysis")}><UploadCloud size={17} /> Analyser un spécimen <ChevronRight size={17} /></button>
              <button className="quiet-link" type="button" onClick={() => openView("workflow")}>Comprendre le parcours <ChevronRight size={15} /></button>
            </div>
          </div>
          <HeroVisual />
        </section>
      ) : null}

      {view === "workflow" ? <WorkflowPage onBack={() => openView("home")} /> : null}

      {view === "security" ? (
        <section className="info-view security-view" aria-labelledby="security-title">
          <InfoHeader eyebrow="" title="" description="CINReader est conçu comme un prototype de démonstration responsable : le support est contrôlé, la lecture reste locale et toute information incertaine est explicitement signalée." onBack={() => openView("home")} />
          <div className="security-grid">
            <article><ShieldCheck size={22} /><h2>Traitement local</h2><p>Le parcours de démonstration s’exécute sur le poste de travail, sans transférer l’image vers un service distant.</p></article>
            <article><LockKeyhole size={22} /><h2>Contrôle du support</h2><p>Le format et la taille du spécimen sont vérifiés avant le lancement de la lecture documentaire.</p></article>
            <article><RefreshCw size={22} /><h2>Lecture temporaire</h2><p>L’image est utilisée le temps du parcours et n’est pas conservée par l’interface.</p></article>
            <article><Check size={22} /><h2>Restitution prudente</h2><p>Une information absente, ambiguë ou masquée reste non déterminée plutôt que d’être supposée.</p></article>
          </div>
        </section>
      ) : null}

      {view === "analysis" ? (
        <section className="analysis-view" aria-labelledby="analyse-title">
          <button className="back-link" type="button" onClick={() => openView("home")}><ArrowLeft size={16} /> Retour à l’accueil</button>
          <div className="workspace-heading"><div><h1 id="analyse-title">Espace d’analyse</h1><p>Choisissez une image de démonstration, puis lancez la lecture locale pour restituer les informations structurées.</p></div><button className={`engine-state engine-state--${engineState}`} type="button" onClick={() => void refreshEngineStatus()} aria-label="Actualiser l’état du moteur local">{engineState === "ready" ? <Check size={15} /> : engineState === "checking" ? <LoaderCircle className="spin" size={15} /> : <TriangleAlert size={15} />}{engineStatusCopy(engineState)}<RefreshCw size={13} /></button></div>
          <div className="workspace-grid">
            <article className="document-panel"><div className="panel-label"><span>Spécimen</span><span>{isEditingDocument ? "Scanner actif" : localImage ? "Image chargée" : "En attente"}</span></div><input ref={inputRef} className="sr-only" id="cin-image-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={onInputChange} />
              {localImage ? isEditingDocument ? <DocumentScanner source={localImage} initialQuad={cropProposal?.quad} onCancel={() => cropProposal ? setIsEditingDocument(false) : resetAnalysis()} onComplete={completeDocumentScan} /> : cropProposal ? <CropReview localImage={localImage} cropProposal={cropProposal} isScanning={status === "scanning"} onEdit={editDocumentScan} onReset={resetAnalysis} /> : null : <div className={isDragging ? "drop-zone is-dragging" : "drop-zone"} onDragEnter={() => setIsDragging(true)} onDragLeave={() => setIsDragging(false)} onDragOver={(event) => event.preventDefault()} onDrop={onDrop}><span className="upload-symbol" aria-hidden="true"><ImagePlus size={24} /></span><h2>Déposez un spécimen fictif</h2><p>JPEG, PNG ou WebP — 7 Mo maximum</p><label className="secondary-button" htmlFor="cin-image-input"><UploadCloud size={16} /> Choisir une image</label></div>}
              {captureAssessment ? <CaptureQualityPanel assessment={captureAssessment} /> : null}
              {cropProposal && !isEditingDocument ? <div className="file-summary"><FileImage size={16} /><span>{cropProposal.correction === "manual-perspective" ? "Perspective corrigée manuellement" : "Perspective corrigée automatiquement"}</span><small>{Math.ceil(cropProposal.size / 1024)} Ko</small></div> : null}
              {engineState !== "ready" && engineState !== "checking" ? <div className="engine-preflight" role="status"><TriangleAlert size={15} /><span>{engineStatusNotice(engineState)}</span><button type="button" onClick={() => void refreshEngineStatus()}>Actualiser</button></div> : null}
              {!isEditingDocument ? <button className="primary-button analysis-action" type="button" disabled={!cropProposal || status === "scanning" || engineState !== "ready"} onClick={() => void runAnalysis()}>{status === "scanning" ? <LoaderCircle className="spin" size={18} /> : <ScanLine size={18} />}{status === "scanning" ? "Analyse locale en cours" : !cropProposal ? "Redressement requis" : engineState !== "ready" ? "Moteur local requis" : "Lancer l’analyse"}{status !== "scanning" ? <ChevronRight size={18} /> : null}</button> : null}
            </article>
            <article className="result-panel"><div className="panel-label"><span>Données structurées</span><span>{analysis ? analysis.engineVersion : "ocr-v1"}</span></div>
              {status === "scanning" ? <div className="analysis-progress" aria-live="polite"><div className="progress-header"><span className="progress-pulse"><ScanLine size={17} /></span><div><strong>Extraction en cours</strong><p>Le moteur local traite le document.</p></div></div><ol>{scanSteps.map((step, index) => <li key={step} className={index < scanStep ? "is-complete" : index === scanStep ? "is-current" : ""}><span>{index < scanStep ? <Check size={12} /> : index + 1}</span>{step}</li>)}</ol></div> : <div className={`result-summary result-summary--${currentResultSummary.tone}`}><span aria-hidden="true">{currentResultSummary.tone === "success" ? <Check size={15} /> : currentResultSummary.tone === "quiet" ? <FileImage size={15} /> : <TriangleAlert size={15} />}</span><div><strong>{currentResultSummary.title}</strong><p>{currentResultSummary.detail}</p></div></div>}
              {status === "not-cin" || status === "unreadable" || status === "error" ? <div className={status === "error" ? "notice-box is-error" : "notice-box"} role="status"><TriangleAlert size={19} /><div><strong>{status === "not-cin" ? "Le document ne correspond pas à une CIN reconnue." : status === "unreadable" ? "L’image ne permet pas une lecture fiable." : "L’analyse ne peut pas être finalisée."}</strong><p>{notice ?? "Choisissez un autre spécimen fictif ou réessayez l’analyse."}</p></div></div> : null}
              {status === "idle" ? <div className="analysis-empty-state"><span aria-hidden="true"><FileImage size={24} /></span><div><strong>Un résultat structuré apparaîtra ici.</strong><p>Les cinq champs restent vides tant qu’aucun spécimen fictif n’a été contrôlé par le moteur local.</p></div></div> : null}
              <dl className={status === "success" ? "field-list is-revealed" : "field-list"}><div><dt>Prénom</dt><dd className={fields.prénom.value ? "" : "is-empty"}>{displayValue(fields.prénom.value)}</dd></div><div><dt>Nom</dt><dd className={fields.nom.value ? "" : "is-empty"}>{displayValue(fields.nom.value)}</dd></div><div><dt>Date de naissance</dt><dd className={fields.dateNaissance.value ? "" : "is-empty"}>{formatDate(fields.dateNaissance.value)}</dd></div><div><dt>Numéro CIN</dt><dd className={fields.numeroCIN.value ? "field-mono" : "is-empty"}>{displayValue(fields.numeroCIN.value)}</dd></div><div><dt>Fin de validité</dt><dd className={fields.dateFinValidite.value ? "" : "is-empty"}>{formatDate(fields.dateFinValidite.value)}</dd></div></dl>
              {analysis ? <div className="result-actions"><button className="text-button result-copy-button" type="button" onClick={() => void copyJson()}><Copy size={15} /> {copyState === "copied" ? "JSON copié" : "Copier le JSON"}</button><button className="text-button result-copy-button" type="button" onClick={downloadJson}><Download size={15} /> {downloadState === "downloaded" ? "JSON téléchargé" : "Télécharger le JSON"}</button>{copyState === "error" ? <span className="copy-feedback copy-feedback--error" role="status">Copie indisponible dans ce navigateur.</span> : copyState === "copied" ? <span className="copy-feedback" role="status" aria-live="polite"><Check size={13} /> Copié</span> : null}{downloadState === "error" ? <span className="copy-feedback copy-feedback--error" role="status">Téléchargement indisponible.</span> : downloadState === "downloaded" ? <span className="copy-feedback" role="status" aria-live="polite"><Check size={13} /> Téléchargé</span> : null}</div> : null}
              {hasResult || status === "error" ? <button className="text-button" type="button" onClick={resetAnalysis}><RefreshCw size={15} /> Analyser un autre spécimen</button> : null}
            </article>
          </div>
        </section>
      ) : null}

    </main>
  );
}

export default function App(): JSX.Element {
  return <ThemeProvider defaultTheme="light" switchable><CinReaderApp /></ThemeProvider>;
}
