/**
 * Tailors the resume in input/resume.json to a job description, renders it with
 * the input/resume.tex template, and writes a matching cover letter.
 *
 *   npm run tailor                     # reads input/job_description.md
 *   npm run tailor -- path/to/job.txt  # or any file
 *   cat job.txt | npm run tailor -- -  # or stdin
 *
 * Order:
 *   1. Pick the model: whichever of ANTHROPIC_API_KEY, OPENAI_API_KEY,
 *      GEMINI_API_KEY is set (tried in that order; a rejected or out-of-credit
 *      key falls through to the next one).
 *   2. Tailor the resume, then check it fits the posting: a separate reviewer
 *      conversation lists the posting's requirements and flags any the
 *      candidate has but the resume doesn't show, plus any unsupported claims.
 *      Problems go back to the writer; so do overflow past one page, bullets
 *      copied unchanged, skills not in the original list, and a wrong number
 *      of roles.
 *   3. Write the cover letter (no dates), in the same writing conversation.
 *   4. Save output/<company>/resume.pdf and cover-letter.pdf.
 */

import fs from "node:fs";
import path from "node:path";
import { type Config, ROOT, fromRoot, loadConfig, loadEnv } from "@/app/config";
import { LatexError, compilePdf } from "@/app/latex";
import {
  type CoverLetter,
  type Review,
  TailorSession,
  type Tailored,
  reviewResume,
} from "@/app/llm";
import { renderCoverLetter, renderResume } from "@/app/render";
import {
  type ResumeData,
  loadResumeData,
  mergeTailored,
  resumeText,
  squash,
  structureProblems,
  verbatimShare,
} from "@/app/resume";
import { type Provider, availableProviders } from "@/providers";

type Log = (msg: string) => void;

/** Everything the pipeline asks a model for. Built from a Provider; tests pass a stand-in. */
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

function providerSession(provider: Provider): SessionFactory {
  return (cfg, job, resume) => {
    const writer = new TailorSession(provider, cfg, job, resume);
    return {
      resume: (fb) => writer.resume(fb),
      coverLetter: (fb) => writer.coverLetter(fb),
      review: (tailored) => reviewResume(provider, job, resume, tailored),
    };
  };
}

/** Reads a file from the input folder, with a clear error if it's missing. */
function readInput(cfg: Config, file: string, what: string): string {
  const full = path.join(fromRoot(cfg.templateFolder), file);
  if (!fs.existsSync(full))
    throw new Error(`${what} not found: ${path.relative(ROOT, full)}`);
  return fs.readFileSync(full, "utf8");
}

