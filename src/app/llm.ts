import type { Config } from "@/app/config";
import type { ResumeData, Tailored } from "@/app/resume";
import type { Conversation, JsonSchema, Provider } from "@/providers";

export type { Tailored } from "@/app/resume";

/** One cover letter version, as plain text (the app escapes and typesets it). */
export interface CoverLetter {
  /** Recipient block, one line per entry, e.g. ["Hiring Team", "Aspire"]. */
  recipient: string[];
  greeting: string;
  paragraphs: string[];
  closing: string;
}

/** An independent check of how well a tailored resume matches the posting. */
export interface Review {
  requirements: {
    requirement: string;
    /**
     * covered: the tailored resume shows it.
     * missing: the original resume supports it, but the tailored one doesn't show it.
     * gap: the candidate's resume doesn't support it at all (a real gap, not fixable).
     */
    status: "covered" | "missing" | "gap";
    note: string;
  }[];
  /** Skill / technology terms from the posting that the original resume supports. */
  keywords: string[];
  /** Claims in the tailored resume that the original resume does not support. */
  unsupported_claims: string[];
  /** Items in the tailored skills list that are unrelated to the job. */
  irrelevant_skills: string[];
}

const str = (description?: string) => ({
  type: "string",
  ...(description ? { description } : {}),
});
const obj = (properties: Record<string, unknown>): JsonSchema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const RESUME_SCHEMA = obj({
  company: str("Hiring company, or empty string if not stated."),
  job_title: str("Job title, or empty string if not stated."),
  fit: { type: "string", enum: ["Yes", "Maybe", "No"] },
  reasoning: str("One or two sentences on how well the candidate fits."),
  headline: str("The one-line headline under the name, tailored to the role."),
  summary: str("The professional summary, tailored to the role. Plain text."),
  experience: {
    type: "array",
    description:
      "One entry per role in the original resume, in the same order.",
    items: obj({
      bullets: {
        type: "array",
        items: str(),
        description:
          "The bullets chosen from this role's pool for this job, tailored. Plain text.",
      },
    }),
  },
  technicalSkills: {
    type: "array",
    description:
      "Only the skills from the candidate's repository that matter for this job, grouped by category.",
    items: obj({ category: str(), items: { type: "array", items: str() } }),
  },
});

const COVER_LETTER_SCHEMA = obj({
  recipient: {
    type: "array",
    items: str(),
    description: 'Recipient lines, e.g. ["Hiring Team", "Aspire"].',
  },
  greeting: str('e.g. "Dear Aspire Hiring Team,"'),
  paragraphs: {
    type: "array",
    items: str(),
    description: "Body paragraphs, plain text.",
  },
  closing: str('e.g. "Sincerely,"'),
});

const REVIEW_SCHEMA = obj({
  requirements: {
    type: "array",
    items: obj({
      requirement: str(
        "One requirement or responsibility from the posting, in a few words.",
      ),
      status: { type: "string", enum: ["covered", "missing", "gap"] },
      note: str(
        "Where the tailored resume shows it, what to use from the original resume, or why it is a gap.",
      ),
    }),
  },
  keywords: {
    type: "array",
    items: str(),
    description:
      "Skill/technology terms from the posting (as the posting spells them) that the ORIGINAL resume supports.",
  },
  unsupported_claims: {
    type: "array",
    items: str(),
    description:
      "Claims in the TAILORED resume not supported by the original resume. Empty if none.",
  },
  irrelevant_skills: {
    type: "array",
    items: str(),
    description:
      "Items in the TAILORED skills list that are clearly unrelated to this job's stack or work. Empty if none.",
  },
});

const WRITER_SYSTEM = `You are an expert technical resume and cover letter writer. You tailor a candidate's application to one specific job, so a recruiter for that job sees the strongest truthful match at a glance. You never invent experience, skills, employers, dates, degrees or metrics.`;

const RESUME_RULES = `Tailor this resume to the job. The resume data is the candidate's full repository: every role lists ALL the projects and work done there, and the skills list holds EVERY technology the candidate has worked with. That is far more than fits on one page, so you select from it. You return only the parts that change: the headline, the summary, the bullets of every role, and the skills. Names, contact details, employers, titles, dates and education are kept from the original automatically.

Tailor actively:
- Rewrite the headline under the name to match the target role and its core stack.
- Rewrite the summary (2-3 sentences, about 40-60 words) around what this job needs, using only facts from the resume.
- Rewrite each bullet you keep so it leads with what this job cares about: the job-relevant technology, responsibility or outcome first, in the job's own terminology where it truthfully applies. Do not copy bullets verbatim unless one is already ideal for this job.
- Every requirement in the posting that the candidate's experience supports must be visible in the resume.
- Return "experience" with exactly one entry per role, in the original order. From each role's pool, pick the projects and work that best match this job (for example, for a Flutter job pick the Flutter work, for a Laravel job the PHP/Laravel work), order them by relevance, and leave out the rest. Keep at least one bullet per role; give the most relevant roles the most space.
- Skills: list ONLY the skills this job asks for or that directly support its stack (for example, a Flutter job gets Flutter, not React Native; a Django job gets Python and Django, not Laravel). Leave out technologies unrelated to this job even though the candidate knows them. Regroup them under clear categories, job's stack first. You may rename categories, but every skill item must come from the original skills list.

Stay truthful:
- Every claim must be supported by the original resume. Keep existing numbers exactly as they are.
- Write plain text: no LaTeX, no markdown.`;

