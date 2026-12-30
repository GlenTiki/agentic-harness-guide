import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SCOPE, auditText, formatReport, inScope, loadRules, proseLines } from './lib/voice-rules.mjs';

const CONTENT_DIR = 'src/content';
const DOCS_DIR = 'src/content/docs';
const TEXT_EXTS = new Set(['.md', '.mdx']);

const rules = loadRules();

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(fullPath);
    return TEXT_EXTS.has(path.extname(entry.name)) ? [fullPath] : [];
  });
}

// A structural check, not a voice rule: it counts list items, so it stays in code.
function boldFirstListFindings(text, file) {
  let boldFirstCount = 0;
  let consecutiveListCount = 0;

  for (const { line } of proseLines(text)) {
    const trimmed = line.trim();
    if (/^(\d+\.|\-|\*)\s+\*\*[^*]+\*\*:/.test(trimmed)) {
      boldFirstCount++;
      consecutiveListCount++;
    } else if (trimmed.startsWith('-') || trimmed.startsWith('*') || /^\d+\./.test(trimmed)) {
      consecutiveListCount++;
    } else if (trimmed !== '') {
      consecutiveListCount = 0;
    }
  }

  if (!(boldFirstCount >= 5 && boldFirstCount === consecutiveListCount && consecutiveListCount >= 5)) return [];
  return [{
    file,
    line: 1,
    match: `${boldFirstCount} bold-first bullets`,
    trope: "Excessive bold-first listicle formatting (5+ items starting with '**Term**: ')",
    category: 'Formatting Tells',
    severity: 'block',
    context: `Found ${boldFirstCount} consecutive bold-first items`,
  }];
}

function checkFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  const listFindings = inScope(file, DEFAULT_SCOPE) ? boldFirstListFindings(text, file) : [];
  return [...auditText(text, rules, { file }), ...listFindings].map((finding) => ({ ...finding, file: path.relative(DOCS_DIR, finding.file) }));
}

const scopes = [...DEFAULT_SCOPE, ...rules.flatMap((rule) => rule.scope ?? [])];
const pages = walk(CONTENT_DIR).filter((file) => inScope(file, scopes));
const report = formatReport(pages.flatMap(checkFile), { pages: pages.length, rules: rules.length });

for (const line of report.err) console.error(line);
for (const line of report.out) console.log(line);
process.exit(report.code);
