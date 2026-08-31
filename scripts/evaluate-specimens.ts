import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import sharp from "sharp";

type ManifestScenario = {
  file: string;
  expected_status: string;
  preparation?: {
    extract?: { left: number; top: number; width: number; height: number };
    rotateDegrees?: number;
  };
};

type Manifest = {
  dataset: string;
  fictional: boolean;
  images: ManifestScenario[];
};

type JsonObject = Record<string, unknown>;

const projectRoot = process.cwd();
const testDataDirectory = path.join(projectRoot, "test-data");
const outputDirectory = path.join(projectRoot, "test-results");
const manifestPath = path.join(testDataDirectory, "manifest.json");
const apiBaseUrl = process.env["CIN_API_BASE_URL"]?.trim()
  || "http://127.0.0.1:3001";

const mimeTypes: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

async function fetchJson(
  url: string,
  options?: RequestInit,
): Promise<{ httpStatus: number; body: JsonObject }> {
  const response = await fetch(url, options);
  const body = await response.json() as JsonObject;
  return { httpStatus: response.status, body };
}

async function assertServicesReady(): Promise<string> {
  const health = await fetchJson(`${apiBaseUrl}/api/health`);
  if (health.httpStatus !== 200 || health.body["status"] !== "ok") {
    throw new Error(`L'API n'est pas prête sur ${apiBaseUrl}.`);
  }

  const engine = await fetchJson(`${apiBaseUrl}/api/engine-status`);
  if (engine.httpStatus !== 200 || engine.body["status"] !== "ready") {
    throw new Error(
      `Le moteur local n'est pas prêt (${String(engine.body["status"] ?? "état inconnu")}, modèle ${String(engine.body["model"] ?? "inconnu")}).`,
    );
  }

  return String(engine.body["model"]);
}

async function analyzeSpecimen(
  scenario: ManifestScenario,
): Promise<{ httpStatus: number; body: JsonObject }> {
  const { file: fileName, preparation } = scenario;
  const extension = path.extname(fileName).toLowerCase();
  const mimeType = mimeTypes[extension];
  if (!mimeType) throw new Error(`Extension non gérée pour ${fileName}.`);

  const sourceBuffer = await readFile(path.join(testDataDirectory, fileName));
  let imageBuffer = sourceBuffer;
  if (preparation) {
    let pipeline = sharp(sourceBuffer, { failOn: "error" });
    if (preparation.extract) pipeline = pipeline.extract(preparation.extract);
    if (preparation.rotateDegrees) pipeline = pipeline.rotate(preparation.rotateDegrees);
    imageBuffer = await pipeline.toBuffer();
  }
  const requestBody = {
    fileName,
    mimeType,
    size: imageBuffer.length,
    dataUrl: `data:${mimeType};base64,${imageBuffer.toString("base64")}`,
  };

  return fetchJson(`${apiBaseUrl}/api/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requestBody),
  });
}

async function main(): Promise<void> {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const model = await assertServicesReady();
  await mkdir(outputDirectory, { recursive: true });

  const summary = {
    dataset: manifest.dataset,
    fictional: manifest.fictional,
    execution: {
      endpoint: "/api/analyze",
      model,
      note: "Analyse backend des images sources. Les contrôles de cadrage du navigateur sont documentés séparément.",
    },
    results: [] as JsonObject[],
  };

  for (const scenario of manifest.images) {
    process.stdout.write(`Analyse de ${scenario.file}... `);
    const result = await analyzeSpecimen(scenario);
    const record = {
      file: scenario.file,
      expectedStatus: scenario.expected_status,
      ...(scenario.preparation ? { preparation: scenario.preparation } : {}),
      httpStatus: result.httpStatus,
      analysis: result.body,
    };

    summary.results.push(record);
    const resultName = `${path.parse(scenario.file).name}.json`;
    await writeFile(
      path.join(outputDirectory, resultName),
      `${JSON.stringify(record, null, 2)}\n`,
      "utf8",
    );
    process.stdout.write(`${String(result.body["status"] ?? "réponse inconnue")}\n`);
  }

  await writeFile(
    path.join(outputDirectory, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );
  console.log(`Résultats écrits dans ${outputDirectory}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
