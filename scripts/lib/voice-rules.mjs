import fs from 'node:fs';
import path from 'node:path';

export const RULES_FILE = new URL('../data/voice-rules.json', import.meta.url);
export const DEFAULT_SCOPE = ['src/content/docs/**/*.{md,mdx}'];

const RULE_KEYS = new Set(['id', 'category', 'description', 'pattern', 'flags', 'severity', 'scope', 'allow', 'examples', 'limit', 'addedFrom']);
const REQUIRED = ['id', 'category', 'description', 'pattern', 'severity'];
const SEVERITIES = new Set(['block', 'warn']);

const isText = (value) => typeof value === 'string' && value !== '';
const isTextList = (value) => Array.isArray(value) && value.every(isText);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isShape = (value, checks) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.entries(value).every(([key, item]) => Object.hasOwn(checks, key) && checks[key](item));

const SHAPES = {
  scope: isTextList,
  allow: (value) => isShape(value, { files: isTextList, quotes: isTextList }),
  examples: (value) => isShape(value, { bad: isText, good: isText }),
  limit: (value) => isShape(value, { perPage: isCount }) && Object.hasOwn(value, 'perPage'),
  addedFrom: isText,
};
const SHAPE_HINTS = { scope: 'an array of globs', allow: '{ files?, quotes? }', examples: '{ bad?, good? }', limit: '{ perPage: n }', addedFrom: 'a string' };

const checkPattern = (rule, fail) => {
  if (/[gy]/.test(rule.flags ?? '')) fail('flags must not include g or y');
  try { new RegExp(rule.pattern, rule.flags); }
  catch (error) { fail(`bad pattern: ${error.message}`); }
};

const validateRule = (rule, seen) => {
  const fail = (problem) => { throw new Error(`voice rule ${JSON.stringify(rule?.id)}: ${problem}`); };
  if (rule === null || typeof rule !== 'object' || Array.isArray(rule)) fail('must be an object');
  const unknown = Object.keys(rule).find((key) => !RULE_KEYS.has(key));
  if (unknown) fail(`unknown key "${unknown}"`);
  const missing = REQUIRED.find((key) => !isText(rule[key]));
  if (missing) fail(`missing ${missing}`);
  if (seen.has(rule.id)) fail('duplicate id');
  seen.add(rule.id);
  if (!SEVERITIES.has(rule.severity)) fail(`unknown severity "${rule.severity}"`);
  checkPattern(rule, fail);
  const bad = Object.keys(SHAPES).find((key) => rule[key] !== undefined && !SHAPES[key](rule[key]));
  if (bad) fail(`${bad} must be ${SHAPE_HINTS[bad]}`);
};

export const validateRules = (rules) => {
  if (!Array.isArray(rules)) throw new Error('voice rules: expected an array of rules');
  const seen = new Set();
  for (const rule of rules) validateRule(rule, seen);
  return rules;
};

export const loadRules = (file = RULES_FILE, readFile = fs.readFileSync) => validateRules(JSON.parse(readFile(file, 'utf8')).rules);

export const inScope = (file, globs) => globs.some((glob) => path.matchesGlob(file, glob));

// The prose the gate reads: every line except fenced code. Frontmatter, imports and tags are read as they are.
export const proseLines = (text) => {
  let inCode = false;
  return text.split('\n').flatMap((line, index) => {
    if (line.trim().startsWith('```')) {
      inCode = !inCode;
      return [];
    }
    return inCode ? [] : [{ line, number: index + 1 }];
  });
};

const applies = (rule, file) => inScope(file, rule.scope ?? DEFAULT_SCOPE) && !inScope(file, rule.allow?.files ?? []);
const allowedLine = (rule, line) => (rule.allow?.quotes ?? []).some((quote) => line.includes(quote));

const ruleFindings = (rule, lines, file) => {
  const regex = new RegExp(rule.pattern, `${rule.flags ?? ''}g`);
  const hits = lines.filter(({ line }) => !allowedLine(rule, line)).flatMap(({ line, number }) => {
    const matches = [...line.matchAll(regex)];
    return (rule.limit ? matches : matches.slice(0, 1)).map((match) => ({
      file, line: number, match: match[0], id: rule.id, trope: rule.description, category: rule.category, severity: rule.severity, context: line.trim(),
    }));
  });
  if (!rule.limit) return hits;
  if (hits.length <= rule.limit.perPage) return [];
  return hits.map((hit) => ({ ...hit, trope: `${hit.trope} (${hits.length} on this page, limit ${rule.limit.perPage})` }));
};

// Findings come back in line order, then rule order, as the gate has always reported them.
export const auditText = (text, rules, { file }) => {
  const lines = proseLines(text);
  return rules.filter((rule) => applies(rule, file)).flatMap((rule) => ruleFindings(rule, lines, file)).sort((a, b) => a.line - b.line);
};

const formatFinding = (finding) => [`  - ${finding.file}:${finding.line} [${finding.category}] ${finding.trope}: "${finding.match}"`, `    Context: ${finding.context}`];

export const formatReport = (findings, { pages, rules }) => {
  const warnings = findings.filter((finding) => finding.severity === 'warn');
  const blocking = findings.filter((finding) => finding.severity !== 'warn');
  const err = warnings.length ? [`\nAnti-Slop Audit warnings (${warnings.length}, not failing):`, ...warnings.flatMap(formatFinding)] : [];
  if (blocking.length) return { code: 1, out: [], err: [...err, `\nAnti-Slop Audit failed with ${blocking.length} finding(s):`, ...blocking.flatMap(formatFinding)] };
  const tail = warnings.length ? ` ${warnings.length} warning(s).` : '';
  return { code: 0, out: [`Anti-Slop Audit: ${pages} markdown pages checked across ${rules} trope rules. 0 slop findings.${tail}`], err };
};

// One line per rule: blocking rules in file order, then warnings by hits, most first.
export const formatSummary = (findings, rules) => {
  const rows = rules.map(({ id, severity }) => {
    const hits = findings.filter((finding) => finding.id === id);
    return { id, severity, hits: hits.length, pages: new Set(hits.map((hit) => hit.file)).size };
  });
  const warnings = rows.filter((row) => row.severity === 'warn').sort((a, b) => b.hits - a.hits || a.id.localeCompare(b.id));
  const sorted = [...rows.filter((row) => row.severity !== 'warn'), ...warnings];
  const width = Math.max('id'.length, ...sorted.map((row) => row.id.length));
  const line = (id, severity, hits, pages) => `${id.padEnd(width)}  ${severity.padEnd(8)}  ${String(hits).padStart(4)}  ${String(pages).padStart(5)}`;
  return [line('id', 'severity', 'hits', 'pages'), ...sorted.map((row) => line(row.id, row.severity, row.hits, row.pages))];
};
