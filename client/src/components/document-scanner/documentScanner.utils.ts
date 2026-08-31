export type DocumentPoint = {
  x: number;
  y: number;
};

export type DocumentQuad = readonly [
  DocumentPoint,
  DocumentPoint,
  DocumentPoint,
  DocumentPoint,
];

export type DocumentScannerSource = {
  file: File;
  dataUrl: string;
  width: number;
  height: number;
};

export type DocumentDetection = {
  quad: DocumentQuad;
  detected: boolean;
  orientation: "landscape" | "portrait" | "unknown";
};

export type ScanCorrection = "automatic-perspective" | "manual-perspective";

export type ScannedDocument = {
  dataUrl: string;
  width: number;
  height: number;
  quad: DocumentQuad;
  correction: ScanCorrection;
  fileName: string;
  mimeType: "image/jpeg";
  size: number;
};

type CvDeletable = {
  delete(): void;
};

type CvMat = CvDeletable & {
  rows: number;
  cols: number;
  data32S?: Int32Array;
};

type CvMatVector = CvDeletable & {
  size(): number;
  get(index: number): CvMat;
};

type CvRuntime = {
  Mat: new () => CvMat;
  MatVector: new () => CvMatVector;
  Size: new (width: number, height: number) => unknown;
  CV_32FC2: unknown;
  COLOR_RGBA2GRAY: number;
  ADAPTIVE_THRESH_GAUSSIAN_C: number;
  THRESH_BINARY: number;
  MORPH_RECT: number;
  MORPH_CLOSE: number;
  RETR_LIST: number;
  CHAIN_APPROX_SIMPLE: number;
  INTER_LINEAR: number;
  BORDER_REPLICATE: number;
  imread(source: HTMLCanvasElement | HTMLImageElement): CvMat;
  imshow(canvas: HTMLCanvasElement, source: CvMat): void;
  cvtColor(source: CvMat, destination: CvMat, code: number): void;
  GaussianBlur(source: CvMat, destination: CvMat, size: unknown, sigmaX: number): void;
  Canny(source: CvMat, destination: CvMat, threshold1: number, threshold2: number): void;
  adaptiveThreshold(
    source: CvMat,
    destination: CvMat,
    maxValue: number,
    adaptiveMethod: number,
    thresholdType: number,
    blockSize: number,
    constant: number,
  ): void;
  getStructuringElement(shape: number, size: unknown): CvMat;
  morphologyEx(source: CvMat, destination: CvMat, operation: number, kernel: CvMat): void;
  findContours(
    image: CvMat,
    contours: CvMatVector,
    hierarchy: CvMat,
    mode: number,
    method: number,
  ): void;
  contourArea(contour: CvMat, oriented?: boolean): number;
  arcLength(curve: CvMat, closed: boolean): number;
  approxPolyDP(curve: CvMat, approximation: CvMat, epsilon: number, closed: boolean): void;
  isContourConvex(contour: CvMat): boolean;
  matFromArray(rows: number, columns: number, type: unknown, values: number[]): CvMat;
  getPerspectiveTransform(source: CvMat, destination: CvMat): CvMat;
  warpPerspective(
    source: CvMat,
    destination: CvMat,
    transform: CvMat,
    size: unknown,
    interpolation: number,
    borderMode: number,
  ): void;
};

const DETECTION_MAX_SIDE = 1100;
const OUTPUT_MAX_SIDE = 2200;
const MAX_OUTPUT_BYTES = 7 * 1024 * 1024;
const MIN_CIN_ASPECT_RATIO = 1.25;
const MAX_CIN_ASPECT_RATIO = 1.95;
const TARGET_CIN_ASPECT_RATIO = 1.586;
// La carte doit être entière. Une tolérance géométrique de 6 % absorbe le
// rayon des poignées, les coins arrondis et l'imprécision d'OpenCV ; elle ne
// doit jamais être interprétée comme l'autorisation de couper une zone métier.
const MIN_RETAINED_DOCUMENT_COVERAGE = 0.94;
// Un peu de fond doit rester visible autour des quatre coins physiques. Sans
// cette preuve, le bord de la photo pourrait être confondu avec un bord de CIN
// déjà coupée. Le seuil reste assez faible pour les prises de vue serrées.
const MIN_VISIBLE_DOCUMENT_MARGIN = 0.018;
const APPROXIMATION_FACTORS = [0.015, 0.02, 0.025, 0.03, 0.04, 0.05, 0.065] as const;

