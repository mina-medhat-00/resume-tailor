import type { CoverLetter } from "@/app/llm";
import type { ResumeData } from "@/app/resume";

/**
 * Replaces typographic Unicode (curly quotes, dashes, ellipsis, nbsp) with LaTeX
 * ASCII equivalents. XeTeX-based engines such as tectonic otherwise drop them
 * silently when the template's font has no glyph ("Aspire’s" -> "Aspires").
 */
export function normalizeTypography(text: string): string {
  const map: Record<string, string> = {
    "\u2018": "`",
    "\u2019": "'",
    "\u201C": "``",
    "\u201D": "''",
    "\u2013": "--",
    "\u2014": "---",
    "\u2026": "...",
    "\u00A0": "~",
  };
  return text.replace(
    /[\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u00A0]/g,
    (c) => map[c]!,
  );
}

/** Escapes plain text for LaTeX. */
export function escapeLatex(text: string): string {
  const map: Record<string, string> = {
    "\\": "\\textbackslash{}",
    "&": "\\&",
    "%": "\\%",
    $: "\\$",
    "#": "\\#",
    _: "\\_",
    "{": "\\{",
    "}": "\\}",
    "~": "\\textasciitilde{}",
    "^": "\\textasciicircum{}",
  };
  return normalizeTypography(text.replace(/[\\&%$#_{}~^]/g, (c) => map[c]!));
}

/** Escapes a URL for \href: only % and # need it there. */
export function escapeUrl(url: string): string {
  return url.replace(/[%#]/g, (c) => `\\${c}`);
}

/**
 * Fills a template: replaces {{KEY}} placeholders, and drops each block between
 * "%% BEGIN KEY" and "%% END KEY" lines whose value is empty (keeping the
 * block's content otherwise). Unknown placeholders are left as they are.
 */
export function fillTemplate(
  template: string,
  values: Record<string, string>,
): string {
  const withBlocks = template.replace(
    /^%% BEGIN ([A-Z]+)[^\n]*\n([\s\S]*?)^%% END \1[^\n]*\n?/gm,
    (_whole, key: string, content: string) =>
      values[key]?.trim() ? content : "",
  );
  // A function replacement, so "$" in the values is never treated as a pattern.
  return withBlocks.replace(
    /\{\{([A-Z]+)\}\}/g,
    (whole, key: string) => values[key] ?? whole,
  );
}

/** The header placeholders shared by the resume and the cover letter. */
function headerValues(r: ResumeData): Record<string, string> {
  return {
    NAME: escapeLatex(r.name),
    HEADLINE: escapeLatex(r.headline),
    LINKS: r.contact.links
      .map((l) => `\\href{${escapeUrl(l.url)}}{${escapeLatex(l.label)}}`)
      .join(" |\n    "),
    CONTACT: [
      escapeLatex(r.contact.phone),
      r.contact.email
        ? `\\href{mailto:${escapeUrl(r.contact.email)}}{${escapeLatex(r.contact.email)}}`
        : "",
      escapeLatex(r.address),
    ]
      .filter(Boolean)
      .join(" |\n    "),
  };
}

const bullets = (items: string[]) =>
  items.length
    ? `\n\\begin{resumeBullets}\n${items.map((b) => `    \\item ${escapeLatex(b)}`).join("\n")}\n\\end{resumeBullets}`
    : "";

const dates = (start: string, end: string) =>
  escapeLatex([start, end].filter(Boolean).join(" -- "));

/** Renders the resume template from resume data. */
export function renderResume(template: string, r: ResumeData): string {
  const experience = r.experience.map((e) => {
    const org = e.workMode ? `${e.company} (${e.workMode})` : e.company;
    const heading = escapeLatex(
      [e.title, org, e.location].filter(Boolean).join(" | "),
    );
    return `\\resumeEntry{${heading}}{${dates(e.startDate, e.endDate)}}${bullets(e.bullets)}`;
  });
  const education = r.education.map((e) => {
    const heading = escapeLatex(
      [e.institution, e.faculty].filter(Boolean).join(" | "),
    );
    const degree =
      e.degree && !/[.!?]$/.test(e.degree) ? `${e.degree}.` : e.degree;
    return `\\resumeEntry{${heading}}{${dates(e.startDate, e.endDate)}}${bullets([degree, ...e.details].filter(Boolean))}`;
  });
  return fillTemplate(template, {
    ...headerValues(r),
    SUMMARY: escapeLatex(r.summary),
    EXPERIENCE: experience.join("\n\n\\resumeEntryGap\n\n"),
    SKILLS: r.technicalSkills
      .map(
        (g) =>
          `\\resumeSkill{${escapeLatex(g.category)}}{${g.items.map(escapeLatex).join(" | ")}}`,
      )
      .join(" \\\\\n"),
    EDUCATION: education.join("\n\n\\resumeEntryGap\n\n"),
  });
}

/** Renders the cover letter template; the header comes from the (tailored) resume data. */
export function renderCoverLetter(
  template: string,
  letter: CoverLetter,
  resume: ResumeData,
): string {
  return fillTemplate(template, {
    ...headerValues(resume),
    RECIPIENT: letter.recipient
      .filter((l) => l.trim())
      .map(escapeLatex)
      .join("\\\\\n"),
    GREETING: escapeLatex(letter.greeting),
    BODY: letter.paragraphs
      .filter((p) => p.trim())
      .map(escapeLatex)
      .join("\n\n"),
    CLOSING: escapeLatex(letter.closing),
  });
}
