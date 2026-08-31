import sharp from "sharp";
import type { CinFieldName } from "../shared/cin.contract";

type NormalizedRegion = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type PixelIntegrityAudit = Record<CinFieldName, boolean>;

const MAX_ANALYSIS_WIDTH = 900;

/**
 * Zones volontairement un peu plus larges que les valeurs d'une CIN recto.
 * Le scanner normalise la carte au format horizontal avant l'envoi. La marge
 * tolère aussi les légers décalages des spécimens et des prises de vue.
 */
const FIELD_REGIONS: Record<CinFieldName, NormalizedRegion> = {
  nom: { left: 0.37, top: 0.22, right: 0.55, bottom: 0.31 },
  prénom: { left: 0.37, top: 0.28, right: 0.58, bottom: 0.37 },
  dateNaissance: { left: 0.57, top: 0.35, right: 0.75, bottom: 0.44 },
  numeroCIN: { left: 0.12, top: 0.80, right: 0.30, bottom: 0.95 },
  dateFinValidite: { left: 0.63, top: 0.79, right: 0.85, bottom: 0.94 },
};

const GLARE_SENSITIVE_FIELDS = new Set<CinFieldName>([
  "dateNaissance",
  "numeroCIN",
  "dateFinValidite",
]);

type BoundarySide = "left" | "right" | "top" | "bottom";

/**
 * Détecte des caractères sombres interrompus par le bord de l'image. Une
 * bordure continue de carte n'est pas assimilée à du texte coupé : plusieurs
 * groupes alternant pixels très clairs et très sombres doivent toucher le
 * même bord.
 */
export function hasClippedBoundaryContent(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: number,
): boolean {
  if (width < 40 || height < 40 || channels < 3) return true;

  const thickness = Math.max(3, Math.floor(Math.min(width, height) * 0.012));
  const sides: BoundarySide[] = ["left", "right", "top", "bottom"];

  return sides.some((side) => {
    const length = side === "left" || side === "right" ? height : width;
    let mixedPositions = 0;
    let mixedSegments = 0;
    let insideSegment = false;

    for (let position = 0; position < length; position += 1) {
      let darkPixels = 0;
      let brightPixels = 0;

      for (let offset = 0; offset < thickness; offset += 1) {
        const x = side === "left"
          ? offset
          : side === "right"
            ? width - 1 - offset
            : position;
        const y = side === "top"
          ? offset
          : side === "bottom"
            ? height - 1 - offset
            : position;
        const pixelOffset = (y * width + x) * channels;
        const red = pixels[pixelOffset] ?? 0;
        const green = pixels[pixelOffset + 1] ?? 0;
        const blue = pixels[pixelOffset + 2] ?? 0;
        const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        if (luminance < 90) darkPixels += 1;
        if (luminance > 190) brightPixels += 1;
      }

      const isMixed = (
        darkPixels / thickness > 0.15 &&
        brightPixels / thickness > 0.15
      );
      if (isMixed) {
        mixedPositions += 1;
        if (!insideSegment) mixedSegments += 1;
      }
      insideSegment = isMixed;
    }

    const minimumMixedPositions = Math.max(6, Math.ceil(length * 0.012));
    return mixedSegments >= 4 && mixedPositions >= minimumMixedPositions;
  });
}

function percentile(sorted: readonly number[], ratio: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * ratio)));
  return sorted[index] ?? 0;
}

type Component = {
  area: number;
  minimumX: number;
  maximumX: number;
  minimumY: number;
  maximumY: number;
};

function connectedComponents(mask: Uint8Array, width: number, height: number): Component[] {
  const visited = new Uint8Array(mask.length);
  const components: Component[] = [];
  const queue = new Int32Array(mask.length);

  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] === 0 || visited[start] === 1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    let area = 0;
    let minimumX = width;
    let maximumX = 0;
    let minimumY = height;
    let maximumY = 0;

    while (head < tail) {
      const index = queue[head++];
      if (index === undefined) break;
      const x = index % width;
      const y = Math.floor(index / width);
      area += 1;
      minimumX = Math.min(minimumX, x);
      maximumX = Math.max(maximumX, x);
      minimumY = Math.min(minimumY, y);
      maximumY = Math.max(maximumY, y);

      const neighbours = [index - 1, index + 1, index - width, index + width];
      for (const neighbour of neighbours) {
        if (
          neighbour < 0 ||
          neighbour >= mask.length ||
          visited[neighbour] === 1 ||
          mask[neighbour] === 0
        ) continue;
        const neighbourX = neighbour % width;
        if (Math.abs(neighbourX - x) > 1) continue;
        visited[neighbour] = 1;
        queue[tail++] = neighbour;
      }
    }

    components.push({ area, minimumX, maximumX, minimumY, maximumY });
  }

  return components;
}