let openCvPromise: Promise<CvRuntime> | null = null;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function distance(first: DocumentPoint, second: DocumentPoint): number {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function cross(first: DocumentPoint, second: DocumentPoint, third: DocumentPoint): number {
  return (
    (second.x - first.x) * (third.y - second.y)
    - (second.y - first.y) * (third.x - second.x)
  );
}

export function polygonArea(points: DocumentQuad): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    if (!current || !next) continue;
    area += current.x * next.y - next.x * current.y;
  }
  return Math.abs(area) / 2;
}

export function orderDocumentCorners(points: readonly DocumentPoint[]): DocumentQuad {
  if (points.length !== 4) {
    throw new Error("Un document doit être défini par exactement quatre coins.");
  }

  const center = points.reduce(
    (result, point) => ({ x: result.x + point.x / 4, y: result.y + point.y / 4 }),
    { x: 0, y: 0 },
  );
  const aroundCenter = [...points].sort(
    (first, second) => Math.atan2(first.y - center.y, first.x - center.x)
      - Math.atan2(second.y - center.y, second.x - center.x),
  );
  let topLeftIndex = 0;
  for (let index = 1; index < aroundCenter.length; index += 1) {
    const point = aroundCenter[index];
    const currentTopLeft = aroundCenter[topLeftIndex];
    if (point && currentTopLeft && point.x + point.y < currentTopLeft.x + currentTopLeft.y) {
      topLeftIndex = index;
    }
  }
  const rotated = aroundCenter.map(
    (_, index) => aroundCenter[(topLeftIndex + index) % aroundCenter.length],
  );
  const first = rotated[0];
  const second = rotated[1];
  const third = rotated[2];
  const fourth = rotated[3];
  if (!first || !second || !third || !fourth) {
    throw new Error("Les quatre coins du document sont incomplets.");
  }
  if (cross(first, second, third) < 0) {
    return [first, fourth, third, second];
  }
  return [first, second, third, fourth];
}

export function defaultDocumentQuad(width: number, height: number): DocumentQuad {
  const insetX = Math.max(1, Math.round(width * 0.055));
  const insetY = Math.max(1, Math.round(height * 0.055));
  return [
    { x: insetX, y: insetY },
    { x: Math.max(insetX + 1, width - insetX), y: insetY },
    { x: Math.max(insetX + 1, width - insetX), y: Math.max(insetY + 1, height - insetY) },
    { x: insetX, y: Math.max(insetY + 1, height - insetY) },
  ];
}

