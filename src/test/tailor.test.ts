import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { ROOT, loadConfig } from "@/app/config";
import { compilePdf } from "@/app/latex";
import {
  escapeLatex,
  fillTemplate,
  normalizeTypography,
  renderCoverLetter,
  renderResume,
} from "@/app/render";
import {
  loadResumeData,
  mergeTailored,
  structureProblems,
  validateResumeData,
  verbatimShare,
} from "@/app/resume";
import {
  companyFolder,
  findDates,
  missingKeywords,
  reviewFeedback,
  tailor,
} from "@/app/tailor";
import { availableProviders } from "@/providers";
import { anthropicProvider } from "@/providers/anthropic";
import { openaiProvider } from "@/providers/openai";
import type {
  Config,
  CoverLetter,
  ResumeData,
  Review,
  SessionFactory,
  Tailored,
} from "@/types/types";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "resume-tailor-test-"));
after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

const INPUT = path.join(ROOT, "input");
// The committed example, so the tests don't depend on (or reveal) anyone's personal resume.json
const DATA = loadResumeData(path.join(INPUT, "resume.example.json"));
const RESUME_TEMPLATE = fs.readFileSync(path.join(INPUT, "resume.tex"), "utf8");
const LETTER_TEMPLATE = fs.readFileSync(
  path.join(INPUT, "cover-letter.tex"),
  "utf8",
);

const TAILORED = tailoredReply();

const COPIED = tailoredReply({
  experience: DATA.experience.map((r) => ({ bullets: r.bullets })),
});

const LONG = tailoredReply({
  experience: DATA.experience.map(() => ({
    bullets: Array(12).fill(
      "A long filler bullet that takes up a full line of space on the page. ".repeat(
        2,
      ),
    ),
  })),
});

const WRONG_SHAPE = tailoredReply({ experience: TAILORED.experience.slice(1) });

const LETTER: CoverLetter = {
  recipient: ["Hiring Team", "Aspire"],
  greeting: "Dear Aspire Hiring Team,",
  paragraphs: [
    "I build R&D tooling with TypeScript & Node.js; 100% of my work ships with tests (C# too) at $0 extra cost #1 ~ ^_{}\\.",
    "Second paragraph.",
  ],
  closing: "Sincerely,",
};

const DATED_LETTER: CoverLetter = {
  ...LETTER,
  paragraphs: [
    "Since Aug 2025 I have built Nest.js services.",
    "In 2024 I shipped more.",
  ],
};

const LONG_LETTER: CoverLetter = {
  ...LETTER,
  paragraphs: Array(40).fill("A long paragraph of filler text. ".repeat(8)),
};

const GOOD_REVIEW: Review = {
  requirements: [
    {
      requirement: "TypeScript and Node.js",
      status: "covered",
      note: "Chapter One bullets",
    },
    {
      requirement: "5+ years of experience",
      status: "gap",
      note: "about 2 years shown",
    },
  ],
  keywords: ["TypeScript", "Node.js", "Jest"],
  unsupported_claims: [],
  irrelevant_skills: [],
};

const BAD_REVIEW: Review = {
  requirements: [
    {
      requirement: "GraphQL APIs",
      status: "missing",
      note: "listed in the original skills",
    },
  ],
  keywords: [],
  unsupported_claims: ["Claims 5 years of Node.js"],
  irrelevant_skills: ["Flutter"],
};

const quiet = () => {};
const isPdf = (file: string) =>
  fs.readFileSync(file, "latin1").startsWith("%PDF");

function tailoredReply(over: Partial<Tailored> = {}): Tailored {
  return {
    company: "Aspire Inc.",
    job_title: "Software Engineer",
    fit: "Yes",
    reasoning: "Strong match.",
    headline: "Software Engineer",
    summary: "Engineer focused on TypeScript services.",
    experience: DATA.experience.map((r) => ({
      bullets: r.bullets.map((b) => b.replace(/\s+\S+$/, "")),
    })),
    technicalSkills: DATA.technicalSkills.slice(0, 4),
    ...over,
  };
}

function testConfig(over: Partial<Config> = {}): Config {
  return {
    ...loadConfig(),
    outputFolder: fs.mkdtempSync(path.join(tmpRoot, "out-")),
    resumeData: "resume.example.json",
    ...over,
  };
}