/** Output folder name for a company: lowercase letters and digits only ("Aspire Inc." -> "aspireinc"). */
export function companyFolder(
  company: string | undefined,
  jobTitle?: string,
): string {
  const squash = (s: string | undefined) =>
    (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return squash(company) || squash(jobTitle) || "untitled";
}

/**
 * Keywords from the posting that the original resume contains but the tailored
 * one dropped. Anchored to the original text, so a reviewer listing a skill the
 * candidate doesn't have (e.g. Ruby) can never push it into the resume.
 */
export function missingKeywords(
  keywords: string[],
  originalText: string,
  tailoredText: string,
): string[] {
  const original = squash(originalText);
  const tailored = squash(tailoredText);
  return [...new Set(keywords)].filter((k) => {
    const key = squash(k);
    return key.length > 0 && original.includes(key) && !tailored.includes(key);
  });
}

/** Dates in text: years (1990-2099) and month names followed by a number. */
export function findDates(text: string): string[] {
  const years = text.match(/\b(19|20)\d{2}\b/g) ?? [];
  const months =
    text.match(
      /\b(Jan(uary)?|Feb(ruary)?|Mar(ch)?|Apr(il)?|May|June?|July?|Aug(ust)?|Sep(t(ember)?)?|Oct(ober)?|Nov(ember)?|Dec(ember)?)\.?\s+\d{1,4}\b/g,
    ) ?? [];
  return [...new Set([...months, ...years])];
}

/** Turns a review into feedback for the writer, or undefined if the resume fits. */
export function reviewFeedback(
  review: Review,
  original: ResumeData,
  tailored: ResumeData,
): string | undefined {
  const missing = review.requirements.filter((r) => r.status === "missing");
  const absent = missingKeywords(
    review.keywords,
    resumeText(original),
    resumeText(tailored),
  );
  const problems: string[] = [];
  if (missing.length) {
    problems.push(
      `These job requirements are supported by the original resume but not visible in the tailored one:\n${missing.map((r) => `- ${r.requirement}: ${r.note}`).join("\n")}`,
    );
  }
  if (absent.length) {
    problems.push(
      `These terms from the posting are in the original resume but were dropped from the tailored one: ${absent.join(", ")}.`,
    );
  }
  const irrelevant = review.irrelevant_skills;
  if (irrelevant.length) {
    problems.push(
      `These skills are unrelated to this job; leave them out of the skills list: ${irrelevant.join(", ")}.`,
    );
  }
  if (review.unsupported_claims.length) {
    problems.push(
      `These claims are not supported by the original resume; remove or correct them:\n${review.unsupported_claims.map((c) => `- ${c}`).join("\n")}`,
    );
  }
  if (!problems.length) return undefined;
  return `A reviewer checked the resume against the job description:\n\n${problems.join("\n\n")}\n\nRevise the resume to fix this, without inventing anything and still fitting on one page.`;
}

/**
 * The ask -> render -> compile -> check loop shared by the resume and the cover
 * letter. Compile errors, page overflow and problems found by `check` go back
 * to the model as feedback. A version that compiled but had a problem is kept
 * as a fallback in case no later attempt does better.
 */
async function produce<T>(opts: {
  label: string;
  attempts: number;
  onePage: boolean;
  workDir: string;
  log: Log;
  ask: (feedback?: string) => Promise<T>;
  render: (reply: T) => string;
  check?: (reply: T) => Promise<string | undefined> | string | undefined;
}): Promise<{ pdf: string; tex: string; reply: T }> {
  const { label, attempts, workDir, log } = opts;
  const tex = path.join(workDir, `${label}.tex`);
  const fallback = {
    pdf: path.join(workDir, `${label}.fallback.pdf`),
    tex: path.join(workDir, `${label}.fallback.tex`),
  };
  let kept: T | undefined;
  let feedback: string | undefined;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    log(`  [${label}] attempt ${attempt}/${attempts}: writing...`);
    const reply = await opts.ask(feedback);
    fs.writeFileSync(tex, opts.render(reply));

    let pdf: string;
    let pages: number;
    let missing: string[];
    try {
      ({ pdf, pages, missing } = compilePdf(tex, workDir));
    } catch (e) {
      if (!(e instanceof LatexError) || !e.log) throw e; // no engine / timeout: retrying won't help
      log(`    ${e.message}\n${e.log}`);
      feedback = `That version failed to compile with this error:\n${e.log}\nFix it and return the corrected version.`;
      continue;
    }
    if (missing.length)
      log(
        `    Warning: the font has no glyph for ${missing.join(" ")}; those characters are missing from the PDF.`,
      );

    const problem =
      opts.onePage && pages > 1
        ? `That version compiled to ${pages} pages. Shorten it to fit on ONE page (drop the least relevant content or tighten wording).`
        : await opts.check?.(reply);
    if (!problem) return { pdf, tex, reply };

    log(problem.replace(/^/gm, "    "));
    fs.renameSync(pdf, fallback.pdf);
    fs.renameSync(tex, fallback.tex);
    kept = reply;
    feedback = problem;
  }

  if (kept === undefined)
    throw new Error(
      `Could not produce a compiling ${label}; see the errors above.`,
    );
  log(`    Out of attempts; keeping the last version that compiled.`);
  return { ...fallback, reply: kept };
}

export interface TailorResult {
  /** output/<company>/ */
  folder: string;
  resume: string;
  coverLetter?: string;
  /** The final LaTeX sources and tailored resume data, in output/.build/ until the next run. */
  sources: { resume: string; data: string; coverLetter?: string };
  /** The job-fit review of the final resume. */
  review?: Review;
}

