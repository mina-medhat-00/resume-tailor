import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "@/types/types";

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const DEFAULTS: Config = {
  provider: "auto",
  models: {
    anthropic: "claude-opus-5-5",
    openai: "gpt-5.5",
    gemini: "gemini-pro-latest",
  },
  effort: "medium",
  templateFolder: "input",
  resumeData: "resume.json",
  resumeTemplate: "resume.tex",
  jobDescriptionFile: "input/job_description.md",
  outputFolder: "output",
  onePage: true,
  maxAttempts: 3,
  instructions: [],
  maxVerbatimShare: 0.5,
  coverLetter: true,
  coverLetterTemplate: "cover-letter.tex",
  coverLetterInstructions: [],
};

// Resolves a path relative to the project root
export function fromRoot(p: string): string {
  return path.isAbsolute(p) ? p : path.join(ROOT, p);
}

export function loadConfig(): Config {
  return { ...DEFAULTS, models: { ...DEFAULTS.models } };
}

// Loads .env into process.env (existing variables win)
export function loadEnv(): void {
  const file = path.join(ROOT, ".env");
  if (fs.existsSync(file)) process.loadEnvFile(file);
}
