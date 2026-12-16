import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Effort, ProviderName } from "@/providers/types";

// Project root: the folder holding package.json and .env (two levels above src/app/)
export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

// Optional settings file; every key has a default. Paths inside it are relative to the project root
export const CONFIG_PATH = path.join(ROOT, "input/config.json");

export interface Config {
  name: string;
  provider: "auto" | ProviderName;
  models: Record<ProviderName, string>;
  effort: Effort;
  templateFolder: string;
  resumeData: string;
  resumeTemplate: string;
  jobDescriptionFile: string;
  outputFolder: string;
  onePage: boolean;
  maxAttempts: number;
  instructions: string[];
  maxVerbatimShare: number;
  coverLetter: boolean;
  coverLetterTemplate: string;
  coverLetterInstructions: string[];
}

const DEFAULTS: Config = {
  name: "",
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
  const user = fs.existsSync(CONFIG_PATH)
    ? (JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as Partial<Config>)
    : {};
  return {
    ...DEFAULTS,
    ...user,
    models: { ...DEFAULTS.models, ...user.models },
  };
}

// Loads .env into process.env (existing variables win)
export function loadEnv(): void {
  const file = path.join(ROOT, ".env");
  if (fs.existsSync(file)) process.loadEnvFile(file);
}
