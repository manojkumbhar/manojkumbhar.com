import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { repoRoot, resolveContent, validateContent } from './content.mjs';
import { renderPage } from './render.mjs';
import { countProducts, isRemoteImage, loadReviews } from './reviews.mjs';

const dist = path.join(repoRoot, 'dist');

async function readSource(name) {
  return readFile(path.join(repoRoot, 'src', name), 'utf8');
}

async function copyReviewImages(reviews, contentDir) {
  const files = new Set();
  for (const section of reviews.sections) {
    for (const product of section.products) {
      if (!isRemoteImage(product.image)) files.add(product.image);
    }
  }
  for (const file of files) {
    const rel = path.posix.join('assets/reviews', file);
    const target = path.join(dist, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(path.join(contentDir, rel), target);
  }
}

async function copyReferencedAssets(site, contentDir) {
  const files = new Set([path.posix.join('assets', site.profile.portrait)]);
  for (const trip of site.trips.slice(0, 5)) {
    files.add(path.posix.join('assets/trips', trip.src));
    if (trip.poster) files.add(path.posix.join('assets/trips', trip.poster));
    if (trip.srcWebm) files.add(path.posix.join('assets/trips', trip.srcWebm));
  }
  for (const rel of files) {
    const target = path.join(dist, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(path.join(contentDir, rel), target);
  }
}

async function main() {
  const source = await resolveContent();
  try {
    let site;
    try {
      site = JSON.parse(await readFile(path.join(source.dir, 'site.json'), 'utf8'));
    } catch (error) {
      const failure = new Error(`Could not parse ${path.join(source.dir, 'site.json')}: ${error.message}`);
      failure.isContentError = true;
      throw failure;
    }
    await validateContent(site, source.dir);
    const loaded = await loadReviews(source.dir);
    const showReviews = countProducts(loaded.reviews) > 0;
    const shared = {
      css: await readSource('styles.css'),
      js: await readSource('site.js'),
      boot: await readSource('boot.js'),
      reviews: loaded.reviews,
      showReviews,
    };
    const html = renderPage(site, { ...shared, page: 'home' });
    await rm(dist, { recursive: true, force: true });
    await mkdir(dist, { recursive: true });
    await writeFile(path.join(dist, 'index.html'), html);
    await copyReferencedAssets(site, source.dir);
    if (loaded.exists) {
      await mkdir(path.join(dist, 'reviews'), { recursive: true });
      await writeFile(path.join(dist, 'reviews', 'index.html'), renderPage(site, { ...shared, page: 'reviews' }));
      if (showReviews) {
        await copyReviewImages(loaded.reviews, source.dir);
        console.log('Wrote dist/reviews/index.html');
      } else {
        console.log('Wrote dist/reviews/index.html (coming soon, no products)');
      }
    } else {
      console.log('No reviews.json, product reviews page omitted');
    }
    const trips = site.trips.slice(0, 5);
    await mkdir(path.join(dist, 'assets', 'trips'), { recursive: true });
    await writeFile(path.join(dist, 'assets', 'trips', 'trips.json'), `${JSON.stringify(trips, null, 2)}\n`);
    console.log(`Content source: ${source.label}`);
    console.log('Wrote dist/index.html');
  } finally {
    await source.cleanup();
  }
}

main().catch((error) => {
  if (error?.isContentError) console.error(error.message);
  else console.error(error);
  process.exit(1);
});