export function isValidDocumentQuad(
  quad: DocumentQuad,
  width: number,
  height: number,
  minimumAreaRatio = 0.025,
): boolean {
  if (width <= 0 || height <= 0) return false;
  if (quad.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return false;
  const signs = quad.map((point, index) => {
    const second = quad[(index + 1) % quad.length];
    const third = quad[(index + 2) % quad.length];
    return second && third ? cross(point, second, third) : 0;
  });
  const allClockwise = signs.every((value) => value > 0.001);
  const allCounterClockwise = signs.every((value) => value < -0.001);
  if (!allClockwise && !allCounterClockwise) return false;
  const shortestSide = Math.min(
    distance(quad[0], quad[1]),
    distance(quad[1], quad[2]),
    distance(quad[2], quad[3]),
    distance(quad[3], quad[0]),
  );
  if (shortestSide < Math.max(12, Math.min(width, height) * 0.045)) return false;
  return polygonArea(quad) >= width * height * minimumAreaRatio;
}

export function clampDocumentPoint(
  point: DocumentPoint,
  width: number,
  height: number,
): DocumentPoint {
  return {
    x: clamp(point.x, 0, width),
    y: clamp(point.y, 0, height),
  };
}

export function computeWarpDimensions(
  quad: DocumentQuad,
  maximumSide = OUTPUT_MAX_SIDE,
): { width: number; height: number } {
  const naturalWidth = Math.max(distance(quad[0], quad[1]), distance(quad[3], quad[2]));
  const naturalHeight = Math.max(distance(quad[0], quad[3]), distance(quad[1], quad[2]));
  const scale = Math.min(1, maximumSide / Math.max(naturalWidth, naturalHeight));
  return {
    width: Math.max(2, Math.round(naturalWidth * scale)),
    height: Math.max(2, Math.round(naturalHeight * scale)),
  };
}

/**
 * Une CIN au recto est un document horizontal proche du format ID-1 (≈ 1,59).
 * La plage reste volontairement large pour tolérer la perspective, mais bloque
 * un quadrilatère manifestement vertical ou tronqué avant tout appel OCR.
 */
export function hasPlausibleCinAspectRatio(quad: DocumentQuad): boolean {
  const { width, height } = computeWarpDimensions(quad);
  const aspectRatio = width / height;
  return aspectRatio >= MIN_CIN_ASPECT_RATIO && aspectRatio <= MAX_CIN_ASPECT_RATIO;
}

/**
 * Exige que les quatre bords physiques soient visibles dans la photo source.
 * Une sélection collée au bord de l'image n'est pas une preuve suffisante :
 * elle peut représenter une CIN dont un côté est déjà hors champ.
 */
export function hasVisibleDocumentMargins(
  quad: DocumentQuad,
  imageWidth: number,
  imageHeight: number,
  minimumMargin = MIN_VISIBLE_DOCUMENT_MARGIN,
): boolean {
  if (imageWidth <= 0 || imageHeight <= 0) return false;
  const minimumX = Math.min(...quad.map((point) => point.x));
  const maximumX = Math.max(...quad.map((point) => point.x));
  const minimumY = Math.min(...quad.map((point) => point.y));
  const maximumY = Math.max(...quad.map((point) => point.y));
  return (
    minimumX / imageWidth >= minimumMargin &&
    (imageWidth - maximumX) / imageWidth >= minimumMargin &&
    minimumY / imageHeight >= minimumMargin &&
    (imageHeight - maximumY) / imageHeight >= minimumMargin
  );
}

/**
 * Repli pour les cartes claires sur un fond clair : le contour est estimé à
 * partir de la couleur moyenne des quatre coins de la photo. Une ligne ou une
 * colonne n'est retenue que si une portion suffisante diffère réellement du
 * fond, ce qui évite qu'un pixel isolé agrandisse artificiellement la zone.
 */
export function findDocumentQuadFromBackgroundPixels(
  width: number,
  height: number,
  pixels: Uint8ClampedArray,
): DocumentQuad | null {
  if (width < 4 || height < 4 || pixels.length < width * height * 4) return null;
  const corners: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  let backgroundRed = 0;
  let backgroundGreen = 0;
  let backgroundBlue = 0;
  for (const [x, y] of corners) {
    const index = (y * width + x) * 4;
    backgroundRed += pixels[index] ?? 0;
    backgroundGreen += pixels[index + 1] ?? 0;
    backgroundBlue += pixels[index + 2] ?? 0;
  }
  backgroundRed /= corners.length;
  backgroundGreen /= corners.length;
  backgroundBlue /= corners.length;

  const colorDistanceFromBackground = (x: number, y: number): number => {
    const index = (y * width + x) * 4;
    return Math.hypot(
      (pixels[index] ?? 0) - backgroundRed,
      (pixels[index + 1] ?? 0) - backgroundGreen,
      (pixels[index + 2] ?? 0) - backgroundBlue,
    );
  };
  const borderDistances: number[] = [];
  const borderStep = Math.max(1, Math.round(Math.min(width, height) / 120));
  for (let x = 0; x < width; x += borderStep) {
    borderDistances.push(colorDistanceFromBackground(x, 0));
    borderDistances.push(colorDistanceFromBackground(x, height - 1));
  }
  for (let y = 0; y < height; y += borderStep) {
    borderDistances.push(colorDistanceFromBackground(0, y));
    borderDistances.push(colorDistanceFromBackground(width - 1, y));
  }
  borderDistances.sort((first, second) => first - second);
  const backgroundNoise = borderDistances[Math.floor(borderDistances.length * 0.9)] ?? 0;
  // Un fond uni conserve le seuil sensible initial. Sur un bois, tissu ou
  // support sombre texturé, le seuil monte au-dessus de ses variations afin
  // que seule la carte claire soit considérée comme premier plan.
  const foregroundThreshold = Math.min(90, Math.max(24, backgroundNoise + 12));

  const differsFromBackground = (x: number, y: number): boolean => {
    return colorDistanceFromBackground(x, y) >= foregroundThreshold;
  };
  const rowContainsDocument = (y: number): boolean => {
    let count = 0;
    let samples = 0;
    for (let x = 0; x < width; x += 2) {
      samples += 1;
      if (differsFromBackground(x, y)) count += 1;
    }
    return count >= samples * 0.08;
  };

  let top = 0;
  let bottom = height - 1;
  while (top < bottom && !rowContainsDocument(top)) top += 1;
  while (bottom > top && !rowContainsDocument(bottom)) bottom -= 1;
  if (bottom - top < height * 0.12) return null;

  const columnContainsDocument = (x: number): boolean => {
    let count = 0;
    let samples = 0;
    for (let y = top; y <= bottom; y += 2) {
      samples += 1;
      if (differsFromBackground(x, y)) count += 1;
    }
    return count >= samples * 0.08;
  };
  let left = 0;
  let right = width - 1;
  while (left < right && !columnContainsDocument(left)) left += 1;
  while (right > left && !columnContainsDocument(right)) right -= 1;
  if (right - left < width * 0.12) return null;

  const padding = Math.max(1, Math.round(Math.min(width, height) * 0.008));
  left = Math.max(0, left - padding);
  right = Math.min(width, right + padding + 1);
  top = Math.max(0, top - padding);
  bottom = Math.min(height, bottom + padding + 1);
  const quad: DocumentQuad = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
  const dimensions = computeWarpDimensions(quad);
  const ratio = dimensions.width / dimensions.height;
  const canonicalRatio = ratio >= 1 ? ratio : 1 / ratio;
  const areaRatio = polygonArea(quad) / (width * height);
  if (
    canonicalRatio < MIN_CIN_ASPECT_RATIO ||
    canonicalRatio > MAX_CIN_ASPECT_RATIO ||
    areaRatio < 0.04 ||
    areaRatio > 0.965
  ) return null;
  return quad;
}

function signedPolygonArea(points: readonly DocumentPoint[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    if (!current || !next) continue;
    area += current.x * next.y - next.x * current.y;
  }
  return area / 2;
}

function lineIntersection(
  start: DocumentPoint,
  end: DocumentPoint,
  clipStart: DocumentPoint,
  clipEnd: DocumentPoint,
): DocumentPoint {
  const subjectX = end.x - start.x;
  const subjectY = end.y - start.y;
  const clipX = clipEnd.x - clipStart.x;
  const clipY = clipEnd.y - clipStart.y;
  const denominator = subjectX * clipY - subjectY * clipX;
  if (Math.abs(denominator) < 0.000001) return end;
  const offsetX = clipStart.x - start.x;
  const offsetY = clipStart.y - start.y;
  const factor = (offsetX * clipY - offsetY * clipX) / denominator;
  return {
    x: start.x + factor * subjectX,
    y: start.y + factor * subjectY,
  };
}

/** Intersection de deux polygones convexes par découpage de Sutherland-Hodgman. */
function convexIntersection(
  subject: readonly DocumentPoint[],
  clippingPolygon: readonly DocumentPoint[],
): DocumentPoint[] {
  let output = [...subject];
  const orientation = Math.sign(signedPolygonArea(clippingPolygon)) || 1;

  for (let index = 0; index < clippingPolygon.length; index += 1) {
    const clipStart = clippingPolygon[index];
    const clipEnd = clippingPolygon[(index + 1) % clippingPolygon.length];
    if (!clipStart || !clipEnd || output.length === 0) return [];
    const input = output;
    output = [];
    let start = input[input.length - 1];
    if (!start) continue;

    for (const end of input) {
      const endInside = orientation * cross(clipStart, clipEnd, end) >= -0.001;
      const startInside = orientation * cross(clipStart, clipEnd, start) >= -0.001;
      if (endInside) {
        if (!startInside) output.push(lineIntersection(start, end, clipStart, clipEnd));
        output.push(end);
      } else if (startInside) {
        output.push(lineIntersection(start, end, clipStart, clipEnd));
      }
      start = end;
    }
  }

  return output;
}

/**
 * Empêche une correction manuelle de conserver seulement une partie du
 * document tout en fabriquant un ratio plausible avec un trapèze.
 */
export function retainsDetectedDocumentCoverage(
  quad: DocumentQuad,
  detectedQuad: DocumentQuad,
  minimumCoverage = MIN_RETAINED_DOCUMENT_COVERAGE,
): boolean {
  const detectedArea = polygonArea(detectedQuad);
  if (detectedArea <= 0) return false;
  const retainedArea = Math.abs(signedPolygonArea(convexIntersection(detectedQuad, quad)));
  return retainedArea / detectedArea >= minimumCoverage;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === "object" && value !== null && "then" in value;
}

function looksLikeOpenCv(value: unknown): value is CvRuntime {
  return typeof value === "object" && value !== null && "Mat" in value && "imread" in value;
}

async function waitForOpenCv(candidate: unknown): Promise<CvRuntime> {
  let runtimeCandidate = candidate;
  if (isPromiseLike(runtimeCandidate)) runtimeCandidate = await runtimeCandidate;
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (looksLikeOpenCv(runtimeCandidate)) return runtimeCandidate;
    await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
  }
  throw new Error("OpenCV.js n’a pas pu être initialisé dans ce navigateur.");
}

