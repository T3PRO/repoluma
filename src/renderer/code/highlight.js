// Syntax highlighting for the code viewer, diffs and blame: highlight.js core with the common languages.
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import python from 'highlight.js/lib/languages/python';
import java from 'highlight.js/lib/languages/java';
import kotlin from 'highlight.js/lib/languages/kotlin';
import scala from 'highlight.js/lib/languages/scala';
import groovy from 'highlight.js/lib/languages/groovy';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import fsharp from 'highlight.js/lib/languages/fsharp';
import php from 'highlight.js/lib/languages/php';
import ruby from 'highlight.js/lib/languages/ruby';
import swift from 'highlight.js/lib/languages/swift';
import objectivec from 'highlight.js/lib/languages/objectivec';
import dart from 'highlight.js/lib/languages/dart';
import lua from 'highlight.js/lib/languages/lua';
import r from 'highlight.js/lib/languages/r';
import perl from 'highlight.js/lib/languages/perl';
import haskell from 'highlight.js/lib/languages/haskell';
import elixir from 'highlight.js/lib/languages/elixir';
import erlang from 'highlight.js/lib/languages/erlang';
import clojure from 'highlight.js/lib/languages/clojure';
import elm from 'highlight.js/lib/languages/elm';
import julia from 'highlight.js/lib/languages/julia';
import bash from 'highlight.js/lib/languages/bash';
import powershell from 'highlight.js/lib/languages/powershell';
import dos from 'highlight.js/lib/languages/dos';
import sql from 'highlight.js/lib/languages/sql';
import graphql from 'highlight.js/lib/languages/graphql';
import protobuf from 'highlight.js/lib/languages/protobuf';
import ini from 'highlight.js/lib/languages/ini';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import scss from 'highlight.js/lib/languages/scss';
import less from 'highlight.js/lib/languages/less';
import stylus from 'highlight.js/lib/languages/stylus';
import markdown from 'highlight.js/lib/languages/markdown';
import plaintext from 'highlight.js/lib/languages/plaintext';
import json from 'highlight.js/lib/languages/json';
import yaml from 'highlight.js/lib/languages/yaml';
import properties from 'highlight.js/lib/languages/properties';
import makefile from 'highlight.js/lib/languages/makefile';
import cmake from 'highlight.js/lib/languages/cmake';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nix from 'highlight.js/lib/languages/nix';
import latex from 'highlight.js/lib/languages/latex';
import asciidoc from 'highlight.js/lib/languages/asciidoc';
import nim from 'highlight.js/lib/languages/nim';
import { esc } from '../model.js';

const LANGS = { javascript, typescript, python, java, kotlin, scala, groovy, go, rust, c, cpp, csharp, fsharp, php, ruby, swift, objectivec, dart, lua, r, perl,
  haskell, elixir, erlang, clojure, elm, julia, bash, powershell, dos, sql, graphql, protobuf, ini, xml, css, scss, less, stylus, markdown, plaintext, json, yaml,
  properties, makefile, cmake, dockerfile, nix, latex, asciidoc, nim };
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def);

const MAX_HIGHLIGHT = 400 * 1024;

// highlight.js output split into lines; spans that cross a line break are closed and reopened.
function splitLines(html) {
  const lines = [];
  let line = '';
  const stack = [];
  for (const m of html.matchAll(/(<span[^>]*>)|(<\/span>)|(\n)|([^<\n]+)/g)) {
    if (m[1]) { stack.push(m[1]); line += m[1]; }
    else if (m[2]) { stack.pop(); line += m[2]; }
    else if (m[3]) { lines.push(line + '</span>'.repeat(stack.length)); line = stack.join(''); }
    else line += m[4];
  }
  lines.push(line + '</span>'.repeat(stack.length));
  return lines;
}

// Text → array of HTML lines. Unknown languages and very large files are escaped only.
export function highlightLines(text, lang) {
  const known = lang && hljs.getLanguage(lang);
  if (!known || text.length > MAX_HIGHLIGHT) return text.split('\n').map(esc);
  try {
    return splitLines(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value);
  } catch {
    return text.split('\n').map(esc);
  }
}

// One line on its own (diff rows), where neighbouring context is not available.
export function highlightLine(text, lang) {
  if (!lang || !hljs.getLanguage(lang)) return esc(text);
  try { return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value; } catch { return esc(text); }
}
