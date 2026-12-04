#!/usr/bin/env node
// Інструмент self-hosting шрифтів: завантажує .woff2 з Google Fonts у vade/assets/fonts/
// та генерує локальний vade/fonts.css для повної відмови від зовнішніх запитів шрифтів.
// Запуск власником поза sandbox: node scripts/fetch-fonts.mjs

import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=Unbounded:wght@600;700;800&display=swap";

// Сучасний User-Agent потрібен, щоб Google Fonts віддав @font-face у форматі woff2
const WOFF2_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ALLOWED_FONT_HOST = "https://fonts.gstatic.com/";

/**
 * Повертає стабільне безпечне ім'я файлу .woff2 для конкретного блоку @font-face.
 */
function buildFontFilename(blockText, url, index) {
  const famMatch = blockText.match(/font-family:\s*['"]?([^;'"]+)['"]?/i);
  const weightMatch = blockText.match(/font-weight:\s*(\d+)/i);
  const family = (famMatch?.[1] || "font").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const weight = weightMatch?.[1] || "400";
  const shortHash = createHash("sha256").update(url).digest("hex").slice(0, 8);
  return `${family}-${weight}-${index + 1}-${shortHash}.woff2`;
}

/**
 * Розбирає CSS із Google Fonts, завантажує кожен .woff2 і повертає локалізований CSS.
 */
export async function fetchAndLocalizeFonts({
  outDir = resolve(process.cwd(), "vade/assets/fonts"),
  cssPath = resolve(process.cwd(), "vade/fonts.css"),
  dryRun = false,
} = {}) {
  const res = await fetch(GOOGLE_FONTS_URL, {
    headers: { "User-Agent": WOFF2_UA, Accept: "text/css,*/*;q=0.1" },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google Fonts CSS: HTTP ${res.status}`);
  }
  const css = await res.text();

  const blockRe = /@font-face\s*\{[\s\S]*?\}/g;
  const urlRe = /url\((['"]?)(https:\/\/[^)'"]+)\1\)/g;
  const blocks = css.match(blockRe);
  if (!blocks || !blocks.length) {
    throw new Error("No @font-face rules returned by Google Fonts");
  }

  if (!dryRun) {
    await mkdir(outDir, { recursive: true });
  }

  const downloaded = new Map();
  const localizedBlocks = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const urls = [];
    let match;
    urlRe.lastIndex = 0;
    while ((match = urlRe.exec(block)) !== null) {
      urls.push(match[2]);
    }

    let nextBlock = block;
    for (const fontUrl of urls) {
      if (!fontUrl.startsWith(ALLOWED_FONT_HOST)) {
        throw new Error(`Unexpected font host in URL: ${fontUrl}`);
      }
      let filename = downloaded.get(fontUrl);
      if (!filename) {
        filename = buildFontFilename(block, fontUrl, downloaded.size);
        if (!dryRun) {
          const fontRes = await fetch(fontUrl);
          if (!fontRes.ok) {
            throw new Error(`Failed to download font ${fontUrl}: HTTP ${fontRes.status}`);
          }
          const buf = Buffer.from(await fontRes.arrayBuffer());
          await writeFile(join(outDir, filename), buf);
        }
        downloaded.set(fontUrl, filename);
      }
      nextBlock = nextBlock.split(fontUrl).join(`assets/fonts/${filename}`);
    }
    localizedBlocks.push(nextBlock);
  }

  const headerComment =
    "/* Локальні шрифти VADE (згенеровано scripts/fetch-fonts.mjs). */\n";
  const outputCss = headerComment + localizedBlocks.join("\n\n") + "\n";

  if (!dryRun) {
    await writeFile(cssPath, outputCss, "utf8");
  }

  return { fileCount: downloaded.size, cssPath, outDir };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const result = await fetchAndLocalizeFonts({ dryRun });
  console.log(
    `[OK] ${dryRun ? "Dry run:" : "Saved"} ${result.fileCount} .woff2 file(s) -> ${result.outDir}, CSS -> ${result.cssPath}`
  );
  console.log("Tip: you can replace the Google Fonts <link> in index.html & tv.html with <link rel=\"stylesheet\" href=\"fonts.css\">.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[FAIL] ${err.message}`);
    process.exit(1);
  });
}
