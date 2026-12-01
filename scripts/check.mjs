import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chooseSource, parseRepo, repoRoot } from './content.mjs';
import { parseNewsDocument } from './news.mjs';
import { navigationWithNews } from './render.mjs';

let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

check('parse owner/repo', () => {
  assert.deepEqual(parseRepo('manojkumbhar/manojkumbhar-site-data'), {
    owner: 'manojkumbhar',
    repo: 'manojkumbhar-site-data',
  });
});

check('parse github url', () => {
  assert.deepEqual(parseRepo('https://github.com/octocat/example.git'), {
    owner: 'octocat',
    repo: 'example',
  });
});

check('reject a bad repo spec', () => {
  assert.throws(() => parseRepo('not a repo'), /owner\/repo/);
});

check('remote content wins over a local folder', () => {
  assert.equal(chooseSource({ repo: 'owner/repo', dir: '/tmp/data', privateExists: true }), 'remote');
});

check('local dir is next', () => {
  assert.equal(chooseSource({ repo: '', dir: '/tmp/data', privateExists: true }), 'dir');
});

check('private folder is next', () => {
  assert.equal(chooseSource({ repo: '', dir: '', privateExists: true }), 'private');
});

check('sample is the default', () => {
  assert.equal(chooseSource({ repo: '', dir: '', privateExists: false }), 'sample');
});

check('news parser reads a day', () => {
  const post = parseNewsDocument(`---
date: 2026-01-02
title: Hello
xUrl: https://example.com/post
---

## One story

- [Desk](https://example.com/desk)

My take: Fine.
`, '2026-01-02.md');
  assert.equal(post.date, '2026-01-02');
  assert.equal(post.title, 'Hello');
  assert.equal(post.xUrl, 'https://example.com/post');
  assert.equal(post.stories[0].sources[0].label, 'Desk');
  assert.equal(post.stories[0].take, 'Fine.');
});

check('news parser rejects a calendar date that does not exist', () => {
  assert.throws(() => parseNewsDocument(`---
date: 2026-02-31
title: Nope
---

## Story

- [Desk](https://example.com/desk)

My take: No.
`, '2026-02-31.md'), /real calendar date/);
});

check('news parser rejects a non-http source', () => {
  assert.throws(() => parseNewsDocument(`---
date: 2026-01-02
title: Nope
---

## Story

- [Desk](javascript:alert)

My take: No.
`, '2026-01-02.md'), /http/);
});

check('news nav is inserted after notes when site.json omits it', () => {
  const nav = navigationWithNews([
    { id: 'top', label: 'Home', icon: 'home' },
    { id: 'notes', label: 'Notes', icon: 'notes' },
    { id: 'contact', label: 'Contact', icon: 'contact' },
  ]);
  assert.deepEqual(nav.map((item) => item.id), ['top', 'notes', 'news', 'contact']);
  assert.equal(nav[2].href, '/news/');
  assert.equal(nav[2].label, 'News');
});

check('an existing news nav item is kept', () => {
  const nav = navigationWithNews([
    { id: 'news', label: 'Briefing', icon: 'news', href: '/news/' },
  ]);
  assert.equal(nav.length, 1);
  assert.equal(nav[0].label, 'Briefing');
});

const cleanEnv = { ...process.env, SITE_DATA_DISABLE_DOTENV: '1' };
for (const key of ['SITE_DATA_REPO', 'SITE_DATA_TOKEN', 'SITE_DATA_REF', 'SITE_DATA_DIR']) delete cleanEnv[key];

const sampleBuild = spawnSync(process.execPath, ['scripts/build.mjs'], {
  cwd: repoRoot,
  env: cleanEnv,
  encoding: 'utf8',
});

check('sample build exits 0', () => {
  assert.equal(sampleBuild.status, 0, sampleBuild.stderr || sampleBuild.stdout);
  assert.match(sampleBuild.stdout, /sample data/);
});

const html = sampleBuild.status === 0
  ? readFileSync(path.join(repoRoot, 'dist', 'index.html'), 'utf8')
  : '';
const trips = sampleBuild.status === 0
  ? JSON.parse(readFileSync(path.join(repoRoot, 'dist', 'assets', 'trips', 'trips.json'), 'utf8'))
  : [];

check('sample page is the fictional profile', () => {
  assert.match(html, /Alex Sample/);
  assert.match(html, /alex\.sample@example\.com/);
  assert.match(html, /data-theme-key="sample-theme"/);
  assert.match(html, /src="\/assets\/portrait\.jpg"/);
  assert.equal(trips[0].caption, 'Glass Lake, 2024');
  assert.equal(trips.length, 2);
});

