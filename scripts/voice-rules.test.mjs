import assert from 'node:assert/strict';
import test from 'node:test';
import { auditText, formatReport, formatSummary, loadRules, validateRules } from './lib/voice-rules.mjs';

const PAGE = 'src/content/docs/method/page.mdx';
const NOTE = 'src/content/notes/note.md';
const rule = (overrides = {}) => ({
  id: 'delve', category: 'AI Vocabulary', description: "AI tell word 'delve'", pattern: '\\bdelv(e|es|ed|ing)\\b', flags: 'i', severity: 'block', ...overrides,
});
const lines = (findings) => findings.map((finding) => finding.line);

test('a block finding fails the gate', () => {
  const findings = auditText('Intro.\nWe delve into hooks.', [rule()], { file: PAGE });
  assert.deepEqual(lines(findings), [2]);
  assert.equal(findings[0].severity, 'block');
  const report = formatReport(findings, { pages: 1, rules: 1 });
  assert.equal(report.code, 1);
  assert.ok(report.err.includes('\nAnti-Slop Audit failed with 1 finding(s):'));
  assert.ok(report.err.includes(`  - ${PAGE}:2 [AI Vocabulary] AI tell word 'delve': "delve"`));
});

test('a warn finding is reported but does not fail the gate', () => {
  const findings = auditText('We delve into hooks.', [rule({ severity: 'warn' })], { file: PAGE });
  const report = formatReport(findings, { pages: 1, rules: 1 });
  assert.equal(report.code, 0);
  assert.ok(report.err.includes('\nAnti-Slop Audit warnings (1, not failing):'));
  assert.deepEqual(report.out, ['Anti-Slop Audit: 1 markdown pages checked across 1 trope rules. 0 slop findings. 1 warning(s).']);
});

test('a clean run prints the summary line unchanged', () => {
  assert.deepEqual(formatReport([], { pages: 107, rules: 33 }), {
    code: 0, out: ['Anti-Slop Audit: 107 markdown pages checked across 33 trope rules. 0 slop findings.'], err: [],
  });
});

test('the summary prints one line per rule, blocks first, then warnings by hits', () => {
  const rules = [
    rule(),
    rule({ id: 'robust', pattern: '\\brobust\\b', severity: 'warn' }),
    rule({ id: 'quietly', pattern: '\\bquietly\\b', severity: 'warn' }),
    rule({ id: 'tapestry', pattern: '\\btapestry\\b', severity: 'warn' }),
  ];
  const findings = [
    ...auditText('Quietly robust.\nQuietly.', rules, { file: PAGE }),
    ...auditText('Quietly.', rules, { file: 'src/content/docs/other.mdx' }),
  ];
  assert.deepEqual(formatSummary(findings, rules), [
    'id        severity  hits  pages',
    'delve     block        0      0',
    'quietly   warn         3      2',
    'robust    warn         1      1',
    'tapestry  warn         0      0',
  ]);
});

test('the summary counts a finding only under its own rule id', () => {
  const findings = [{ id: 'bold-first-list', file: PAGE, severity: 'block' }];
  assert.deepEqual(formatSummary(findings, [rule(), { id: 'bold-first-list', severity: 'block' }]).slice(1), [
    'delve            block        0      0',
    'bold-first-list  block        1      1',
  ]);
});

test('fenced code is skipped and frontmatter is still read', () => {
  const text = '---\ntitle: Delve\n---\n```\ndelve\n```\nText.';
  assert.deepEqual(lines(auditText(text, [rule()], { file: PAGE })), [2]);
});

test('a limit fails only when a page goes over it, and counts every match on a line', () => {
  const limited = rule({ limit: { perPage: 2 } });
  assert.deepEqual(auditText('Delve.\nDelve.', [limited], { file: PAGE }), []);
  const findings = auditText('Delve and delve.\nDelve.', [limited], { file: PAGE });
  assert.deepEqual(lines(findings), [1, 1, 2]);
  assert.match(findings[0].trope, /\(3 on this page, limit 2\)$/);
});

test('an allowed quote passes its line only', () => {
  const allowed = rule({ allow: { quotes: ['delve into the archive'] } });
  assert.deepEqual(lines(auditText('We delve into the archive.\nWe delve again.', [allowed], { file: PAGE })), [2]);
});

test('an allowed file glob skips the rule on that page only', () => {
  const allowed = rule({ allow: { files: ['src/content/docs/**/*glossary*'] } });
  assert.deepEqual(auditText('Delve.', [allowed], { file: 'src/content/docs/glossary.mdx' }), []);
  assert.deepEqual(lines(auditText('Delve.', [allowed], { file: PAGE })), [1]);
});

test('scope defaults to docs pages and can name other content', () => {
  assert.deepEqual(auditText('Delve.', [rule()], { file: NOTE }), []);
  const notesOnly = rule({ scope: ['src/content/notes/**/*.md'] });
  assert.deepEqual(lines(auditText('Delve.', [notesOnly], { file: NOTE })), [1]);
  assert.deepEqual(auditText('Delve.', [notesOnly], { file: PAGE }), []);
});

const INVALID = [
  ['a bad regex', [rule({ pattern: '(' })], /bad pattern/],
  ['a global flag', [rule({ flags: 'gi' })], /must not include g or y/],
  ['an unknown severity', [rule({ severity: 'error' })], /unknown severity "error"/],
  ['a duplicate id', [rule(), rule()], /"delve": duplicate id/],
  ['an unknown key', [rule({ regex: 'x' })], /unknown key "regex"/],
  ['a missing description', [rule({ description: '' })], /missing description/],
  ['a scope that is not a list', [rule({ scope: 'src/**' })], /scope must be/],
  ['an unknown allow key', [rule({ allow: { lines: ['x'] } })], /allow must be/],
  ['a limit without perPage', [rule({ limit: {} })], /limit must be/],
  ['a negative limit', [rule({ limit: { perPage: -1 } })], /limit must be/],
  ['examples that are not text', [rule({ examples: { bad: 1 } })], /examples must be/],
  ['a rule that is not an object', [null], /must be an object/],
];

for (const [name, rules, message] of INVALID) {
  test(`validateRules rejects ${name}`, () => assert.throws(() => validateRules(rules), message));
}

test('loadRules rejects a file without a rules array', () => {
  assert.throws(() => loadRules('voice-rules.json', () => '{}'), /expected an array of rules/);
});

test('loadRules reads the rules path it is given', () => {
  const read = (file) => (file === 'custom.json' ? JSON.stringify({ rules: [rule()] }) : '');
  assert.deepEqual(loadRules('custom.json', read), [rule()]);
});

const RULES = loadRules();
for (const voiceRule of RULES.filter((item) => item.examples)) {
  test(`${voiceRule.id}: the bad example matches and the good example does not`, () => {
    const inDocs = { ...voiceRule, scope: undefined };
    const overLimit = (voiceRule.limit?.perPage ?? 0) + 1;
    const bad = Array(overLimit).fill(voiceRule.examples.bad).join('\n');
    if (voiceRule.examples.bad) assert.equal(auditText(bad, [inDocs], { file: PAGE }).length, overLimit);
    if (voiceRule.examples.good) assert.deepEqual(auditText(voiceRule.examples.good, [inDocs], { file: PAGE }), []);
  });
}

test('the rules file has examples to test', () => {
  assert.ok(RULES.some((item) => item.examples));
});