function scripted(
  replies: Tailored[],
  letters: CoverLetter[] = [LETTER],
  reviews: Review[] = [GOOD_REVIEW],
) {
  const calls = {
    resume: [] as (string | undefined)[],
    coverLetter: [] as (string | undefined)[],
    reviews: 0,
  };
  const factory: SessionFactory = () => ({
    async resume(fb?: string) {
      calls.resume.push(fb);
      const reply = replies[calls.resume.length - 1];
      if (!reply) throw new Error("resume() called more times than scripted");
      return reply;
    },
    async coverLetter(fb?: string) {
      calls.coverLetter.push(fb);
      const letter = letters[calls.coverLetter.length - 1];
      if (!letter)
        throw new Error("coverLetter() called more times than scripted");
      return letter;
    },
    async review() {
      calls.reviews++;
      return reviews[Math.min(calls.reviews, reviews.length) - 1]!;
    },
  });
  return { factory, calls };
}

function compile(name: string, tex: string) {
  const file = path.join(tmpRoot, `${name}.tex`);
  fs.writeFileSync(file, tex);
  return compilePdf(file, path.join(tmpRoot, `${name}-build`));
}

describe("resume data", () => {
  test("your input/resume.json, if present, is valid", (t) => {
    const mine = path.join(INPUT, "resume.json");
    if (!fs.existsSync(mine)) return t.skip("no input/resume.json");
    assert.doesNotThrow(() => loadResumeData(mine));
  });

  test("input/resume.example.json is valid and complete", () => {
    assert.deepEqual(validateResumeData(DATA), []);
    assert.ok(
      DATA.name &&
        DATA.contact.email &&
        DATA.contact.links.length &&
        DATA.experience.length &&
        DATA.education.length,
    );
  });

  test("validation names every bad field", () => {
    const bad = {
      ...DATA,
      name: 1,
      contact: { phone: "1", email: 2, links: [{ label: "x" }] },
      experience: [{ title: "T", bullets: "no" }],
    };
    const errors = validateResumeData(bad).join("\n");
    assert.match(errors, /"name" must be a string/);
    assert.match(errors, /"contact\.email" must be a string/);
    assert.match(errors, /"contact\.links" must be a list/);
    assert.match(errors, /"experience\[0\]\.company" must be a string/);
    assert.match(
      errors,
      /"experience\[0\]\.bullets" must be a list of strings/,
    );
  });

  test("merging keeps the facts and takes only the tailored parts", () => {
    const merged = mergeTailored(DATA, TAILORED);
    assert.equal(merged.name, DATA.name);
    assert.deepEqual(merged.contact, DATA.contact);
    assert.deepEqual(merged.education, DATA.education);
    assert.deepEqual(
      merged.experience.map((e) => [
        e.title,
        e.company,
        e.startDate,
        e.endDate,
      ]),
      DATA.experience.map((e) => [e.title, e.company, e.startDate, e.endDate]),
    );
    assert.equal(merged.headline, TAILORED.headline);
    assert.deepEqual(
      merged.experience[0]!.bullets,
      TAILORED.experience[0]!.bullets,
    );
  });

  test("structure checks: role count, empty roles, invented skills", () => {
    assert.deepEqual(structureProblems(DATA, TAILORED), []);
    assert.match(
      structureProblems(DATA, WRONG_SHAPE).join(),
      /exactly 4 entries/,
    );
    const empty = tailoredReply({
      experience: TAILORED.experience.map((e, i) =>
        i === 1 ? { bullets: [] } : e,
      ),
    });
    assert.match(structureProblems(DATA, empty).join(), /has no bullets/);
    const invented = tailoredReply({
      technicalSkills: [
        { category: "Backend", items: ["NestJS", "Kubernetes"] },
      ],
    });
    const problems = structureProblems(DATA, invented).join();
    assert.match(problems, /not in the original skills list.*Kubernetes/);
    for (const bad of ["Junior ReactJS Developer", "React Developer | React.js, Git", "Frontend Developer - React, Redux", "React.js and JavaScript Frontend Web Developer"])
      assert.match(structureProblems(DATA, tailoredReply({ headline: bad })).join(), /general job title/, bad);
    for (const ok of ["React.js Developer", "Full Stack Engineer", "Software Engineer"])
      assert.deepEqual(structureProblems(DATA, tailoredReply({ headline: ok })), [], ok);
    assert.doesNotMatch(
      problems,
      /NestJS/,
      "spelling variants of known skills are fine",
    );
  });

  test("verbatimShare counts bullets copied word for word", () => {
    assert.equal(verbatimShare(DATA, mergeTailored(DATA, COPIED)), 1);
    assert.equal(verbatimShare(DATA, mergeTailored(DATA, TAILORED)), 0);
  });
});

