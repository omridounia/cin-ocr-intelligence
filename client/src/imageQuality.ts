export type DocumentCropRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CaptureCheckState = "ready" | "attention" | "pending";

export type CaptureCheck = {
  id: "cadrage" | "définition" | "orientation";
  label: string;
  state: CaptureCheckState;
  detail: string;
};

export type CaptureQualityAssessment = {
  checks: readonly CaptureCheck[];
  hasAttention: boolean;
};

/**
 * Produit des aides à la capture déterministes. Elles ne prétendent pas
 * certifier une identité ni attribuer un pourcentage de confiance au modèle.
 */
export function assessCaptureQuality(
  width: number,
  height: number,
  crop: DocumentCropRect | null,
): CaptureQualityAssessment {
  const hasValidDimensions = width > 0 && height > 0;
  const smallestSide = Math.min(width, height);
  const framingCoverage = crop && hasValidDimensions
    ? (crop.width * crop.height) / (width * height)
    : null;

  const checks: readonly CaptureCheck[] = [
    {
      id: "cadrage",
      label: "Cadrage du support",
      state: framingCoverage === null
        ? "pending"
        : framingCoverage >= 0.3 ? "ready" : "attention",
      detail: framingCoverage === null
        ? "Le cadrage automatique est en préparation."
        : framingCoverage >= 0.3
          ? "Le support occupe une zone exploitable après recadrage."
          : "Le support semble photographié de loin ; rapprochez-vous si la lecture reste incertaine.",
    },
    {
      id: "définition",
      label: "Définition de l’image",
      state: !hasValidDimensions || smallestSide < 720 ? "attention" : "ready",
      detail: !hasValidDimensions || smallestSide < 720
        ? "La définition est limitée ; privilégiez une image plus nette et plus proche."
        : "La définition est adaptée à une lecture locale de démonstration.",
    },
    {
      id: "orientation",
      label: "Orientation du document",
      state: !hasValidDimensions || width < height ? "attention" : "ready",
      detail: !hasValidDimensions || width < height
        ? "Le support doit être présenté horizontalement, sans rotation."
        : "L’orientation horizontale est cohérente avec le format du support.",
    },
  ];

  return {
    checks,
    hasAttention: checks.some((check) => check.state === "attention"),
  };
}
