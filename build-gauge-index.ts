// ============================================================================
// GAUGE R2 INDEX BUILDER
// Mayhem OS — Scans gauge-corpus bucket, builds searchable index
// Run this locally or as a cron job to keep index fresh
// ============================================================================

import { AwsClient } from 'aws4fetch';

/**
 * This script builds gauge-index.json in your R2 bucket.
 * The Gauge worker reads this index for fast R2 document search.
 *
 * Usage:
 *   npx tsx build-gauge-index.ts
 *
 * Requirements:
 *   - R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ENDPOINT, R2_BUCKET_NAME in env
 *   - Or pass via .env file
 */

interface IndexEntry {
  path: string;
  title: string;
  summary: string;
  tags: string[];
  category: 'acco-sop' | 'rn04' | 'reference-manual' | 'drawing' | 'photo' | 'other';
  last_modified: string;
  size_bytes: number;
}

interface GaugeIndex {
  generated_at: string;
  total_documents: number;
  categories: Record<string, number>;
  entries: IndexEntry[];
}

// ============================================================================
// CONFIG
// ============================================================================

const BUCKET_NAME = process.env.R2_BUCKET_NAME || '';
const ENDPOINT = (process.env.R2_ENDPOINT || '').replace(/\/+$/, '');
const ACCESS_KEY = process.env.R2_ACCESS_KEY_ID || '';
const SECRET_KEY = process.env.R2_SECRET_ACCESS_KEY || '';

if (!BUCKET_NAME || !ENDPOINT || !ACCESS_KEY || !SECRET_KEY) {
  console.error('Missing R2 credentials. Set env vars or .env file.');
  process.exit(1);
}

const r2 = new AwsClient({
  accessKeyId: ACCESS_KEY,
  secretAccessKey: SECRET_KEY,
  service: 's3',
  region: 'auto',
});

// ============================================================================
// R2 LIST + INDEX BUILDER
// ============================================================================

async function listR2Objects(prefix = '', continuationToken = ''): Promise<any[]> {
  const url = new URL(`${ENDPOINT}/${encodeURIComponent(BUCKET_NAME)}`);
  url.searchParams.set('list-type', '2');
  if (prefix) url.searchParams.set('prefix', prefix);
  if (continuationToken) url.searchParams.set('continuation-token', continuationToken);

  const res = await r2.fetch(url.toString());

  if (!res.ok) {
    throw new Error(`R2 list failed: ${res.status} ${await res.text()}`);
  }

  const xml = await res.text();
  const objects = parseS3ListXml(xml);

  // Check for more pages
  const isTruncated = xml.includes('<IsTruncated>true</IsTruncated>');
  if (isTruncated) {
    const nextToken = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1];
    if (nextToken) {
      const more = await listR2Objects(prefix, nextToken);
      return [...objects, ...more];
    }
  }

  return objects;
}

function parseS3ListXml(xml: string): any[] {
  const objects: any[] = [];
  const contentsMatches = xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g);

  for (const match of contentsMatches) {
    const content = match[1];
    const key = decodeXml(content.match(/<Key>([^<]+)<\/Key>/)?.[1] || '');
    const size = parseInt(content.match(/<Size>(\d+)<\/Size>/)?.[1] || '0');
    const modified = content.match(/<LastModified>([^<]+)<\/LastModified>/)?.[1] || '';

    if (key && key !== 'gauge-index.json' && !key.endsWith('/')) {
      objects.push({ key, size, modified });
    }
  }

  return objects;
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

// ============================================================================
// CLASSIFICATION & SUMMARY
// ============================================================================