describe("rendering", () => {
  test("the full repository renders every detail and compiles cleanly", () => {
    const tex = renderResume(RESUME_TEMPLATE, DATA);
    assert.doesNotMatch(tex, /\{\{[A-Z]+\}\}/);
    const { pages, missing } = compile("plain", tex);
    assert.ok(pages >= 1);
    assert.deepEqual(missing, []);
    for (const g of DATA.technicalSkills)
      for (const item of g.items)
        assert.ok(tex.includes(escapeLatex(item)), item);
    for (const e of DATA.experience)
      for (const b of e.bullets) assert.ok(tex.includes(escapeLatex(b)), b);
    for (const l of DATA.contact.links) assert.ok(tex.includes(l.url));
  });

  test("empty sections are left out, filled ones kept", () => {
    const t = "A\n%% BEGIN SUMMARY\nS: {{SUMMARY}}\n%% END SUMMARY\nB {{X}}\n";
    assert.equal(fillTemplate(t, { SUMMARY: "", X: "x" }), "A\nB x\n");
    assert.equal(
      fillTemplate(t, { SUMMARY: "hi", X: "$1" }),
      "A\nS: hi\nB $1\n",
    );
    assert.doesNotMatch(
      renderResume(RESUME_TEMPLATE, { ...DATA, summary: "" }),
      /Professional Summary/,
    );
  });

  test("escapes LaTeX special characters", () => {
    assert.equal(
      escapeLatex("R&D 100% $5 #1 a_b {x} ~ ^ \\"),
      "R\\&D 100\\% \\$5 \\#1 a\\_b \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}",
    );
  });

  test("typographic quotes and dashes become LaTeX ASCII, so no glyph goes missing", () => {
    assert.equal(
      escapeLatex("Aspire’s “team” – 2024—2025…"),
      "Aspire's ``team'' -- 2024---2025...",
    );
    const data: ResumeData = { ...DATA, summary: "Aspire’s “team” – done" };
    assert.deepEqual(
      compile("quotes", renderResume(RESUME_TEMPLATE, data)).missing,
      [],
    );
    assert.equal(normalizeTypography("a—b"), "a---b");
  });

  test("the cover letter has the resume's header, no date, and escaped text", () => {
    const tex = renderCoverLetter(
      LETTER_TEMPLATE,
      LETTER,
      mergeTailored(DATA, TAILORED),
    );
    assert.doesNotMatch(tex, /\{\{[A-Z]+\}\}/);
    assert.ok(tex.includes(`\\textbf{${DATA.name}}`));
    assert.ok(tex.includes(escapeLatex(TAILORED.headline)));
    assert.match(tex, /Hiring Team\\\\\nAspire/);
    assert.match(tex, /R\\&D/);
    assert.deepEqual(findDates(tex), []);
  });
});

describe("checks", () => {
  test("company folder is lowercase with no spaces or punctuation", () => {
    assert.equal(companyFolder("Aspire Inc."), "aspireinc");
    assert.equal(companyFolder("Schneider Electric"), "schneiderelectric");
    assert.equal(companyFolder("", "Software Engineer"), "softwareengineer");
    assert.equal(companyFolder("", ""), "untitled");
  });

  test("findDates catches years and month + number, not ordinary words", () => {
    assert.deepEqual(findDates("Since Aug 2025, and in 2024, I shipped."), [
      "Aug 2025",
      "2025",
      "2024",
    ]);
    assert.deepEqual(
      findDates(
        "I may help in March of the sprint; 100+ users; +201221553661.",
      ),
      [],
    );
  });

  test("missingKeywords flags only terms the original has and the tailored version dropped", () => {
    const orig = "Nest.js and C# with CI/CD, Docker and GraphQL";
    const tailored = "NestJS services, CI-CD, C#";
    assert.deepEqual(
      missingKeywords(
        ["NestJS", "C#", "CI/CD", "Docker", "GraphQL", "Ruby"],
        orig,
        tailored,
      ),
      ["Docker", "GraphQL"],
    );
  });

  test("reviewFeedback passes a fitting resume and explains every problem otherwise", () => {
    const tailored = mergeTailored(DATA, TAILORED);
    assert.equal(
      reviewFeedback(GOOD_REVIEW, DATA, tailored),
      undefined,
      "gaps alone are not fixable, so no feedback",
    );
    const noSkills = { ...tailored, technicalSkills: [] };
    const fb = reviewFeedback(
      { ...BAD_REVIEW, keywords: ["MongoDB", "Ruby"] },
      DATA,
      noSkills,
    )!;
    assert.match(fb, /GraphQL APIs/);
    assert.match(fb, /dropped from the tailored one: MongoDB\./);
    assert.doesNotMatch(fb, /Ruby/);
    assert.match(fb, /Claims 5 years of Node\.js/);
    assert.match(
      fb,
      /unrelated to this job; leave them out of the skills list: Flutter\./,
    );
    assert.match(
      fb,
      /unrelated to this job; leave them out of the skills list: Flutter\./,
    );
  });
});