const COVER_LETTER_RULES = `Now write the cover letter for this job, based on the final tailored resume.

- 250-350 words in 3-4 paragraphs. Plain text: no markdown, no LaTeX, no placeholders like [Company].
- No dates at all: no calendar dates, months or years (not "Aug 2025", not "since 2024"). Describe experience by what was done, not when.
- Be specific to this company and role: refer to what the posting says the team builds and needs.
- Connect 2-3 concrete achievements from the resume to the job's main requirements. Keep numbers exactly as in the resume.
- Never invent experience, skills or facts about the company that the posting doesn't state. If the posting asks for more experience than the resume shows, don't claim it; emphasize depth and relevance instead.
- Avoid stock phrases such as "I am writing to express my interest" or "I believe I would be a great fit".
- Do not include the candidate's name, a signature, the date or contact details; they are added automatically.`;

const REVIEWER_SYSTEM = `You are a strict technical recruiter checking whether a tailored resume matches a job posting, and whether it stays faithful to the candidate's original resume. Judge only from the documents given.`;

const list = (rules: string[]) =>
  rules.length ? `\n\nAlso:\n${rules.map((r) => `- ${r}`).join("\n")}` : "";

/**
 * The writing conversation: the resume and its fix-up turns, then the cover
 * letter and its fix-ups, all on one thread so the letter builds on the resume.
 */
export class TailorSession {
  private readonly chat: Conversation;
  private readonly cfg: Config;
  private readonly context: string;
  private started = false;

  constructor(
    provider: Provider,
    cfg: Config,
    job: string,
    resume: ResumeData,
  ) {
    this.chat = provider.conversation(WRITER_SYSTEM);
    this.cfg = cfg;
    this.context = `<job_description>\n${job.trim()}\n</job_description>

<original_resume format="json">\n${JSON.stringify(resume, null, 2)}\n</original_resume>`;
  }

  /** Asks for a (new) resume version. Pass feedback to report a problem with the previous one. */
  async resume(feedback?: string): Promise<Tailored> {
    const rules = [
      ...(this.cfg.onePage ? ["The result must fit on ONE page."] : []),
      ...this.cfg.instructions,
    ];
    const input =
      this.started && feedback
        ? feedback
        : `${this.context}\n\n${RESUME_RULES}${list(rules)}`;
    this.started = true;
    return this.chat.ask<Tailored>(input, "tailored_resume", RESUME_SCHEMA);
  }

  /** Asks for a (new) cover letter. Pass feedback to report a problem with the previous one. */
  async coverLetter(feedback?: string): Promise<CoverLetter> {
    const input =
      feedback ??
      `${COVER_LETTER_RULES}${list(this.cfg.coverLetterInstructions)}`;
    return this.chat.ask<CoverLetter>(
      input,
      "cover_letter",
      COVER_LETTER_SCHEMA,
    );
  }
}

/** Reviews a tailored resume in a fresh conversation, so the writer doesn't grade its own work. */
export async function reviewResume(
  provider: Provider,
  job: string,
  original: ResumeData,
  tailored: ResumeData,
): Promise<Review> {
  const input = `<job_description>\n${job.trim()}\n</job_description>

<original_resume format="json">\n${JSON.stringify(original, null, 2)}\n</original_resume>

<tailored_resume format="json">\n${JSON.stringify(tailored, null, 2)}\n</tailored_resume>

Check the tailored resume against the job description:
1. List the posting's main requirements and responsibilities (skills, technologies, kinds of work; skip boilerplate such as benefits). For each, mark "covered" if the tailored resume shows it (even partly, e.g. AWS shown for "Azure or AWS"), "missing" only if the original resume clearly supports it and the tailored resume doesn't show it at all, or "gap" if the candidate's experience doesn't support it. A one-page resume can't show everything: don't mark something "missing" for a minor detail, or for a part of a requirement the candidate lacks anyway.
2. List the posting's specific skill and technology terms (named languages, frameworks, tools, platforms, methodologies; not generic words such as "code", "software" or "development") that the original resume supports, spelled as in the posting.
3. List any claim in the tailored resume that the original resume does not support (invented skills, tools, metrics, scope or seniority).
4. The original resume is the candidate's full repository of skills and projects, and the tailored one should show only what fits this job. List the items in the tailored skills list that are clearly unrelated to this job (for example, a second mobile framework the posting doesn't mention). Don't list foundations the job's stack relies on, such as the language a required framework is written in, Git or SQL.`;
  return provider
    .conversation(REVIEWER_SYSTEM)
    .ask<Review>(input, "resume_review", REVIEW_SCHEMA);
}
