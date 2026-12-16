export type ProviderName = "anthropic" | "openai" | "gemini";

export type Effort = "low" | "medium" | "high";

export type JsonSchema = Record<string, unknown>;

export interface Conversation {
  ask<T>(input: string, name: string, schema: JsonSchema): Promise<T>;
}

export interface Provider {
  name: ProviderName;
  model: string;
  conversation(system: string): Conversation;
  isUnavailable(error: unknown): boolean;
}

// Settings

export interface Config {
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

// Resume data (input/resume.json)

export interface Link {
  label: string;
  url: string;
}

export interface Experience {
  title: string;
  company: string;
  workMode: string;
  location: string;
  startDate: string;
  endDate: string;
  bullets: string[];
}

export interface SkillGroup {
  category: string;
  items: string[];
}

export interface Education {
  institution: string;
  faculty: string;
  degree: string;
  startDate: string;
  endDate: string;
  details: string[];
}

export interface ResumeData {
  name: string;
  headline: string;
  contact: { phone: string; email: string; links: Link[] };
  address: string;
  summary: string;
  experience: Experience[];
  technicalSkills: SkillGroup[];
  education: Education[];
}

// Model replies

export interface Tailored {
  company: string;
  job_title: string;
  fit: "Yes" | "Maybe" | "No";
  reasoning: string;
  headline: string;
  summary: string;
  experience: { bullets: string[] }[];
  technicalSkills: SkillGroup[];
}

export interface CoverLetter {
  recipient: string[];
  greeting: string;
  paragraphs: string[];
  closing: string;
}

export interface Review {
  requirements: {
    requirement: string;
    status: "covered" | "missing" | "gap";
    note: string;
  }[];
  keywords: string[];
  unsupported_claims: string[];
  irrelevant_skills: string[];
}

// Pipeline

export type Log = (msg: string) => void;

export interface Session {
  resume(feedback?: string): Promise<Tailored>;
  coverLetter(feedback?: string): Promise<CoverLetter>;
  review(tailored: ResumeData): Promise<Review>;
}

export type SessionFactory = (
  cfg: Config,
  job: string,
  resume: ResumeData,
) => Session;

export interface TailorResult {
  folder: string;
  resume: string;
  coverLetter?: string;
  sources: { resume: string; data: string; coverLetter?: string };
  review?: Review;
}
