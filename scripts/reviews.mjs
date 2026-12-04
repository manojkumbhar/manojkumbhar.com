/**
 * Product reviews live in reviews.json next to site.json.
 * The shape is documented in the README under "Product reviews".
 * Sections and products are data: adding one does not require a code change.
 * A missing file, or a file with no products, publishes nothing.
 */
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

const IMAGE_EXT = /\.(?:avif|gif|jpe?g|png|svg|webp)$/i;

function fail(message) {
  const error = new Error(message);
  error.isContentError = true;
  throw error;
}

function needString(object, key, ctx) {
  const value = object?.[key];
  if (typeof value !== 'string' || !value.trim()) fail(`${ctx}.${key} must be a non-empty string.`);
  return value.trim();
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export function isRemoteImage(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
}

export function countProducts(reviews) {
  if (!reviews || !Array.isArray(reviews.sections)) return 0;
  return reviews.sections.reduce((total, section) => {
    const products = Array.isArray(section?.products) ? section.products : [];
    return total + products.length;
  }, 0);
}

function safeImagePath(rel) {
  const raw = String(rel || '').trim();
  let value = raw.replace(/\\/g, '/');
  if (value.startsWith('assets/reviews/')) value = value.slice('assets/reviews/'.length);
  const parts = value.split('/');
  if (
    !value
    || path.posix.isAbsolute(value)
    || path.isAbsolute(raw)
    || raw.includes('\\')
    || parts.some((part) => part === '' || part === '.' || part === '..')
  ) {
    fail(`reviews image path "${rel}" must stay inside assets/reviews/.`);
  }
  if (!IMAGE_EXT.test(value)) {
    fail(`reviews image "${rel}" must be a jpg, png, webp, gif, avif, or svg file, or an https URL.`);
  }
  return value;
}

function parseHttpUrl(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${label} is not a valid URL.`);
  }
  if (url.username || url.password) fail(`${label} must not include a username or password.`);
  return url;
}

export function amazonUrl(value, label) {
  const url = parseHttpUrl(value, label);
  if (url.protocol !== 'https:') fail(`${label} must be an https link.`);
  const host = url.hostname.toLowerCase();
  const allowed = host === 'amazon.in' || host === 'www.amazon.in' || host === 'amzn.to' || host === 'www.amzn.to';
  if (!allowed) fail(`${label} must be a plain https://amazon.in or https://amzn.to link.`);
  return url.href;
}

function remoteImageUrl(value, label) {
  const url = parseHttpUrl(value, label);
  if (url.protocol !== 'https:') fail(`${label} must be an https URL.`);
  return url.href;
}

export async function validateReviews(reviews, contentDir) {
  if (!reviews || typeof reviews !== 'object' || Array.isArray(reviews)) fail('reviews.json must be a JSON object.');
  if (reviews.schemaVersion !== 1) fail('reviews.json schemaVersion must be 1.');
  needString(reviews, 'title', 'reviews');
  needString(reviews, 'kicker', 'reviews');
  needString(reviews, 'lede', 'reviews');
  if (reviews.empty != null && (typeof reviews.empty !== 'string' || !reviews.empty.trim())) {
    fail('reviews.empty must be a non-empty string when present.');
  }
  if (!Array.isArray(reviews.sections)) fail('reviews.sections must be an array.');

  const ids = new Set();
  for (const section of reviews.sections) {
    const id = needString(section, 'id', 'reviews.sections[]');
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id)) {
      fail(`reviews section id "${id}" must be a simple fragment (letters, numbers, hyphens).`);
    }
    if (ids.has(id)) fail(`reviews section id "${id}" is duplicated.`);
    ids.add(id);
    needString(section, 'title', `reviews.sections.${id}`);
    if (section.intro != null && typeof section.intro !== 'string') {
      fail(`reviews.sections.${id}.intro must be a string when present.`);
    }
    if (!Array.isArray(section.products)) fail(`reviews.sections.${id}.products must be an array.`);
    for (const product of section.products) {
      const name = needString(product, 'name', `reviews.sections.${id}.products[]`);
      const ctx = `reviews.sections.${id}.${name}`;
      needString(product, 'review', ctx);
      needString(product, 'alt', ctx);
      const image = needString(product, 'image', ctx);
      if (isRemoteImage(image)) product.image = remoteImageUrl(image, `${ctx}.image`);
      else {
        const rel = safeImagePath(image);
        product.image = rel;
        if (!(await exists(path.join(contentDir, 'assets', 'reviews', rel)))) {
          fail(`Review image not found: assets/reviews/${rel}`);
        }
      }
      product.url = amazonUrl(needString(product, 'url', ctx), `${ctx}.url`);
      if (product.rating != null && (!Number.isInteger(product.rating) || product.rating < 1 || product.rating > 5)) {
        fail(`${ctx}.rating must be a whole number from 1 to 5, or left out.`);
      }
    }
  }
}

export async function loadReviews(contentDir) {
  const file = path.join(contentDir, 'reviews.json');
  if (!(await exists(file))) return { exists: false, reviews: null };
  let reviews;
  try {
    reviews = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    fail(`Could not parse ${file}: ${error.message}`);
  }
  await validateReviews(reviews, contentDir);
  return { exists: true, reviews };
}
