// Run with Node before publishing the site.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL("./docs/" + file, import.meta.url), "utf8");
const en = read("index.html");
const es = read("es/index.html");
const root = en.match(/rel="canonical" href="([^"]+)"/)[1];
for (const [lang, html, url] of [["en", en, root], ["es", es, root + "es/"]]) {
  for (const token of [
    '<html lang="' + lang + '"',
    'rel="canonical" href="' + url + '"',
    'property="og:url" content="' + url + '"',
    'hreflang="en" href="' + root + '"',
    'hreflang="es" href="' + root + 'es/"',
    'hreflang="x-default" href="' + root + '"',
    'data-language="en"', 'data-language="es"',
  ]) assert.ok(html.includes(token), lang + " missing " + token);
  assert.match(html, /name="description" content="[^"]+"/);
}
assert.notEqual(en.match(/name="description" content="([^"]+)/)[1],
                es.match(/name="description" content="([^"]+)/)[1]);
const structure = html => html.split(/<body\b/)[1].replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "")
  .match(/<\w+|\b(?:alt|aria-label|placeholder|title)="/g);
assert.deepEqual(structure(es), structure(en), "Check both translations and accessible labels");