describe("pipeline", () => {
  test("happy path: output/<company>/resume.pdf and cover-letter.pdf", async () => {
    const cfg = testConfig();
    const { factory, calls } = scripted([TAILORED]);
    const out = await tailor(
      "Software Engineer at Aspire",
      cfg,
      quiet,
      factory,
    );

    assert.equal(out.folder, path.join(cfg.outputFolder, "aspireinc"));
    assert.deepEqual(fs.readdirSync(out.folder).sort(), [
      "cover-letter.pdf",
      "resume.pdf",
    ]);
    assert.ok(isPdf(out.resume) && isPdf(out.coverLetter!));
    assert.deepEqual(
      JSON.parse(fs.readFileSync(out.sources.data, "utf8")),
      mergeTailored(DATA, TAILORED),
    );
    assert.deepEqual(calls, {
      resume: [undefined],
      coverLetter: [undefined],
      reviews: 1,
    });
    assert.equal(out.review, GOOD_REVIEW);
  });

  test("a wrong number of roles or invented skills go back to the model", async () => {
    const invented = tailoredReply({
      technicalSkills: [{ category: "Cloud", items: ["Azure"] }],
    });
    const { factory, calls } = scripted([WRONG_SHAPE, invented, TAILORED]);
    await tailor("job", testConfig(), quiet, factory);
    assert.match(calls.resume[1]!, /exactly 4 entries/);
    assert.match(calls.resume[2]!, /Azure/);
  });

  test("a resume copied from the original is sent back to be tailored", async () => {
    const { factory, calls } = scripted([COPIED, TAILORED]);
    await tailor("job", testConfig(), quiet, factory);
    assert.match(
      calls.resume[1]!,
      /100% of the bullets are copied word for word/,
    );
  });

  test("a resume that doesn't fit the posting is sent back with the reviewer's findings", async () => {
    const { factory, calls } = scripted(
      [TAILORED, TAILORED],
      [LETTER],
      [BAD_REVIEW, GOOD_REVIEW],
    );
    await tailor("job", testConfig(), quiet, factory);
    assert.equal(calls.reviews, 2);
    assert.match(
      calls.resume[1]!,
      /reviewer checked the resume[\s\S]*GraphQL APIs/,
    );
  });

  test("a resume over one page is sent back to be shortened", async () => {
    const { factory, calls } = scripted([LONG, TAILORED]);
    await tailor("job", testConfig(), quiet, factory);
    assert.match(calls.resume[1]!, /compiled to \d+ pages/);
  });

  test("if every attempt has a problem, the last version that compiled is kept", async () => {
    const { factory } = scripted([LONG, COPIED]);
    const out = await tailor(
      "job",
      testConfig({ maxAttempts: 2 }),
      quiet,
      factory,
    );
    assert.ok(isPdf(out.resume));
  });

  test("a cover letter with dates is sent back", async () => {
    const { factory, calls } = scripted([TAILORED], [DATED_LETTER, LETTER]);
    await tailor("job", testConfig(), quiet, factory);
    assert.match(calls.coverLetter[1]!, /must not contain any dates.*Aug 2025/);
  });

  test("a cover letter over one page is sent back to be shortened", async () => {
    const { factory, calls } = scripted([TAILORED], [LONG_LETTER, LETTER]);
    await tailor("job", testConfig(), quiet, factory);
    assert.match(calls.coverLetter[1]!, /compiled to \d+ pages/);
  });

  test("coverLetter: false produces only the resume", async () => {
    const { factory, calls } = scripted([TAILORED]);
    const out = await tailor(
      "job",
      testConfig({ coverLetter: false }),
      quiet,
      factory,
    );
    assert.equal(out.coverLetter, undefined);
    assert.equal(calls.coverLetter.length, 0);
    assert.deepEqual(fs.readdirSync(out.folder), ["resume.pdf"]);
  });

  test("a missing or broken resume.json is reported clearly before calling the model", async () => {
    const dir = fs.mkdtempSync(path.join(tmpRoot, "in-"));
    for (const f of ["resume.tex", "cover-letter.tex", "resume.example.json"])
      fs.copyFileSync(path.join(INPUT, f), path.join(dir, f));
    const { factory, calls } = scripted([]);
    await assert.rejects(
      tailor("job", testConfig({ templateFolder: dir, resumeData: "resume.json" }), quiet, factory),
      /Resume data not found[\s\S]*Copy .*resume\.example\.json/,
    );
    fs.writeFileSync(
      path.join(dir, "resume.json"),
      JSON.stringify({ ...DATA, experience: "none" }),
    );
    await assert.rejects(
      tailor("job", testConfig({ templateFolder: dir, resumeData: "resume.json" }), quiet, factory),
      /"experience" must be a list/,
    );
    assert.equal(calls.resume.length, 0);
  });

  test("rejects an empty job description before calling the model", async () => {
    const { factory, calls } = scripted([]);
    await assert.rejects(
      tailor("   ", testConfig(), quiet, factory),
      /job description is empty/,
    );
    assert.equal(calls.resume.length, 0);
  });
});