/** Steps 2-4 with one model. */
async function run(
  job: string,
  cfg: Config,
  log: Log,
  makeSession: SessionFactory,
  inputs: { data: ResumeData; resumeTemplate: string; letterTemplate?: string },
): Promise<TailorResult> {
  const { data } = inputs;
  const outDir = fromRoot(cfg.outputFolder);
  const workDir = path.join(outDir, ".build");
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  const session = makeSession(cfg, job, data);
  const attempts = Math.max(1, cfg.maxAttempts);

  log(
    "Step 2/3: tailoring the resume and checking it against the job description",
  );
  let lastReview: Review | undefined;
  let reviews = 0;
  const resume = await produce({
    label: "resume",
    attempts,
    onePage: cfg.onePage,
    workDir,
    log,
    ask: (fb) => session.resume(fb),
    render: (r) => renderResume(inputs.resumeTemplate, mergeTailored(data, r)),
    check: async (r) => {
      const structure = structureProblems(data, r);
      if (structure.length)
        return `Fix these problems and return the full tailored version:\n${structure.map((p) => `- ${p}`).join("\n")}`;
      const tailored = mergeTailored(data, r);
      const share = verbatimShare(data, tailored);
      if (share > cfg.maxVerbatimShare) {
        return `${Math.round(share * 100)}% of the bullets are copied word for word from the original resume, so it is barely tailored. Rewrite the bullets you keep so each leads with what this job asks for, in the job's terminology where it truthfully applies, without inventing anything.`;
      }
      log("    Reviewing job fit...");
      lastReview = await session.review(tailored);
      fs.writeFileSync(
        path.join(workDir, `review-${++reviews}.json`),
        JSON.stringify(lastReview, null, 2),
      );
      return reviewFeedback(lastReview, data, tailored);
    },
  });

  const { company, job_title, fit, reasoning } = resume.reply;
  const tailored = mergeTailored(data, resume.reply);
  fs.writeFileSync(
    path.join(workDir, "resume.json"),
    JSON.stringify(tailored, null, 2),
  );
  log(`\n  Company: ${company || "?"} | Role: ${job_title || "?"}`);
  log(`  Fit: ${fit} - ${reasoning}`);
  if (lastReview) {
    const reqs = lastReview.requirements;
    const covered = reqs.filter((r) => r.status === "covered").length;
    log(`  Requirements shown on the resume: ${covered}/${reqs.length}`);
    for (const r of reqs.filter((r) => r.status === "gap"))
      log(`    Gap (not in your experience): ${r.requirement} - ${r.note}`);
  }

  const folder = path.join(outDir, companyFolder(company, job_title));
  fs.mkdirSync(folder, { recursive: true });
  const result: TailorResult = {
    folder,
    resume: path.join(folder, "resume.pdf"),
    sources: { resume: resume.tex, data: path.join(workDir, "resume.json") },
    ...(lastReview ? { review: lastReview } : {}),
  };
  fs.copyFileSync(resume.pdf, result.resume);

  if (inputs.letterTemplate !== undefined) {
    log("\nStep 3/3: writing the cover letter");
    const letterTemplate = inputs.letterTemplate;
    const letter = await produce({
      label: "cover-letter",
      attempts,
      onePage: true,
      workDir,
      log,
      ask: (fb) => session.coverLetter(fb),
      render: (l) => renderCoverLetter(letterTemplate, l, tailored),
      check: (l) => {
        const dates = findDates(
          [...l.recipient, l.greeting, ...l.paragraphs, l.closing].join("\n"),
        );
        if (!dates.length) return undefined;
        return `The cover letter must not contain any dates, months or years, but it has: ${dates.join(", ")}. Rewrite those sentences without them.`;
      },
    });
    result.coverLetter = path.join(folder, "cover-letter.pdf");
    result.sources.coverLetter = letter.tex;
    fs.copyFileSync(letter.pdf, result.coverLetter);
  }

  log(
    `\nSaved to ${path.relative(ROOT, folder)}/: resume.pdf${result.coverLetter ? ", cover-letter.pdf" : ""}`,
  );
  return result;
}

/**
 * Runs the whole flow. Without makeSession, step 1 picks the provider from the
 * API keys that are set; tests pass makeSession to skip it.
 */
export async function tailor(
  job: string,
  cfg: Config = loadConfig(),
  log: Log = console.log,
  makeSession?: SessionFactory,
): Promise<TailorResult> {
  if (!job.trim()) throw new Error("The job description is empty.");

  const dataFile = path.join(fromRoot(cfg.templateFolder), cfg.resumeData);
  const data = loadResumeData(dataFile);
  if (cfg.name) data.name = cfg.name;
  const inputs = {
    data,
    resumeTemplate: readInput(cfg, cfg.resumeTemplate, "Resume template"),
    ...(cfg.coverLetter
      ? {
          letterTemplate: readInput(
            cfg,
            cfg.coverLetterTemplate,
            'Cover letter template (or set "coverLetter": false)',
          ),
        }
      : {}),
  };
  log(
    `Resume: ${path.relative(ROOT, dataFile)} -> ${path.join(cfg.templateFolder, cfg.resumeTemplate)}`,
  );

  if (makeSession) return run(job, cfg, log, makeSession, inputs);

  const providers = availableProviders(cfg);
  log(
    `Step 1/3: API keys found for ${providers.map((p) => p.name).join(", ")}`,
  );
  for (const [i, provider] of providers.entries()) {
    log(`  Using ${provider.name} (${provider.model})\n`);
    try {
      return await run(job, cfg, log, providerSession(provider), inputs);
    } catch (e) {
      const next = providers[i + 1];
      if (!next || !provider.isUnavailable(e)) throw e;
      log(
        `  ${provider.name} can't be used (${e instanceof Error ? e.message.split("\n")[0] : e}); trying ${next.name}.`,
      );
    }
  }
  throw new Error("unreachable");
}

async function main(argv: string[]): Promise<number> {
  loadEnv();
  const cfg = loadConfig();
  let job: string;
  if (argv[0] === "-") {
    job = fs.readFileSync(0, "utf8");
  } else {
    const file = fromRoot(argv[0] ?? cfg.jobDescriptionFile);
    if (!fs.existsSync(file)) {
      console.log(
        `Paste the job description into ${path.relative(ROOT, file)} and run again.`,
      );
      return 1;
    }
    job = fs.readFileSync(file, "utf8");
  }

  try {
    await tailor(job, cfg);
    return 0;
  } catch (e) {
    const status =
      typeof e === "object" && e && "status" in e
        ? ` (HTTP ${String(e.status)})`
        : "";
    console.error(
      `Error${status}: ${e instanceof Error ? e.message : String(e)}`,
    );
    return 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
