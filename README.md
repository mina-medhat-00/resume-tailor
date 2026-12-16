# Resume Tailor

Tailors your resume (`input/resume.json`, typeset with `input/resume.tex`) to a job description and produces a PDF resume and a matching cover letter, using Claude, GPT or Gemini, whichever key you have.

## Setup

Requires Node.js 22.18+.

```
npm install
cp .env.example .env   # then fill in at least one key
cp input/resume.example.json input/resume.json   # then fill in your own details
```

You also need a LaTeX engine: `tectonic` (a single binary, no root needed), or TeX Live (`latexmk` / `pdflatex`, e.g. `sudo apt install latexmk texlive-latex-extra`).

## Use

1. Paste the job posting into `input/job_description.md`.
2. Run `npm run tailor`. You can also pass a file (`npm run tailor -- job.txt`) or use stdin (`npm run tailor -- -`).
3. Find the result in `output/<company>/` (lowercase, no spaces, e.g. `output/aspire/`): `resume.pdf` and `cover-letter.pdf`. The LaTeX sources stay in `output/.build/` until the next run.

## How it works

1. **Pick the model.** With `"provider": "auto"` it uses whichever key in `.env` is set, trying `ANTHROPIC_API_KEY`, then `OPENAI_API_KEY`, then `GEMINI_API_KEY` (or `GOOGLE_API_KEY`). If a key is rejected or out of credits, it moves on to the next one.
2. **Tailor the resume and check that it fits the job.** The model rewrites only the headline, summary, each role's bullets and the skills list (picking from your own skills). Name, contact, employers, titles, dates and education always come from `resume.json` unchanged. The app escapes the text and fills `input/resume.tex`. Then a separate reviewer conversation compares the result with the posting and your original resume.
3. **Write the cover letter**, in the same conversation, so it builds on the tailored resume. It contains no dates, and a check sends it back if one slips in. The model writes plain text; the app escapes it and fills `input/cover-letter.tex`, which reuses the resume's header. Restyle that template freely; keep its double-brace placeholders.
4. **Save** `output/<company>/resume.pdf` and `cover-letter.pdf`.

## input/resume.json

All the resume content. Every key is required; use `""` or `[]` for anything you don't have.
It holds personal data, so it's gitignored; `input/resume.example.json` is the committed template to copy from. The tests use the example, never your file.
Treat it as a repository, not a one-page resume. List **every** skill you've worked with under `technicalSkills`, and every project or piece of work under each role's `bullets`.
Each run picks only what fits the posting: a Flutter job gets your Flutter work and skills, not React Native.
Contact details and education are always printed as written. Employers, titles and dates are kept too, but each role's bullets and the whole skills list are chosen per job.

```json
{
  "name": "John Doe",
  "headline": "Full Stack Engineer",
  "contact": {
    "phone": "+1 555 0100",
    "email": "example@email.com",
    "links": [{ "label": "github.com/john", "url": "https://github.com/john" }]
  },
  "address": "Cairo, Egypt",
  "summary": "Two or three sentences.",
  "experience": [
    {
      "title": "Full Stack Engineer",
      "company": "Acme",
      "workMode": "Remote",
      "location": "NY, United States",
      "startDate": "Aug 2025",
      "endDate": "Present",
      "bullets": ["Built ..."]
    }
  ],
  "technicalSkills": [
    { "category": "Languages", "items": ["TypeScript", "C#"] }
  ],
  "education": [
    {
      "institution": "Ain Shams University",
      "faculty": "Faculty of Engineering",
      "degree": "Bachelor of Science in Computer Systems Engineering",
      "startDate": "Sep 2018",
      "endDate": "Jul 2023",
      "details": []
    }
  ]
}
```

Write plain text: `&`, `%`, `#`, `C#` and curly quotes are escaped for LaTeX automatically.
A missing or mistyped field stops the run with a message naming it.

## The templates

1. `input/resume.tex` and `input/cover-letter.tex` are ordinary LaTeX with placeholders in double braces:

- `NAME`, `HEADLINE`, `LINKS`, `CONTACT` (both)
- `SUMMARY`, `EXPERIENCE`, `SKILLS`, `EDUCATION` (resume)
- `RECIPIENT`, `GREETING`, `BODY`, `CLOSING` (cover letter)

2. A section between `%% BEGIN SUMMARY` and `%% END SUMMARY` lines (likewise for the other sections) is left out when it's empty. The resume's look is set by four macros in its preamble:

- `\resumeEntry{left}{dates}`, the `resumeBullets` list, `\resumeEntryGap` and `\resumeSkill{category}{items}`
- Change those, fonts or margins freely.

## input/config.json (optional)

Settings that override the defaults in `src/app/config.ts`. Leave out any key you don't need, or skip the file entirely. For example:

```json
{
  "provider": "openai",
  "effort": "high",
  "maxAttempts": 4,
  "instructions": ["Always mention I'm open to relocation"],
  "coverLetterInstructions": ["Mention I can start in January"]
}
```

Other keys: `name` (overrides `resume.json`), `models`, `onePage`, `coverLetter`, `maxVerbatimShare`, `templateFolder`, `jobDescriptionFile`, `outputFolder`.

`npm test` runs the tests (no API key needed); `npm run typecheck` type-checks the source.
