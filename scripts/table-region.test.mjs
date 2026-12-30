import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdownToHtml } from 'satteri';
import { tableRegionPlugin } from './rehype/table-region.mjs';

const regionName = (markdown) => {
  const { html } = markdownToHtml(markdown, { hastPlugins: [tableRegionPlugin] });
  return html.match(/role="region" aria-label="([^"]*)"/)[1];
};

test('a table is named after its first header', () => {
  assert.equal(regionName('| Case | Notes |\n| --- | --- |\n| 1 | Tidy |\n'), 'Table: Case');
});

test('an empty first header is skipped for the first header with text', () => {
  assert.equal(regionName('| | Chat assistant | Agent |\n| --- | --- | --- |\n| You give it | A question | A goal |\n'), 'Table: Chat assistant');
});

test('a caption names the table before any header', () => {
  const html = '<table><caption>Run log</caption><thead><tr><th>Run</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>\n';
  const { html: out } = markdownToHtml(html, { hastPlugins: [tableRegionPlugin], features: { rawHtml: true } });
  assert.match(out, /aria-label="Table: Run log"/);
});
