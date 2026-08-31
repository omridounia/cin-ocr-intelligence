import { describe, expect, it } from "vitest";
import { assessCaptureQuality } from "./imageQuality";

describe("assessCaptureQuality", () => {
  it("signale une capture horizontale, définie et correctement cadrée", () => {
    const assessment = assessCaptureQuality(1600, 1000, {
      x: 140,
      y: 110,
      width: 1320,
      height: 780,
    });

    expect(assessment.hasAttention).toBe(false);
    expect(assessment.checks.map((check) => check.state)).toEqual([
      "ready",
      "ready",
      "ready",
    ]);
  });

  it("conseille une nouvelle capture quand le document est trop loin ou peu défini", () => {
    const assessment = assessCaptureQuality(640, 480, {
      x: 250,
      y: 170,
      width: 120,
      height: 80,
    });

    expect(assessment.hasAttention).toBe(true);
    expect(assessment.checks.find((check) => check.id === "cadrage")?.state).toBe("attention");
    expect(assessment.checks.find((check) => check.id === "définition")?.state).toBe("attention");
  });

  it("signale une orientation verticale comme une aide à la capture", () => {
    const assessment = assessCaptureQuality(800, 1200, {
      x: 80,
      y: 160,
      width: 620,
      height: 780,
    });

    expect(assessment.checks.find((check) => check.id === "orientation")?.state).toBe("attention");
  });
});
