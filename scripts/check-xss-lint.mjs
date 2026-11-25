#!/usr/bin/env node
// Статичний XSS-лінтер для фронтенду та Pages Functions (Phase 2 / CI).
// Перевіряє:
//   - відсутність eval(, new Function(, document.write(
//   - відсутність inline style="..." у HTML та JS-шаблонах
//   - відсутність inline event handlers (onload=, onclick=, onerror= та ін. on*= у HTML)
//   - відсутність href="${...}" без safeHref/esc у vade/app.js та vade/tv.js
//   - відсутність посилань на cdnjs

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();

function collectFiles() {
  const files = [];
  const vadeDir = resolve(ROOT, "vade");
  if (existsSync(vadeDir)) {
    for (const entry of readdirSync(vadeDir)) {
      const full = join(vadeDir, entry);
      if (statSync(full).isFile() && /\.(?:js|html)$/i.test(entry)) {
        files.push(full);
      }
    }
  }

  const walkJs = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walkJs(full);
      } else if (st.isFile() && /\.js$/i.test(entry)) {
        files.push(full);
      }
    }
  };
  walkJs(resolve(ROOT, "functions"));

  return files.sort();
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function extractInterpolations(value) {
  const exprs = [];
  let idx = 0;
  while ((idx = value.indexOf("${", idx)) !== -1) {
    let depth = 1;
    let i = idx + 2;
    while (i < value.length && depth > 0) {
      const ch = value[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      i += 1;
    }
    exprs.push(value.slice(idx + 2, depth === 0 ? i - 1 : i));
    idx = i;
  }
  return exprs;
}

/**
 * Перевіряє вміст одного файлу на небезпечні XSS-патерни. Повертає масив помилок.
 */
export function lintFileContent(relPath, content) {
  const issues = [];
  const normRel = relPath.replace(/\\/g, "/");
  const isHtml = /\.html$/i.test(normRel);
  const checkHrefSanitization = normRel === "vade/app.js" || normRel === "vade/tv.js";

  const addIssue = (rule, index, detail) => {
    issues.push({
      file: normRel,
      line: lineNumberAt(content, index),
      rule,
      detail,
    });
  };

  // 1. Заборонені динамічні sink-конструкції
  const sinkChecks = [
    { rule: "no-eval", re: /\beval\s*\(/g, msg: "Forbidden eval( call" },
    { rule: "no-new-function", re: /\bnew\s+Function\s*\(/g, msg: "Forbidden new Function( call" },
    { rule: "no-document-write", re: /\bdocument\.write\s*\(/g, msg: "Forbidden document.write( call" },
  ];
  for (const chk of sinkChecks) {
    chk.re.lastIndex = 0;
    let m;
    while ((m = chk.re.exec(content)) !== null) {
      addIssue(chk.rule, m.index, chk.msg);
    }
  }

  // 2. Заборона inline style="..." у HTML та JS-шаблонах
  const inlineStyleRe = /(?<![a-zA-Z0-9_.-])style\s*=\s*["'`]/gi;
  let m;
  while ((m = inlineStyleRe.exec(content)) !== null) {
    addIssue("no-inline-style", m.index, "Forbidden inline style= attribute");
  }
  const setAttrStyleRe = /\.setAttribute\s*\(\s*["']style["']/gi;
  while ((m = setAttrStyleRe.exec(content)) !== null) {
    addIssue("no-inline-style", m.index, "Forbidden setAttribute('style', ...)");
  }

  // 3. Заборона inline event handlers (onload=, onclick=, onerror= та інших on*=) у HTML
  if (isHtml) {
    const inlineEventRe = /<[a-zA-Z][^>]*\s+(on(?:load|click|error|[a-z]+)\s*=)/gi;
    while ((m = inlineEventRe.exec(content)) !== null) {
      addIssue("no-inline-event", m.index, `Forbidden inline HTML event handler (${m[1]})`);
    }
  }

  // 4. Заборона href="${...}" без safeHref/esc у vade/app.js і vade/tv.js
  if (checkHrefSanitization) {
    const hrefAttrRe = /\bhref\s*=\s*(["'])([^"']*)\1/g;
    while ((m = hrefAttrRe.exec(content)) !== null) {
      const attrVal = m[2];
      if (!attrVal.includes("${")) continue;
      // Дозволяємо внутрішній SVG-спрайт <use href="#i-${name}">
      const prefix = content.slice(Math.max(0, m.index - 40), m.index);
      if (/<use\b[^>]*$/i.test(prefix) && /^#i-\$\{[^}]+\}$/.test(attrVal)) {
        continue;
      }
      const exprs = extractInterpolations(attrVal);
      for (const expr of exprs) {
        if (!/\b(?:safeHref|esc)\s*\(/.test(expr)) {
          addIssue(
            "unsafe-href",
            m.index,
            `Dynamic href interpolation without safeHref/esc: \${${expr}}`
          );
        }
      }
    }
  }

  // 5. Заборона посилань на cdnjs
  const cdnjsRe = /cdnjs/gi;
  while ((m = cdnjsRe.exec(content)) !== null) {
    addIssue("no-cdnjs", m.index, "Forbidden cdnjs reference");
  }

  return issues;
}

export function runXssLint(rootDir = ROOT) {
  const prevCwd = process.cwd();
  if (rootDir !== prevCwd) process.chdir(rootDir);
  try {
    const files = collectFiles();
    const issues = [];
    for (const fullPath of files) {
      const relPath = relative(rootDir, fullPath);
      const content = readFileSync(fullPath, "utf8");
      issues.push(...lintFileContent(relPath, content));
    }
    return { filesScanned: files.length, issues };
  } finally {
    if (rootDir !== prevCwd) process.chdir(prevCwd);
  }
}

function main() {
  const { filesScanned, issues } = runXssLint(ROOT);
  if (issues.length > 0) {
    console.error(`[FAIL] XSS lint found ${issues.length} issue(s) across ${filesScanned} file(s):`);
    for (const issue of issues) {
      console.error(`  - ${issue.file}:${issue.line} [${issue.rule}] ${issue.detail}`);
    }
    process.exit(1);
  }

  console.log(`[OK] XSS lint passed (${filesScanned} file(s) clean).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
