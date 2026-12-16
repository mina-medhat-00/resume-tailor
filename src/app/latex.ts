import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export class LatexError extends Error {
  readonly log: string;
  constructor(message: string, log = "") {
    super(message);
    this.name = "LatexError";
    this.log = log;
  }
}

function which(cmd: string): string | null {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const full = path.join(dir, cmd);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      // not in this PATH entry; keep looking
    }
  }
  return null;
}

function findEngine(): { name: string; bin: string } {
  for (const name of ["latexmk", "pdflatex", "tectonic"]) {
    const bin = which(name);
    if (bin) return { name, bin };
  }
  throw new LatexError(
    "No LaTeX engine found. Install TeX Live (latexmk/pdflatex) or tectonic.",
  );
}

function errorExcerpt(log: string, limit = 40): string {
  const lines = log.split("\n");
  const picked: string[] = [];
  lines.forEach((line, i) => {
    if (line.startsWith("!") || line.includes("Error"))
      picked.push(...lines.slice(i, i + 4));
  });
  return (picked.length ? picked : lines.slice(-limit))
    .slice(0, limit)
    .join("\n");
}

function countPdfPages(pdfPath: string): number {
  const data = fs.readFileSync(pdfPath, "latin1");
  return data.match(/\/Type\s*\/Page[^s]/g)?.length ?? 1;
}

export function compilePdf(
  texPath: string,
  buildDir: string,
): { pdf: string; pages: number; missing: string[] } {
  fs.mkdirSync(buildDir, { recursive: true });
  const { name, bin } = findEngine();
  const tex = path.resolve(texPath);
  const stem = path.basename(tex, ".tex");

  const args =
    name === "latexmk"
      ? [
          "-pdf",
          "-interaction=nonstopmode",
          "-halt-on-error",
          `-outdir=${buildDir}`,
          tex,
        ]
      : name === "pdflatex"
        ? [
            "-interaction=nonstopmode",
            "-halt-on-error",
            `-output-directory=${buildDir}`,
            tex,
          ]
        : ["--keep-logs", "--outdir", buildDir, tex];

  const proc = spawnSync(bin, args, {
    cwd: path.dirname(tex),
    encoding: "utf8",
    timeout: 180_000,
  });
  if (proc.error)
    throw new LatexError(`${name} could not run: ${proc.error.message}`);

  const logPath = path.join(buildDir, `${stem}.log`);
  const log =
    (fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8") : "") ||
    `${proc.stdout}${proc.stderr}`;
  const pdf = path.join(buildDir, `${stem}.pdf`);
  if (proc.status !== 0 || !fs.existsSync(pdf)) {
    throw new LatexError(
      `${name} failed to compile ${path.basename(tex)}.`,
      errorExcerpt(log),
    );
  }

  const written = [...log.matchAll(/Output written on .*?\((\d+) pages?/g)].at(
    -1,
  );
  // Characters the font has no glyph for, which the engine silently drops.
  const missing = [
    ...new Set(
      [...log.matchAll(/Missing character: There is no (\S+)/g)].map(
        (m) => m[1]!,
      ),
    ),
  ];
  return {
    pdf,
    pages: written ? Number(written[1]) : countPdfPages(pdf),
    missing,
  };
}