describe("providers", () => {
  const KEYS = [
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
  ];
  function withKeys(keys: Record<string, string>, fn: () => void) {
    const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
    Object.assign(process.env, keys);
    try {
      fn();
    } finally {
      for (const k of KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  }

  test("auto uses every provider with a key, in the order anthropic, openai, gemini", () => {
    withKeys(
      { GEMINI_API_KEY: "g", OPENAI_API_KEY: "o", ANTHROPIC_API_KEY: "a" },
      () => {
        assert.deepEqual(
          availableProviders(loadConfig()).map((p) => p.name),
          ["anthropic", "openai", "gemini"],
        );
      },
    );
    withKeys({ OPENAI_API_KEY: "o", ANTHROPIC_API_KEY: "  " }, () => {
      assert.deepEqual(
        availableProviders(loadConfig()).map((p) => p.name),
        ["openai"],
        "blank keys don't count",
      );
    });
    withKeys({ GOOGLE_API_KEY: "g" }, () => {
      const [p] = availableProviders(loadConfig());
      assert.equal(p?.name, "gemini");
      assert.equal(p?.model, loadConfig().models.gemini);
    });
  });

  test("a named provider is used alone, and a missing key is a clear error", () => {
    withKeys({ OPENAI_API_KEY: "o", ANTHROPIC_API_KEY: "a" }, () => {
      assert.deepEqual(
        availableProviders({ ...loadConfig(), provider: "openai" }).map(
          (p) => p.name,
        ),
        ["openai"],
      );
    });
    withKeys({}, () => {
      assert.throws(
        () => availableProviders(loadConfig()),
        /No API key found\. Set one of ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY/,
      );
    });
  });

  test("bad keys and empty balances count as unavailable; ordinary errors don't", () => {
    const anthropic = anthropicProvider("x", "m", "medium");
    const headers = new Headers();
    assert.ok(
      anthropic.isUnavailable(
        new Anthropic.AuthenticationError(
          401,
          undefined,
          "invalid x-api-key",
          headers,
        ),
      ),
    );
    assert.ok(
      anthropic.isUnavailable(
        new Anthropic.BadRequestError(
          400,
          undefined,
          "Your credit balance is too low",
          headers,
        ),
      ),
    );
    assert.ok(
      !anthropic.isUnavailable(
        new Anthropic.BadRequestError(
          400,
          undefined,
          "messages: field required",
          headers,
        ),
      ),
    );

    const openai = openaiProvider("x", "m", "medium");
    assert.ok(
      openai.isUnavailable(
        new OpenAI.AuthenticationError(
          401,
          undefined,
          "Incorrect API key",
          headers,
        ),
      ),
    );
    assert.ok(
      openai.isUnavailable(
        new OpenAI.RateLimitError(
          429,
          { code: "insufficient_quota" },
          "quota",
          headers,
        ),
      ),
    );
    assert.ok(
      !openai.isUnavailable(
        new OpenAI.RateLimitError(
          429,
          { code: "rate_limit_exceeded" },
          "slow down",
          headers,
        ),
      ),
    );
  });
});
