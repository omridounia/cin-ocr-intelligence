export type DocumentCropRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DocumentCorrection = "none" | "cropped";

export type PreparedDocument = {
  status: "ready";
  dataUrl: string;
  width: number;
  height: number;
  rect: DocumentCropRect;
  correction: DocumentCorrection;
};

export type ReimportDecision = {
  status: "reimport";
  code: "INSUFFICIENT_DEFINITION";
  notice: string;
};

export type DocumentPreparationResult = PreparedDocument | ReimportDecision;

const MIN_DOCUMENT_SHORT_EDGE = 220;
const MAX_SAMPLE_SIDE = 560;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function fullRect(width: number, height: number): DocumentCropRect {
  return { x: 0, y: 0, width, height };
}

/**
 * Détecte seulement les marges uniformes autour d’un support. Cette routine ne
 * tourne pas l’image et ne redresse jamais sa perspective : les pixels utiles
 * restent dans leur géométrie d’origine.
 */
export function findSimpleCropRectFromPixels(
  width: number,
  height: number,
  pixels: Uint8ClampedArray,
): DocumentCropRect {
  const fallback = fullRect(width, height);
  if (width < 2 || height < 2 || pixels.length < width * height * 4) return fallback;

  const corners: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  const background: [number, number, number] = [0, 0, 0];
  for (const [x, y] of corners) {
    const index = (y * width + x) * 4;
    background[0] += pixels[index] ?? 0;
    background[1] += pixels[index + 1] ?? 0;
    background[2] += pixels[index + 2] ?? 0;
  }
  const backgroundRed = background[0] / corners.length;
  const backgroundGreen = background[1] / corners.length;
  const backgroundBlue = background[2] / corners.length;

  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let contentPixels = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const index = (y * width + x) * 4;
      const distance = Math.hypot(
        (pixels[index] ?? 0) - backgroundRed,
        (pixels[index + 1] ?? 0) - backgroundGreen,
        (pixels[index + 2] ?? 0) - backgroundBlue,
      );
      if (distance <= 60) continue;
      contentPixels += 1;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }

  const sampledArea = Math.ceil(width / 2) * Math.ceil(height / 2);
  if (contentPixels < sampledArea * 0.05 || right <= left || bottom <= top) return fallback;

  const padding = Math.max(24, Math.round(Math.min(width, height) * 0.08));
  const crop = {
    x: clamp(left - padding, 0, width - 1),
    y: clamp(top - padding, 0, height - 1),
    width: 0,
    height: 0,
  };
  const cropRight = clamp(right + padding + 1, crop.x + 1, width);
  const cropBottom = clamp(bottom + padding + 1, crop.y + 1, height);
  crop.width = cropRight - crop.x;
  crop.height = cropBottom - crop.y;

  const coverage = (crop.width * crop.height) / (width * height);
  return coverage >= 0.94 ? fallback : crop;
}

function cropCanvas(source: HTMLCanvasElement, rect: DocumentCropRect): HTMLCanvasElement {
  const output = document.createElement("canvas");
  output.width = rect.width;
  output.height = rect.height;
  const context = output.getContext("2d");
  if (!context) return source;
  context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
  return output;
}

function reimport(): ReimportDecision {
  return {
    status: "reimport",
    code: "INSUFFICIENT_DEFINITION",
    notice: "L’image est trop petite pour une lecture locale fiable. Importez un spécimen fictif plus net et plus rapproché.",
  };
}

export async function prepareDocumentImage(image: HTMLImageElement): Promise<DocumentPreparationResult> {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (width < MIN_DOCUMENT_SHORT_EDGE || height < MIN_DOCUMENT_SHORT_EDGE) return reimport();

  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  const context = source.getContext("2d", { willReadFrequently: true });
  if (!context) return reimport();
  context.drawImage(image, 0, 0);

  const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(width, height));
  const sampleWidth = Math.max(1, Math.round(width * scale));
  const sampleHeight = Math.max(1, Math.round(height * scale));
  const sample = document.createElement("canvas");
  sample.width = sampleWidth;
  sample.height = sampleHeight;
  const sampleContext = sample.getContext("2d", { willReadFrequently: true });
  if (!sampleContext) return reimport();
  sampleContext.drawImage(source, 0, 0, sampleWidth, sampleHeight);
  const sampledRect = findSimpleCropRectFromPixels(
    sampleWidth,
    sampleHeight,
    sampleContext.getImageData(0, 0, sampleWidth, sampleHeight).data,
  );
  const rect = {
    x: Math.floor(sampledRect.x / scale),
    y: Math.floor(sampledRect.y / scale),
    width: Math.min(width, Math.ceil(sampledRect.width / scale)),
    height: Math.min(height, Math.ceil(sampledRect.height / scale)),
  };
  rect.x = clamp(rect.x, 0, width - 1);
  rect.y = clamp(rect.y, 0, height - 1);
  rect.width = clamp(rect.width, 1, width - rect.x);
  rect.height = clamp(rect.height, 1, height - rect.y);

  const didCrop = rect.x !== 0 || rect.y !== 0 || rect.width !== width || rect.height !== height;
  const prepared = didCrop ? cropCanvas(source, rect) : source;
  return {
    status: "ready",
    dataUrl: prepared.toDataURL("image/png"),
    width: prepared.width,
    height: prepared.height,
    rect,
    correction: didCrop ? "cropped" : "none",
  };
}