const newsIndex = sampleBuild.status === 0
  ? readFileSync(path.join(repoRoot, 'dist', 'news', 'index.html'), 'utf8')
  : '';
const newsDay = sampleBuild.status === 0
  ? readFileSync(path.join(repoRoot, 'dist', 'news', '2026-11-28', 'index.html'), 'utf8')
  : '';
const newsOlder = sampleBuild.status === 0
  ? readFileSync(path.join(repoRoot, 'dist', 'news', '2026-11-18', 'index.html'), 'utf8')
  : '';

check('home keeps notes and teases news with root-relative paths', () => {
  assert.match(html, /id="notes"/);
  assert.match(html, /Notes, as I learn/);
  assert.match(html, /Tech and AI news/);
  assert.match(html, /href="\/news\/"/);
  assert.match(html, /href="\/#projects"/);
  assert.match(html, /src="\/assets\/trips\/glass-lake\.jpg"/);
  assert.match(html, /BASE='\/assets\/trips\/'/);
  assert.doesNotMatch(html, /(?:src|href|poster)="assets\//);
});

check('news index lists days newest first', () => {
  assert.match(newsIndex, /Fictional sample/);
  const newer = newsIndex.indexOf('2026-11-28');
  const older = newsIndex.indexOf('2026-11-18');
  assert.ok(newer >= 0 && older > newer, 'expected 2026-11-28 before 2026-11-18');
  assert.match(newsIndex, /href="\/news\/2026-11-28\/"/);
  assert.match(newsIndex, /paper crane/);
});

check('a news day shows the story, sources, take, and discuss link', () => {
  assert.match(newsDay, /Placeholder Lab says a model folded a paper crane/);
  assert.match(newsDay, /href="https:\/\/example.com\/news\/paper-crane"/);
  assert.match(newsDay, /href="https:\/\/example.com\/labs\/paper-crane"/);
  assert.match(newsDay, /My take/);
  assert.match(newsDay, /Nobody folded a crane/);
  assert.match(newsDay, /Discuss on X/);
  assert.match(newsDay, /href="https:\/\/example.com\/alexsample\/status\/sample-2026-11-28"/);
  assert.match(newsDay, /href="\/news\/" class="active"/);
  assert.match(newsDay, /src="\/assets\/portrait\.jpg"/);
  assert.match(newsDay, /href="\/#top"/);
  assert.match(newsDay, /href="\/news\/"/);
  assert.doesNotMatch(newsDay, /(?:src|href|poster)="assets\//);
});

check('a day without xUrl omits Discuss on X', () => {
  assert.match(newsOlder, /invented-glossary/);
  assert.doesNotMatch(newsOlder, /Discuss on X/);
});

function copySample(mutate) {
  const dir = mkdtempSync(path.join(tmpdir(), 'site-news-'));
  cpSync(path.join(repoRoot, 'content', 'sample'), dir, { recursive: true });
  if (mutate) mutate(dir);
  return dir;
}

function buildDir(dir) {
  return spawnSync(process.execPath, ['scripts/build.mjs'], {
    cwd: repoRoot,
    env: { ...cleanEnv, SITE_DATA_DIR: dir },
    encoding: 'utf8',
  });
}

const bareDir = copySample((dir) => {
  rmSync(path.join(dir, 'news'), { recursive: true, force: true });
});
const fallbackBuild = buildDir(bareDir);
rmSync(bareDir, { recursive: true, force: true });

check('missing news falls back to the sample posts', () => {
  assert.equal(fallbackBuild.status, 0, fallbackBuild.stderr || fallbackBuild.stdout);
  assert.match(fallbackBuild.stdout, /sample fallback/);
  const index = readFileSync(path.join(repoRoot, 'dist', 'news', 'index.html'), 'utf8');
  assert.match(index, /paper crane/);
  assert.match(index, /Fictional sample/);
});

const ownDir = copySample((dir) => {
  rmSync(path.join(dir, 'news'), { recursive: true, force: true });
  mkdirSync(path.join(dir, 'news'));
  writeFileSync(path.join(dir, 'news', '2026-10-02.md'), `---
date: 2026-10-02
title: Directory-only briefing
---

## A story that exists only in this folder

- [Example Desk](https://example.com/desk/only-here)

My take: This line proves the build read the content directory.
`);
});
const ownBuild = buildDir(ownDir);
rmSync(ownDir, { recursive: true, force: true });

check('news in the content directory replaces the sample posts', () => {
  assert.equal(ownBuild.status, 0, ownBuild.stderr || ownBuild.stdout);
  assert.match(ownBuild.stdout, /News source: 1 posts/);
  assert.doesNotMatch(ownBuild.stdout, /sample fallback/);
  const index = readFileSync(path.join(repoRoot, 'dist', 'news', 'index.html'), 'utf8');
  assert.match(index, /Directory-only briefing/);
  assert.match(index, /only in this folder/);
  assert.doesNotMatch(index, /paper crane/);
  assert.doesNotMatch(index, /Fictional sample/);
});

const badDir = copySample((dir) => {
  writeFileSync(path.join(dir, 'news', '2026-12-01.md'), 'no frontmatter here\n');
});
const badBuild = buildDir(badDir);
rmSync(badDir, { recursive: true, force: true });

check('invalid news fails the build', () => {
  assert.notEqual(badBuild.status, 0);
  assert.match(badBuild.stderr, /frontmatter/);
});

const injectedDir = copySample((dir) => {
  const sitePath = path.join(dir, 'site.json');
  const site = JSON.parse(readFileSync(sitePath, 'utf8'));
  site.navigation = site.navigation.filter((item) => item.id !== 'news');
  site.topMenu = site.topMenu.filter((item) => item.href !== '/news/');
  writeFileSync(sitePath, JSON.stringify(site));
});
const injectedBuild = buildDir(injectedDir);
rmSync(injectedDir, { recursive: true, force: true });

check('the build adds a News nav item when site.json has none', () => {
  assert.equal(injectedBuild.status, 0, injectedBuild.stderr || injectedBuild.stdout);
  const home = readFileSync(path.join(repoRoot, 'dist', 'index.html'), 'utf8');
  assert.match(home, /href="\/news\/">/);
  assert.match(home, />News<\/a>/);
});

const missingToken = spawnSync(process.execPath, ['scripts/build.mjs'], {
  cwd: repoRoot,
  env: { ...cleanEnv, SITE_DATA_REPO: 'example/example' },
  encoding: 'utf8',
});

check('repo without a token fails closed', () => {
  assert.notEqual(missingToken.status, 0);
  assert.match(missingToken.stderr, /SITE_DATA_TOKEN/);
});

const fromDir = spawnSync(process.execPath, ['scripts/build.mjs'], {
  cwd: repoRoot,
  env: { ...cleanEnv, SITE_DATA_DIR: path.join(repoRoot, 'content', 'sample') },
  encoding: 'utf8',
});

check('SITE_DATA_DIR builds that folder', () => {
  assert.equal(fromDir.status, 0, fromDir.stderr || fromDir.stdout);
  assert.match(fromDir.stdout, /local directory/);
});

check('deploy hook workflow posts when news or site.json changes', () => {
  const workflow = readFileSync(path.join(repoRoot, 'docs', 'data-repo-deploy-hook.yml'), 'utf8');
  assert.match(workflow, /VERCEL_DEPLOY_HOOK_URL/);
  assert.match(workflow, /news\/\*\*/);
  assert.match(workflow, /site\.json/);
  assert.match(workflow, /curl /);
});

check('gitignore covers private content, env, and build output', () => {
  for (const rel of ['content/private/site.json', '.env', 'dist/index.html', '.site-data/archive.tar.gz']) {
    const result = spawnSync('git', ['check-ignore', '-q', rel], { cwd: repoRoot });
    assert.equal(result.status, 0, `${rel} is not ignored`);
  }
});

const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard'], {
  cwd: repoRoot,
  encoding: 'utf8',
});

check('project text files have no token-shaped strings', () => {
  assert.equal(listed.status, 0, listed.stderr);
  const files = listed.stdout.split('\n').filter(Boolean);
  const banned = [/ghp_[A-Za-z0-9_]+/, /github_pat_[A-Za-z0-9_]+/, /BEGIN (?:OPENSSH|RSA) PRIVATE KEY/];
  for (const rel of files) {
    if (/\.(jpg|jpeg|png|webp|mp4|webm)$/i.test(rel)) continue;
    const body = readFileSync(path.join(repoRoot, rel), 'utf8');
    for (const pattern of banned) assert.doesNotMatch(body, pattern, rel);
  }
});

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