function classifyDocument(path: string): { category: IndexEntry['category']; title: string; tags: string[] } {
  const lower = path.toLowerCase();
  const filename = path.split('/').pop() || path;

  // Category detection
  let category: IndexEntry['category'] = 'other';
  if (lower.includes('acco') && lower.includes('sop')) category = 'acco-sop';
  else if (lower.includes('rn04') || lower.includes('rno4')) category = 'rn04';
  else if (lower.includes('ref') || lower.includes('manual')) category = 'reference-manual';
  else if (lower.includes('draw') || lower.includes('dwg') || lower.includes('pdf')) category = 'drawing';
  else if (lower.includes('photo') || lower.includes('img') || lower.includes('jpg') || lower.includes('png')) category = 'photo';

  // Title extraction
  const title = filename
    .replace(/\.[^.]+$/, '')  // Remove extension
    .replace(/[_-]/g, ' ')
    .replace(/\b\w/g, l => l.toUpperCase());  // Title case

  // Tag extraction
  const tags: string[] = [];
  if (lower.includes('hvac')) tags.push('HVAC');
  if (lower.includes('pipe')) tags.push('Pipefitting');
  if (lower.includes('weld')) tags.push('Welding');
  if (lower.includes('safety')) tags.push('Safety');
  if (lower.includes('torque')) tags.push('Torque');
  if (lower.includes('valve')) tags.push('Valves');
  if (lower.includes('commission')) tags.push('Commissioning');
  if (lower.includes('chilled') || lower.includes('chws') || lower.includes('chwr')) tags.push('ChilledWater');
  if (lower.includes('refrig')) tags.push('Refrigeration');
  if (lower.includes('rigging')) tags.push('Rigging');
  if (lower.includes('osha')) tags.push('OSHA');
  if (lower.includes('blueprint') || lower.includes('drawing')) tags.push('Blueprints');

  return { category, title, tags };
}

function generateSummary(path: string, category: string, size: number): string {
  const sizeKb = (size / 1024).toFixed(1);
  const type = path.split('.').pop()?.toUpperCase() || 'FILE';

  const summaries: Record<string, string> = {
    'acco-sop': `ACCO Standard Operating Procedure (${type}, ${sizeKb} KB)`,
    'rn04': `RNO4 Project Document (${type}, ${sizeKb} KB)`,
    'reference-manual': `Technical Reference Manual (${type}, ${sizeKb} KB)`,
    'drawing': `Engineering Drawing (${type}, ${sizeKb} KB)`,
    'photo': `Field Photo (${type}, ${sizeKb} KB)`,
    'other': `Document (${type}, ${sizeKb} KB)`,
  };

  return summaries[category] || summaries['other'];
}

// ============================================================================
// MAIN BUILDER
// ============================================================================

async function buildIndex(): Promise<void> {
  console.log('🔍 Scanning gauge-corpus bucket...');

  const objects = await listR2Objects();
  console.log(`📦 Found ${objects.length} objects`);

  const entries: IndexEntry[] = [];
  const categoryCounts: Record<string, number> = {};

  for (const obj of objects) {
    const { category, title, tags } = classifyDocument(obj.key);
    const summary = generateSummary(obj.key, category, obj.size);

    entries.push({
      path: obj.key,
      title,
      summary,
      tags,
      category,
      last_modified: obj.modified,
      size_bytes: obj.size,
    });

    categoryCounts[category] = (categoryCounts[category] || 0) + 1;
  }

  const index: GaugeIndex = {
    generated_at: new Date().toISOString(),
    total_documents: entries.length,
    categories: categoryCounts,
    entries,
  };

  // Write index to R2
  const indexKey = 'gauge-index.json';
  const indexBody = JSON.stringify(index, null, 2);

  const putUrl = `${ENDPOINT}/${encodeURIComponent(BUCKET_NAME)}/${indexKey}`;
  const putRes = await r2.fetch(putUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: indexBody,
  });

  if (!putRes.ok) {
    throw new Error(`Failed to write index: ${putRes.status}`);
  }

  console.log('✅ Index built successfully!');
  console.log(`   Total documents: ${entries.length}`);
  console.log('   By category:');
  Object.entries(categoryCounts).forEach(([cat, count]) => {
    console.log(`     ${cat}: ${count}`);
  });
  console.log(`   Index location: ${BUCKET_NAME}/${indexKey}`);
  console.log(`   Generated: ${index.generated_at}`);
}

// Run
buildIndex().catch(err => {
  console.error('❌ Build failed:', err);
  process.exit(1);
});
