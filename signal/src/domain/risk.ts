// Risk scoring on a 5×5 matrix. Score = probability × impact (1–25).
// Bands: 1–4 Low, 5–9 Medium, 10–14 High, 15–25 Critical.

export type RiskBand = "Low" | "Medium" | "High" | "Critical";

export function validScore(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 5;
}

export function riskScore(probability: number, impact: number): number {
  if (!validScore(probability) || !validScore(impact)) {
    throw new RangeError("Probability and impact must be whole numbers from 1 to 5");
  }
  return probability * impact;
}

export function riskBand(score: number): RiskBand {
  if (score >= 15) return "Critical";
  if (score >= 10) return "High";
  if (score >= 5) return "Medium";
  return "Low";
}
