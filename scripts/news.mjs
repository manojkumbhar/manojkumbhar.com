import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { repoRoot } from './content.mjs';

const DATE_FILE = /^(\d{4}-\d{2}-\d{2})\.md$/;
const FRONT_KEYS = new Set(['date', 'title', 'xUrl']);

function fail(message) {
  const error = new Error(message);
  error.isContentError = true;
  throw error;
}

function unquote(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function assertRealDate(iso, filename) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) fail(`${filename}: date must be YYYY-MM-DD.`);
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    fail(`${filename}: ${iso} is not a real calendar date.`);
  }
}

function assertHttpUrl(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${label} is not a valid URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail(`${label} must start with http:// or https://.`);
  }
  return value;
}

function parseFrontmatter(block, filename) {
  const data = {};
  for (const raw of block.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const splitAt = line.indexOf(':');
    if (splitAt < 1) fail(`${filename}: bad frontmatter line "${line}".`);
    const key = line.slice(0, splitAt).trim();
    if (!FRONT_KEYS.has(key)) {
      fail(`${filename}: unknown frontmatter key "${key}". Use date, title, and optional xUrl.`);
    }
    if (Object.hasOwn(data, key)) fail(`${filename}: duplicate frontmatter key "${key}".`);
    const value = unquote(line.slice(splitAt + 1).trim());
    if (!value) fail(`${filename}: frontmatter ${key} is empty.`);
    data[key] = value;
  }
  if (!data.date) fail(`${filename}: frontmatter date is required.`);
  if (!data.title) fail(`${filename}: frontmatter title is required.`);
  assertRealDate(data.date, filename);
  if (data.xUrl) assertHttpUrl(data.xUrl, `${filename}: xUrl`);
  return data;
}

function parseStories(body, filename) {
  const stories = [];
  let current = null;

  function finish() {
    if (!current) return;
    if (!current.sources.length) fail(`${filename}: "${current.headline}" needs at least one source link.`);
    if (!current.take) fail(`${filename}: "${current.headline}" needs a "My take:" line.`);
    stories.push(current);
    current = null;
  }

  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = line.match(/^##\s+(.+)$/);
    if (heading) {
      finish();
      const headline = heading[1].trim();
      if (!headline) fail(`${filename}: a story headline is empty.`);
      current = { headline, sources: [], take: '' };
      continue;
    }
    if (!current) fail(`${filename}: text before the first "##" story headline.`);
    const link = line.match(/^(?:[-*]\s+)?\[([^\]]+)\]\(([^)\s]+)\)\s*$/);
    if (link) {
      const label = link[1].trim();
      if (!label) fail(`${filename}: a source link is missing its label.`);
      current.sources.push({
        label,
        url: assertHttpUrl(link[2], `${filename}: source link in "${current.headline}"`),
      });
      continue;
    }
    const take = line.match(/^(?:\*\*)?My take:(?:\*\*)?\s*(.+)$/);
    if (take) {
      if (current.take) fail(`${filename}: "${current.headline}" has more than one "My take:" line.`);
      current.take = take[1].trim().replace(/^\*\*(.+)\*\*$/, '$1').trim();
      if (!current.take) fail(`${filename}: "${current.headline}" has an empty "My take:" line.`);
      continue;
    }
    fail(`${filename}: unrecognized line in "${current.headline}": ${line}`);
  }
  finish();
  if (!stories.length) fail(`${filename}: add at least one "##" story.`);
  return stories;
}

export function parseNewsDocument(text, filename) {
  const normalized = String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) fail(`${filename}: start with --- frontmatter, then a body.`);
  const front = parseFrontmatter(match[1], filename);
  const base = path.basename(filename);
  if (!DATE_FILE.test(base)) fail(`${filename}: file name must be YYYY-MM-DD.md.`);
  if (front.date !== base.slice(0, -3)) {
    fail(`${filename}: frontmatter date ${front.date} does not match the file name.`);
  }
  return {
    date: front.date,
    title: front.title,
    xUrl: front.xUrl || '',
    stories: parseStories(match[2], filename),
  };
}

async function exists(dir) {
  try {
    await readdir(dir);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function listNewsFiles(dir) {
  if (!(await exists(dir))) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const names = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    if (!DATE_FILE.test(entry.name)) fail(`news/${entry.name} must be named YYYY-MM-DD.md.`);
    names.push(entry.name);
  }
  return names;
}

async function readPosts(dir, names) {
  const posts = [];
  for (const name of names) {
    const text = await readFile(path.join(dir, name), 'utf8');
    posts.push(parseNewsDocument(text, name));
  }
  posts.sort((a, b) => b.date.localeCompare(a.date));
  return posts;
}

export async function loadNews(contentDir) {
  const sampleDir = path.join(repoRoot, 'content', 'sample', 'news');
  const ownDir = path.join(contentDir, 'news');
  const ownNames = await listNewsFiles(ownDir);
  if (ownNames.length) {
    const posts = await readPosts(ownDir, ownNames);
    return {
      posts,
      fallback: false,
      sampleNote: path.resolve(ownDir) === path.resolve(sampleDir),
    };
  }
  const sampleNames = await listNewsFiles(sampleDir);
  if (!sampleNames.length) fail('content/sample/news has no YYYY-MM-DD.md posts.');
  if (path.resolve(ownDir) === path.resolve(sampleDir)) {
    fail('content/sample/news has no YYYY-MM-DD.md posts.');
  }
  return {
    posts: await readPosts(sampleDir, sampleNames),
    fallback: true,
    sampleNote: true,
  };
}