async function getOpenCv(): Promise<CvRuntime> {
  if (!openCvPromise) {
    openCvPromise = import("@techstark/opencv-js").then(async (module) => {
      const namespace = module as unknown as { default?: unknown };
      return waitForOpenCv(namespace.default ?? module);
    });
  }
  return openCvPromise;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("L’image sélectionnée ne peut pas être ouverte."));
    image.src = dataUrl;
  });
}

function pointsFromApproximation(approximation: CvMat): DocumentQuad | null {
  if (approximation.rows !== 4 || !approximation.data32S || approximation.data32S.length < 8) {
    return null;
  }
  const points: DocumentPoint[] = [];
  for (let index = 0; index < 4; index += 1) {
    const x = approximation.data32S[index * 2];
    const y = approximation.data32S[index * 2 + 1];
    if (x === undefined || y === undefined) return null;
    points.push({ x, y });
  }
  return orderDocumentCorners(points);
}

function findBestQuad(
  cv: CvRuntime,
  binaryImage: CvMat,
  width: number,
  height: number,
): { quad: DocumentQuad; score: number; orientation: "landscape" | "portrait" } | null {
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  let best: { quad: DocumentQuad; score: number; orientation: "landscape" | "portrait" } | null = null;
  try {
    cv.findContours(binaryImage, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    const imageArea = width * height;
    for (let index = 0; index < contours.size(); index += 1) {
      const contour = contours.get(index);
      try {
        const contourArea = Math.abs(cv.contourArea(contour));
        if (contourArea < imageArea * 0.08 || contourArea > imageArea * 1.01) continue;
        const perimeter = cv.arcLength(contour, true);
        for (const factor of APPROXIMATION_FACTORS) {
          const approximation = new cv.Mat();
          try {
            cv.approxPolyDP(contour, approximation, perimeter * factor, true);
            if (approximation.rows !== 4 || !cv.isContourConvex(approximation)) continue;
            const quad = pointsFromApproximation(approximation);
            if (
              !quad ||
              !isValidDocumentQuad(quad, width, height, 0.12)
            ) continue;
            const areaRatio = polygonArea(quad) / imageArea;
            // Le cadre de la photo n'est jamais une preuve des quatre bords de
            // la carte. L'écarter évite d'accepter une CIN déjà coupée.
            if (areaRatio > 0.965) continue;
            const dimensions = computeWarpDimensions(quad);
            const aspectRatio = dimensions.width / dimensions.height;
            const canonicalAspectRatio = aspectRatio >= 1 ? aspectRatio : 1 / aspectRatio;
            if (
              canonicalAspectRatio < MIN_CIN_ASPECT_RATIO ||
              canonicalAspectRatio > MAX_CIN_ASPECT_RATIO
            ) continue;
            const orientation = aspectRatio >= 1 ? "landscape" : "portrait";
            const aspectCloseness = 1 - Math.min(
              1,
              Math.abs(canonicalAspectRatio - TARGET_CIN_ASPECT_RATIO) / 0.6,
            );
            const score = areaRatio + aspectCloseness * 0.25;
            if (!best || score > best.score) best = { quad, score, orientation };
          } finally {
            approximation.delete();
          }
        }
      } finally {
        contour.delete();
      }
    }
  } finally {
    hierarchy.delete();
    contours.delete();
  }
  return best;
}

export async function detectDocumentQuad(dataUrl: string): Promise<DocumentDetection> {
  const [cv, image] = await Promise.all([getOpenCv(), loadImage(dataUrl)]);
  const scale = Math.min(1, DETECTION_MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const sampleWidth = Math.max(2, Math.round(image.naturalWidth * scale));
  const sampleHeight = Math.max(2, Math.round(image.naturalHeight * scale));
  const sample = document.createElement("canvas");
  sample.width = sampleWidth;
  sample.height = sampleHeight;
  const context = sample.getContext("2d");
  if (!context) throw new Error("Le navigateur ne permet pas de préparer l’image.");
  context.drawImage(image, 0, 0, sampleWidth, sampleHeight);

  const source = cv.imread(sample);
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const edges = new cv.Mat();
  const thresholded = new cv.Mat();
  const closedEdges = new cv.Mat();
  const closedThreshold = new cv.Mat();
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
  try {
    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edges, 45, 135);
    cv.morphologyEx(edges, closedEdges, cv.MORPH_CLOSE, kernel);
    cv.adaptiveThreshold(
      blurred,
      thresholded,
      255,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C,
      cv.THRESH_BINARY,
      31,
      9,
    );
    cv.morphologyEx(thresholded, closedThreshold, cv.MORPH_CLOSE, kernel);

    const candidates = [
      findBestQuad(cv, closedEdges, sampleWidth, sampleHeight),
      findBestQuad(cv, closedThreshold, sampleWidth, sampleHeight),
    ].filter((candidate): candidate is { quad: DocumentQuad; score: number; orientation: "landscape" | "portrait" } => candidate !== null);
    const best = candidates.sort((first, second) => second.score - first.score)[0];
    if (!best) {
      const foregroundQuad = findDocumentQuadFromBackgroundPixels(
        sampleWidth,
        sampleHeight,
        context.getImageData(0, 0, sampleWidth, sampleHeight).data,
      );
      if (foregroundQuad) {
        const inverseScale = 1 / scale;
        const fullResolutionQuad = orderDocumentCorners(
          foregroundQuad.map((point) => ({ x: point.x * inverseScale, y: point.y * inverseScale })),
        );
        const dimensions = computeWarpDimensions(fullResolutionQuad);
        return {
          quad: fullResolutionQuad,
          detected: true,
          orientation: dimensions.width >= dimensions.height ? "landscape" : "portrait",
        };
      }
      return {
        quad: defaultDocumentQuad(image.naturalWidth, image.naturalHeight),
        detected: false,
        orientation: "unknown",
      };
    }
    const inverseScale = 1 / scale;
    const fullResolutionQuad = orderDocumentCorners(
      best.quad.map((point) => ({ x: point.x * inverseScale, y: point.y * inverseScale })),
    );
    return { quad: fullResolutionQuad, detected: true, orientation: best.orientation };
  } finally {
    kernel.delete();
    closedThreshold.delete();
    closedEdges.delete();
    thresholded.delete();
    edges.delete();
    blurred.delete();
    gray.delete();
    source.delete();
  }
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("L’image redressée ne peut pas être exportée."))),
      "image/jpeg",
      quality,
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("L’image redressée ne peut pas être lue."))
    );
    reader.onerror = () => reject(new Error("L’image redressée ne peut pas être lue."));
    reader.readAsDataURL(blob);
  });
}

