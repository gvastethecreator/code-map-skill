// Run with Node before publishing: every page at the old address leads to the new site.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const home = "https://code-map.gvaste.dev/";
for (const [file, lang, url] of [["index.html", "en", home], ["404.html", "en", home], ["es/index.html", "es", home + "es/"]]) {
  const html = readFileSync(new URL("./docs/" + file, import.meta.url), "utf8");
  for (const token of [
    '<html lang="' + lang + '"',
    'http-equiv="refresh" content="0; url=' + url + '"',
    'rel="canonical" href="' + url + '"',
    'property="og:url" content="' + url + '"',
    '<a href="' + url + '"',
  ]) assert.ok(html.includes(token), file + " missing " + token);
}
