import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chooseSource, parseRepo, repoRoot } from './content.mjs';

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
const reviewsHtml = sampleBuild.status === 0
  ? readFileSync(path.join(repoRoot, 'dist', 'reviews', 'index.html'), 'utf8')
  : '';
const trips = sampleBuild.status === 0
  ? JSON.parse(readFileSync(path.join(repoRoot, 'dist', 'assets', 'trips', 'trips.json'), 'utf8'))
  : [];

check('sample page is the fictional profile', () => {
  assert.match(html, /Alex Sample/);
  assert.match(html, /alex\.sample@example\.com/);
  assert.match(html, /data-theme-key="sample-theme"/);
  assert.match(html, /assets\/portrait\.jpg/);
  assert.equal(trips[0].caption, 'Glass Lake, 2024');
  assert.equal(trips.length, 2);
});

check('sample reviews page lists placeholder products', () => {
  assert.match(html, /href="\/reviews\/"/);
  assert.match(reviewsHtml, /As an Amazon Associate I earn from qualifying purchases\./);
  assert.match(reviewsHtml, /Office desk setup/);
  assert.match(reviewsHtml, /Garden setup/);
  assert.match(reviewsHtml, /Aeroponic tower setup/);
  assert.match(reviewsHtml, /SAMPLE desk lamp/);
  assert.match(reviewsHtml, /SAMPLE monitor arm/);
  assert.match(reviewsHtml, /\/assets\/reviews\/desk-lamp\.svg/);
  assert.match(reviewsHtml, /\/assets\/portrait\.jpg/);
  const buttons = [...reviewsHtml.matchAll(/<a class="btn btn-solid" href="([^"]+)" target="_blank" rel="sponsored noopener">View on Amazon<\/a>/g)];
  assert.equal(buttons.length, 6);
  for (const [, href] of buttons) {
    assert.match(href, /^https:\/\/(?:www\.)?(?:amazon\.in|amzn\.to)\//);
    assert.doesNotMatch(href, /tag=/);
  }
  assert.doesNotMatch(reviewsHtml, /noreferrer/);
  assert.doesNotMatch(reviewsHtml, /tag=/);
  assert.equal((reviewsHtml.match(/class="rating"/g) || []).length, 4);
  const sample = JSON.parse(readFileSync(path.join(repoRoot, 'content', 'sample', 'reviews.json'), 'utf8'));
  for (const section of sample.sections) {
    assert.ok(section.products.length >= 2 && section.products.length <= 3, section.id);
    for (const product of section.products) {
      assert.match(product.name, /SAMPLE/);
      assert.match(product.review, /SAMPLE/);
    }
  }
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

function buildCopy(mutate) {
  const dir = mkdtempSync(path.join(tmpdir(), 'reviews-'));
  try {
    cpSync(path.join(repoRoot, 'content', 'sample'), dir, { recursive: true });
    mutate(dir);
    return spawnSync(process.execPath, ['scripts/build.mjs'], {
      cwd: repoRoot,
      env: { ...cleanEnv, SITE_DATA_DIR: dir },
      encoding: 'utf8',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeReviews(dir, reviews) {
  writeFileSync(path.join(dir, 'reviews.json'), `${JSON.stringify(reviews, null, 2)}\n`);
}

const hiddenReviews = {
  schemaVersion: 1,
  title: 'Product reviews',
  kicker: 'Gear',
  lede: 'Nothing here yet.',
  sections: [{ id: 'office-desk', title: 'Office desk setup', products: [] }],
};

const emptyFile = buildCopy((dir) => writeReviews(dir, hiddenReviews));

check('reviews file with no products shows coming soon and hides the nav link', () => {
  assert.equal(emptyFile.status, 0, emptyFile.stderr || emptyFile.stdout);
  const page = readFileSync(path.join(repoRoot, 'dist', 'reviews', 'index.html'), 'utf8');
  const home = readFileSync(path.join(repoRoot, 'dist', 'index.html'), 'utf8');
  assert.match(page, /Coming soon/);
  assert.doesNotMatch(page, /rel="sponsored noopener"/);
  assert.doesNotMatch(page, /View on Amazon/);
  assert.doesNotMatch(home, /href="\/reviews\/"/);
});

const missingFile = buildCopy((dir) => unlinkSync(path.join(dir, 'reviews.json')));

check('missing reviews.json omits the page', () => {
  assert.equal(missingFile.status, 0, missingFile.stderr || missingFile.stdout);
  assert.match(missingFile.stdout, /omitted/);
  assert.equal(existsSync(path.join(repoRoot, 'dist', 'reviews', 'index.html')), false);
  const home = readFileSync(path.join(repoRoot, 'dist', 'index.html'), 'utf8');
  assert.doesNotMatch(home, /href="\/reviews\/"/);
});

const remoteFile = buildCopy((dir) => writeReviews(dir, {
  schemaVersion: 1,
  title: 'Product reviews',
  kicker: 'Gear',
  lede: 'Remote sample.',
  sections: [{
    id: 'extra-shelf',
    title: 'SAMPLE extra shelf',
    products: [{
      name: 'SAMPLE remote camera',
      review: 'SAMPLE placeholder for a remote image.',
      image: 'https://example.com/sample-remote-camera.svg',
      alt: 'Remote placeholder labeled SAMPLE',
      url: 'https://www.amzn.to/sample-remote-camera',
    }],
  }],
}));

check('a new section and a remote image need no template change', () => {
  assert.equal(remoteFile.status, 0, remoteFile.stderr || remoteFile.stdout);
  const page = readFileSync(path.join(repoRoot, 'dist', 'reviews', 'index.html'), 'utf8');
  assert.match(page, /SAMPLE extra shelf/);
  assert.match(page, /https:\/\/example\.com\/sample-remote-camera\.svg/);
  assert.match(page, /rel="sponsored noopener"/);
  assert.equal(existsSync(path.join(repoRoot, 'dist', 'assets', 'reviews', 'sample-remote-camera.svg')), false);
});

const badLink = buildCopy((dir) => writeReviews(dir, {
  schemaVersion: 1,
  title: 'Product reviews',
  kicker: 'Gear',
  lede: 'Bad link.',
  sections: [{
    id: 'office-desk',
    title: 'Office desk setup',
    products: [{
      name: 'SAMPLE bad link',
      review: 'SAMPLE placeholder.',
      image: 'desk-lamp.svg',
      alt: 'Placeholder',
      url: 'https://example.com/out',
    }],
  }],
}));

check('product links must be amazon.in or amzn.to', () => {
  assert.notEqual(badLink.status, 0);
  assert.match(badLink.stderr, /amazon\.in or https:\/\/amzn\.to/);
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
