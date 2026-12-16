import fs from "node:fs";
import path from "node:path";
import type { ResumeData, Tailored } from "@/types/types";

const isStr = (v: unknown): v is string => typeof v === "string";
const isStrArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(isStr);

export function loadResumeData(file: string): ResumeData {
  if (!fs.existsSync(file)) {
    const example = path.join(path.dirname(file), "resume.example.json");
    throw new Error(
      `Resume data not found: ${file}` +
        (fs.existsSync(example)
          ? `\nCopy ${example} to ${file} and fill in your own details.`
          : ""),
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(
      `${file} is not valid JSON: ${e instanceof Error ? e.message : e}`,
    );
  }
  const errors = validateResumeData(data);
  if (errors.length)
    throw new Error(
      `${file} has problems:\n${errors.map((e) => `- ${e}`).join("\n")}`,
    );
  return data as ResumeData;
}

export function validateResumeData(data: unknown): string[] {
  const errors: string[] = [];
  const d = data as Record<string, unknown>;
  if (typeof data !== "object" || data === null)
    return ["must be a JSON object"];
  for (const k of ["name", "headline", "address", "summary"])
    if (!isStr(d[k])) errors.push(`"${k}" must be a string`);

  const c = d.contact as Record<string, unknown> | undefined;
  if (typeof c !== "object" || c === null)
    errors.push(`"contact" must be an object with phone, email and links`);
  else {
    if (!isStr(c.phone)) errors.push(`"contact.phone" must be a string`);
    if (!isStr(c.email)) errors.push(`"contact.email" must be a string`);
    if (
      !Array.isArray(c.links) ||
      !c.links.every((l) => isStr(l?.label) && isStr(l?.url))
    ) {
      errors.push(`"contact.links" must be a list of { "label", "url" }`);
    }
  }

  const list = (key: string, fields: string[], arrays: string[]) => {
    const v = d[key];
    if (!Array.isArray(v)) return errors.push(`"${key}" must be a list`);
    v.forEach((entry: Record<string, unknown>, i) => {
      for (const f of fields)
        if (!isStr(entry?.[f]))
          errors.push(`"${key}[${i}].${f}" must be a string`);
      for (const f of arrays)
        if (!isStrArray(entry?.[f]))
          errors.push(`"${key}[${i}].${f}" must be a list of strings`);
    });
  };
  list(
    "experience",
    ["title", "company", "workMode", "location", "startDate", "endDate"],
    ["bullets"],
  );
  list("technicalSkills", ["category"], ["items"]);
  list(
    "education",
    ["institution", "faculty", "degree", "startDate", "endDate"],
    ["details"],
  );
  return errors;
}

export function mergeTailored(original: ResumeData, t: Tailored): ResumeData {
  return {
    ...original,
    headline: t.headline.trim() || original.headline,
    summary: t.summary.trim(),
    experience: original.experience.map((role, i) => ({
      ...role,
      bullets: (t.experience[i]?.bullets ?? role.bullets)
        .map((b) => b.trim())
        .filter(Boolean),
    })),
    technicalSkills: t.technicalSkills
      .map((g) => ({
        category: g.category.trim(),
        items: g.items.map((s) => s.trim()).filter(Boolean),
      }))
      .filter((g) => g.category && g.items.length),
  };
}

export const squash = (s: string) =>
  s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function structureProblems(original: ResumeData, t: Tailored): string[] {
  const problems: string[] = [];
  const headline = t.headline.trim();
  if (/[|,;/·•]|\s[-–—]\s/.test(headline) || headline.split(/\s+/).length > 4 || /\b(junior|senior|lead|principal|staff|intern|mid-level)\b/i.test(headline)) {
    problems.push(
      `The headline "${headline}" should be just a general job title for this posting in 2-4 words, e.g. "React.js Developer": no seniority level, no list of technologies, no separators.`,
    );
  }
  if (t.experience.length !== original.experience.length) {
    problems.push(
      `"experience" must have exactly ${original.experience.length} entries, one per role in the same order as the original; it had ${t.experience.length}.`,
    );
  }
  t.experience.forEach((role, i) => {
    if (i < original.experience.length && !role.bullets.some((b) => b.trim())) {
      const o = original.experience[i]!;
      problems.push(
        `The role "${o.title} at ${o.company}" has no bullets; keep at least one.`,
      );
    }
  });
  const known = new Set(
    original.technicalSkills.flatMap((g) => g.items).map(squash),
  );
  const unknown = t.technicalSkills
    .flatMap((g) => g.items)
    .filter((s) => s.trim() && !known.has(squash(s)));
  if (unknown.length) {
    problems.push(
      `These skills are not in the original skills list, so they can't be added: ${[...new Set(unknown)].join(", ")}. Use only items from the original list (regrouping and reordering is fine).`,
    );
  }
  return problems;
}

export function verbatimShare(
  original: ResumeData,
  tailored: ResumeData,
): number {
  const before = new Set(
    original.experience.flatMap((r) => r.bullets.map((b) => b.trim())),
  );
  const after = tailored.experience.flatMap((r) =>
    r.bullets.map((b) => b.trim()),
  );
  return after.length
    ? after.filter((b) => before.has(b)).length / after.length
    : 0;
}

export function resumeText(r: ResumeData): string {
  return [
    r.headline,
    r.summary,
    ...r.experience.flatMap((e) => [e.title, e.company, ...e.bullets]),
    ...r.technicalSkills.flatMap((g) => [g.category, ...g.items]),
    ...r.education.flatMap((e) => [
      e.institution,
      e.faculty,
      e.degree,
      ...e.details,
    ]),
  ].join("\n");
}
