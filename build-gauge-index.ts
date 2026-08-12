// ============================================================================
// GAUGE R2 INDEX BUILDER
// Mayhem OS — Scans gauge-corpus bucket, builds searchable index
// Run this locally or as a cron job to keep index fresh
// ============================================================================

/**
 * This script builds gauge-index.json in your R2 bucket.
 * The Gauge worker reads this index for fast R2 document search.
 *
 * Usage:
 *   npx tsx build-gauge-index.ts
 *
 * Requirements:
 *   - CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in env
 *   - R2_BUCKET_NAME is optional and defaults to gauge-corpus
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

interface MetadataManifest {
  entries?: Partial<IndexEntry>[];
}

// ============================================================================
// CONFIG
// ============================================================================

const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'gauge-corpus';
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';

if (!BUCKET_NAME || !ACCOUNT_ID || !API_TOKEN) {
  console.error('Missing Cloudflare credentials. Set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, and R2_BUCKET_NAME.');
  process.exit(1);
}

const API_BASE = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(ACCOUNT_ID)}/r2/buckets/${encodeURIComponent(BUCKET_NAME)}/objects`;
const AUTH_HEADERS = { Authorization: `Bearer ${API_TOKEN}` };
const METADATA_MANIFEST_KEY = 'rn04/metadata/photo-manifest.json';

function objectUrl(key: string): string {
  return `${API_BASE}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

// ============================================================================
// R2 LIST + INDEX BUILDER
// ============================================================================

async function listR2Objects(prefix = '', cursor = ''): Promise<any[]> {
  const url = new URL(API_BASE);
  url.searchParams.set('per_page', '1000');
  if (prefix) url.searchParams.set('prefix', prefix);
  if (cursor) url.searchParams.set('cursor', cursor);

  const res = await fetch(url, { headers: AUTH_HEADERS });

  if (!res.ok) {
    throw new Error(`R2 list failed: ${res.status} ${await res.text()}`);
  }

  const payload = await res.json() as {
    result?: Array<{ key?: string; size?: number; last_modified?: string }>;
    result_info?: { cursor?: string; is_truncated?: boolean };
  };
  const objects = (payload.result || [])
    .filter((object) => object.key &&
      object.key !== 'gauge-index.json' &&
      object.key !== METADATA_MANIFEST_KEY &&
      !object.key.endsWith('/'))
    .map((object) => ({
      key: object.key as string,
      size: object.size || 0,
      modified: object.last_modified || '',
    }));

  const nextCursor = payload.result_info?.cursor || '';
  if (payload.result_info?.is_truncated && nextCursor) {
    return [...objects, ...await listR2Objects(prefix, nextCursor)];
  }

  return objects;
}

async function loadMetadataManifest(): Promise<Map<string, Partial<IndexEntry>>> {
  const res = await fetch(objectUrl(METADATA_MANIFEST_KEY), { headers: AUTH_HEADERS });
  if (res.status === 404) return new Map();
  if (!res.ok) throw new Error(`R2 manifest read failed: ${res.status} ${await res.text()}`);

  const manifest = await res.json() as MetadataManifest;
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  return new Map(entries
    .filter((entry): entry is Partial<IndexEntry> & { path: string } => typeof entry.path === 'string')
    .map((entry) => [entry.path, entry]));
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
  const metadataByPath = await loadMetadataManifest();
  console.log(`🧾 Loaded ${metadataByPath.size} metadata records`);

  const entries: IndexEntry[] = [];
  const categoryCounts: Record<string, number> = {};

  for (const obj of objects) {
    const classified = classifyDocument(obj.key);
    const metadata = metadataByPath.get(obj.key);
    const category = metadata?.category || classified.category;
    const title = metadata?.title?.trim() || classified.title;
    const tags = [...new Set([...classified.tags, ...(metadata?.tags || [])])];
    const summary = metadata?.summary?.trim() || generateSummary(obj.key, category, obj.size);

    entries.push({
      path: obj.key,
      title,
      summary,
      tags,
      category,
      last_modified: metadata?.last_modified || obj.modified,
      size_bytes: metadata?.size_bytes ?? obj.size,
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

  const putUrl = objectUrl(indexKey);
  const putRes = await fetch(putUrl, {
    method: 'PUT',
    headers: {
      ...AUTH_HEADERS,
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