function outputFileName(sourceName: string): string {
  const stem = sourceName.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-");
  return `scan-${stem || "document"}.jpg`;
}

export async function rectifyDocument(
  source: DocumentScannerSource,
  quad: DocumentQuad,
  correction: ScanCorrection,
): Promise<ScannedDocument> {
  if (!isValidDocumentQuad(quad, source.width, source.height)) {
    throw new Error("Les quatre coins doivent former une zone convexe suffisamment grande.");
  }
  const [cv, image] = await Promise.all([getOpenCv(), loadImage(source.dataUrl)]);
  const dimensions = computeWarpDimensions(quad);
  const sourceMat = cv.imread(image);
  const destinationMat = new cv.Mat();
  const sourcePoints = cv.matFromArray(
    4,
    1,
    cv.CV_32FC2,
    quad.flatMap((point) => [point.x, point.y]),
  );
  const destinationPoints = cv.matFromArray(
    4,
    1,
    cv.CV_32FC2,
    [
      0, 0,
      dimensions.width - 1, 0,
      dimensions.width - 1, dimensions.height - 1,
      0, dimensions.height - 1,
    ],
  );
  const transform = cv.getPerspectiveTransform(sourcePoints, destinationPoints);
  const canvas = document.createElement("canvas");
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  try {
    cv.warpPerspective(
      sourceMat,
      destinationMat,
      transform,
      new cv.Size(dimensions.width, dimensions.height),
      cv.INTER_LINEAR,
      cv.BORDER_REPLICATE,
    );
    cv.imshow(canvas, destinationMat);
  } finally {
    transform.delete();
    destinationPoints.delete();
    sourcePoints.delete();
    destinationMat.delete();
    sourceMat.delete();
  }

  let blob = await canvasToJpeg(canvas, 0.94);
  if (blob.size > MAX_OUTPUT_BYTES) blob = await canvasToJpeg(canvas, 0.86);
  if (blob.size > MAX_OUTPUT_BYTES) blob = await canvasToJpeg(canvas, 0.78);
  if (blob.size > MAX_OUTPUT_BYTES) {
    throw new Error("L’image redressée dépasse 7 Mo. Réduisez la définition de la photo puis réessayez.");
  }
  return {
    dataUrl: await blobToDataUrl(blob),
    width: dimensions.width,
    height: dimensions.height,
    quad,
    correction,
    fileName: outputFileName(source.file.name),
    mimeType: "image/jpeg",
    size: blob.size,
  };
}
