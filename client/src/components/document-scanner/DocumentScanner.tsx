import { Check, LoaderCircle, RefreshCw, ScanLine, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import DocumentCropper from "./DocumentCropper";
import {
  defaultDocumentQuad,
  detectDocumentQuad,
  hasPlausibleCinAspectRatio,
  isValidDocumentQuad,
  rectifyDocument,
  type DocumentQuad,
  type DocumentScannerSource,
  type ScannedDocument,
} from "./documentScanner.utils";
import "./document-scanner.css";

type ScannerPhase = "detecting" | "editing" | "warping";

type DocumentScannerProps = {
  source: DocumentScannerSource;
  initialQuad?: DocumentQuad | undefined;
  onCancel: () => void;
  onComplete: (document: ScannedDocument) => void;
};

export default function DocumentScanner({
  source,
  initialQuad,
  onCancel,
  onComplete,
}: DocumentScannerProps): JSX.Element {
  const [phase, setPhase] = useState<ScannerPhase>(initialQuad ? "editing" : "detecting");
  const [quad, setQuad] = useState<DocumentQuad>(
    initialQuad ?? defaultDocumentQuad(source.width, source.height),
  );
  const [automaticallyDetected, setAutomaticallyDetected] = useState(Boolean(initialQuad));
  const [manuallyAdjusted, setManuallyAdjusted] = useState(Boolean(initialQuad));
  const [notice, setNotice] = useState<string | null>(null);
  const detectionRequest = useRef(0);

  async function runDetection(): Promise<void> {
    const request = detectionRequest.current + 1;
    detectionRequest.current = request;
    setPhase("detecting");
    setNotice(null);
    setManuallyAdjusted(false);
    try {
      const result = await detectDocumentQuad(source.dataUrl);
      if (detectionRequest.current !== request) return;
      setQuad(result.quad);
      setAutomaticallyDetected(result.detected);
      setNotice(
        result.detected
          ? null
          : "Aucun contour assez net n’a été isolé. Vérifiez et ajustez manuellement les quatre coins proposés.",
      );
    } catch (error) {
      if (detectionRequest.current !== request) return;
      setQuad(defaultDocumentQuad(source.width, source.height));
      setAutomaticallyDetected(false);
      setNotice(
        error instanceof Error
          ? `${error.message} Ajustez les quatre coins manuellement.`
          : "La détection automatique est indisponible. Ajustez les quatre coins manuellement.",
      );
    } finally {
      if (detectionRequest.current === request) setPhase("editing");
    }
  }

  useEffect(() => {
    if (!initialQuad) void runDetection();
    return () => {
      detectionRequest.current += 1;
    };
  }, [source.dataUrl]);

  function updateQuad(nextQuad: DocumentQuad): void {
    setQuad(nextQuad);
    setManuallyAdjusted(true);
    setNotice(null);
  }

  async function applyPerspective(): Promise<void> {
    if (!isValidDocumentQuad(quad, source.width, source.height)) {
      setNotice("Les poignées doivent former un quadrilatère convexe sans croisement.");
      return;
    }
    if (!hasPlausibleCinAspectRatio(quad)) {
      setNotice("CIN incomplète : le cadrage doit conserver son format horizontal. Replacez les quatre coins autour de la carte entière.");
      return;
    }
    setPhase("warping");
    setNotice(null);
    try {
      const document = await rectifyDocument(
        source,
        quad,
        manuallyAdjusted || !automaticallyDetected
          ? "manual-perspective"
          : "automatic-perspective",
      );
      onComplete(document);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "La correction de perspective n’a pas pu être appliquée.",
      );
      setPhase("editing");
    }
  }

  const validQuad = isValidDocumentQuad(quad, source.width, source.height);
  const plausibleCinFormat = validQuad && hasPlausibleCinAspectRatio(quad);
  const canApplyPerspective = validQuad && plausibleCinFormat;
  const isBusy = phase !== "editing";

  return (
    <section className="document-scanner" aria-labelledby="document-scanner-title">
      <header className="document-scanner__header">
        <div>
          <span>Scanner de document</span>
          <h2 id="document-scanner-title">
            {phase === "detecting"
              ? "Détection des quatre coins"
              : phase === "warping"
                ? "Redressement du document"
                : "Vérifiez les contours détectés"}
          </h2>
          <p>
            {phase === "detecting"
              ? "L’image reste dans votre navigateur pendant la recherche du document."
              : phase === "warping"
                ? "La transformation de perspective est calculée localement."
                : "Faites glisser les poignées numérotées pour corriger chaque coin."}
          </p>
        </div>
        <button
          className="document-scanner__close"
          type="button"
          onClick={onCancel}
          disabled={phase === "warping"}
          aria-label="Fermer le scanner"
        >
          <X size={16} />
        </button>
      </header>

      <div className={`document-scanner__viewport is-${phase}`}>
        <DocumentCropper
          source={source}
          quad={quad}
          disabled={isBusy}
          onChange={updateQuad}
        />
        {phase !== "editing" ? (
          <div className="document-scanner__processing" aria-live="polite">
            <span><LoaderCircle className="spin" size={24} /></span>
            <strong>{phase === "detecting" ? "Analyse des contours…" : "Correction de perspective…"}</strong>
          </div>
        ) : null}
      </div>

      <div className="document-scanner__status" aria-live="polite">
        {notice ? (
          <span className="is-warning"><TriangleAlert size={14} /> {notice}</span>
        ) : canApplyPerspective ? (
          <span className="is-ready"><Check size={14} /> Quatre coins valides — la complétude de la CIN sera contrôlée avant publication.</span>
        ) : !validQuad ? (
          <span className="is-warning"><TriangleAlert size={14} /> Le contour se croise ou reste trop petit.</span>
        ) : !plausibleCinFormat ? (
          <span className="is-warning"><TriangleAlert size={14} /> CIN incomplète : entourez la carte entière et conservez son format horizontal.</span>
        ) : (
          <span className="is-warning"><TriangleAlert size={14} /> Replacez les poignées sur les quatre coins extérieurs.</span>
        )}
      </div>

      <footer className="document-scanner__actions">
        <button
          className="document-scanner__secondary"
          type="button"
          onClick={() => void runDetection()}
          disabled={isBusy}
        >
          <RefreshCw size={15} /> Redétecter
        </button>
        <button
          className="primary-button document-scanner__apply"
          type="button"
          onClick={() => void applyPerspective()}
          disabled={isBusy || !canApplyPerspective}
        >
          {phase === "warping" ? <LoaderCircle className="spin" size={17} /> : <ScanLine size={17} />}
          {phase === "warping" ? "Redressement…" : "Redresser le document"}
        </button>
      </footer>
    </section>
  );
}

export type { DocumentQuad, DocumentScannerSource, ScannedDocument } from "./documentScanner.utils";
