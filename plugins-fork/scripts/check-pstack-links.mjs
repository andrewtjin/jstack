#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PSTACK = join(ROOT, "pstack");
const LINK = /\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === ".DS_Store") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function prose(text) {
  return text
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, "")
    .replace(/`[^`\n]*`/g, "");
}

const docs = walk(PSTACK).filter((path) => path.endsWith(".md"));
const broken = [];
let checked = 0;
for (const doc of docs) {
  for (const [, href] of prose(readFileSync(doc, "utf8")).matchAll(LINK)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#")) continue;
    const target = decodeURIComponent(href.replace(/[#?].*$/, ""));
    checked++;
    if (!existsSync(join(dirname(doc), target))) {
      broken.push(`${relative(ROOT, doc).replaceAll("\\", "/")} links to ${href}, which does not exist`);
    }
  }
}
for (const line of broken) console.log(`FAIL ${line}`);
console.log(`${docs.length} markdown files, ${checked} relative links, ${broken.length} broken`);
if (broken.length > 0) process.exit(1);