/**
 * Repère un éclat localisé, clair et peu coloré. Une surexposition uniforme
 * n'est pas confondue avec un reflet ponctuel : le composant doit rester local
 * tout en traversant une partie significative de la hauteur de la valeur.
 */
export function hasLocalizedGlare(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: number,
): boolean {
  if (width < 8 || height < 8 || channels < 3) return true;

  const luminances: number[] = [];
  const chromas = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * channels;
    const red = pixels[offset] ?? 0;
    const green = pixels[offset + 1] ?? 0;
    const blue = pixels[offset + 2] ?? 0;
    luminances.push(0.2126 * red + 0.7152 * green + 0.0722 * blue);
    chromas[index] = Math.max(red, green, blue) - Math.min(red, green, blue);
  }

  const sorted = [...luminances].sort((first, second) => first - second);
  const median = percentile(sorted, 0.5);
  const high = percentile(sorted, 0.95);
  const spread = high - median;
  if (spread < 7) return false;

  const threshold = Math.min(250, median + Math.max(7, spread * 0.55));
  const mask = new Uint8Array(width * height);
  for (let index = 0; index < mask.length; index += 1) {
    if ((luminances[index] ?? 0) >= threshold && (chromas[index] ?? 255) <= 24) {
      mask[index] = 1;
    }
  }

  const regionArea = width * height;
  return connectedComponents(mask, width, height).some((component) => {
    const areaRatio = component.area / regionArea;
    const componentWidth = component.maximumX - component.minimumX + 1;
    const componentHeight = component.maximumY - component.minimumY + 1;
    const widthRatio = componentWidth / width;
    const heightRatio = componentHeight / height;
    return (
      areaRatio >= 0.008 &&
      areaRatio <= 0.28 &&
      widthRatio >= 0.06 &&
      widthRatio <= 0.7 &&
      heightRatio >= 0.18
    );
  });
}

function extractRegion(
  source: Uint8Array,
  width: number,
  height: number,
  channels: number,
  region: NormalizedRegion,
): { data: Uint8Array; width: number; height: number; channels: number } {
  const left = Math.max(0, Math.floor(width * region.left));
  const top = Math.max(0, Math.floor(height * region.top));
  const right = Math.min(width, Math.ceil(width * region.right));
  const bottom = Math.min(height, Math.ceil(height * region.bottom));
  const regionWidth = right - left;
  const regionHeight = bottom - top;
  const data = new Uint8Array(regionWidth * regionHeight * channels);
  let targetOffset = 0;
  for (let y = top; y < bottom; y += 1) {
    const sourceOffset = (y * width + left) * channels;
    const rowLength = regionWidth * channels;
    data.set(source.subarray(sourceOffset, sourceOffset + rowLength), targetOffset);
    targetOffset += rowLength;
  }
  return {
    data,
    width: regionWidth,
    height: regionHeight,
    channels,
  };
}

/** Analyse locale des pixels, sans modèle génératif et sans persistance. */
export async function auditFieldPixels(imageBuffer: Buffer): Promise<PixelIntegrityAudit> {
  const decoded = await sharp(imageBuffer, { failOn: "error" })
    .rotate()
    .resize({ width: MAX_ANALYSIS_WIDTH, withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = decoded.info;

  const entries = await Promise.all(
    Object.entries(FIELD_REGIONS).map(async ([fieldName, region]) => {
      const extracted = extractRegion(decoded.data, width, height, channels, region);
      return [
        fieldName as CinFieldName,
        !GLARE_SENSITIVE_FIELDS.has(fieldName as CinFieldName) ||
          !hasLocalizedGlare(
            extracted.data,
            extracted.width,
            extracted.height,
            extracted.channels,
          ),
      ] as const;
    }),
  );

  return Object.fromEntries(entries) as PixelIntegrityAudit;
}

/** Confirme qu'aucun contenu imprimé ne paraît coupé par un bord de l'image. */
export async function auditDocumentCompletenessPixels(imageBuffer: Buffer): Promise<boolean> {
  const decoded = await sharp(imageBuffer, { failOn: "error" })
    .rotate()
    .resize({ width: MAX_ANALYSIS_WIDTH, withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return !hasClippedBoundaryContent(
    decoded.data,
    decoded.info.width,
    decoded.info.height,
    decoded.info.channels,
  );
}
