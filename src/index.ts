// ============================================================================
// GAUGE BOT CORE
// Mayhem OS — Telegram Bot Worker (Cloudflare)
// Bigger Brain: Calculator + Knowledge Fusion + Context Engine
// ============================================================================

import { AwsClient } from 'aws4fetch';
import { GaugeCalculator, type CalcResult } from './brains/calculator';

// ============================================================================
// CONFIG & SECRETS (from wrangler env)
// ============================================================================

interface Env {
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  TELEGRAM_CHAT_ID: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_KEY: string;
  R2_BUCKET_NAME: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_ENDPOINT: string;
  GAUGE_CONTEXT: string;  // JSON string: {user, project, trade, sop_prefix}
}

// ============================================================================
// TELEGRAM API HELPERS
// ============================================================================

class TelegramAPI {
  private token: string;

  constructor(token: string) {
    this.token = token;
  }

  async sendMessage(chatId: number, text: string, options?: any): Promise<Response> {
    const url = `https://api.telegram.org/bot${this.token}/sendMessage`;
    const body = {
      chat_id: chatId,
      text: text.substring(0, 4096),  // Telegram limit
      parse_mode: 'Markdown',
      ...options,
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    // Telegram rejects an entire Markdown message when source material contains
    // malformed markup. Retry as plain text so a citation never disappears.
    if (!response.ok && body.parse_mode) {
      const { parse_mode: _parseMode, ...plainBody } = body;
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(plainBody),
      });
    }

    return response;
  }

  async sendPhoto(chatId: number, photoUrl: string, caption?: string): Promise<Response> {
    const url = `https://api.telegram.org/bot${this.token}/sendPhoto`;
    const body = {
      chat_id: chatId,
      photo: photoUrl,
      caption: caption?.substring(0, 1024),
      parse_mode: 'Markdown',
    };

    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
}

// ============================================================================
// KNOWLEDGE FUSION ENGINE
// Searches Supabase reference_docs + R2 gauge-corpus in parallel
// ============================================================================

interface KnowledgeResult {
  title: string;
  content: string;
  source: string;
  revision: string;
  store: 'supabase' | 'r2';
  relevance: number;
  url?: string;
}

interface GaugeIndexEntry {
  path: string;
  title: string;
  summary?: string;
  tags?: string[];
  category?: string;
  last_modified?: string;
}

interface GaugeIndex {
  entries: GaugeIndexEntry[];
}

const SEARCH_STOP_WORDS = new Set([
  'the', 'and', 'for', 'what', 'how', 'with', 'does', 'did', 'are', 'you',
]);

export function buildRankedSearchQuery(query: string): string {
  return (query.toLowerCase().match(/[a-z0-9]{3,}/g) || [])
    .filter((term) => !SEARCH_STOP_WORDS.has(term))
    .join(' or ');
}

class KnowledgeFusion {
  private supabaseUrl: string;
  private supabaseKey: string;
  private r2Config: { bucket: string; endpoint: string };
  private r2Client: AwsClient;

  constructor(env: Env) {
    this.supabaseUrl = env.SUPABASE_URL;
    this.supabaseKey = env.SUPABASE_SERVICE_KEY;
    this.r2Config = {
      bucket: env.R2_BUCKET_NAME,
      endpoint: env.R2_ENDPOINT.replace(/\/+$/, ''),
    };
    this.r2Client = new AwsClient({
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      service: 's3',
      region: 'auto',
    });
  }

  /**
   * Parallel search across both knowledge stores
   */
  async search(query: string, context: GaugeContext, limit = 3): Promise<KnowledgeResult[]> {
    const [supabaseResults, r2Results] = await Promise.all([
      this.searchSupabase(query, limit),
      this.searchR2(query, context, limit),
    ]);

    // Merge, score, deduplicate
    const merged = this.mergeResults(supabaseResults, r2Results, context);
    return merged.slice(0, limit);
  }

  private async searchSupabase(query: string, limit: number): Promise<KnowledgeResult[]> {
    const rankedQuery = buildRankedSearchQuery(query);
    if (!rankedQuery) return [];

    try {
      const res = await fetch(`${this.supabaseUrl}/rest/v1/rpc/gauge_reference_search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': this.supabaseKey,
          'Authorization': `Bearer ${this.supabaseKey}`,
        },
        body: JSON.stringify({ p_query: rankedQuery, p_limit: limit }),
      });

      if (!res.ok) {
        console.error('Supabase search failed:', res.status);
        return [];
      }
      const payload: unknown = await res.json();
      const data = Array.isArray(payload) ? payload : [];

      return data.map((row: any) => ({
        title: row.product || row.manufacturer || 'Gauge reference',
        content: `${row.content || ''}`.substring(0, 500) + (`${row.content || ''}`.length > 500 ? '...' : ''),
        source: row.specs?.provenance?.source_title || row.source_url || row.doc_type || 'reference_docs',
        revision: row.specs?.provenance?.source_revision || row.specs?.provenance?.source_date || 'current',
        store: 'supabase' as const,
        relevance: 2.0 + (Number(row.rank) || 0),
        url: row.source_url || undefined,
      }));
    } catch (e) {
      console.error('Supabase search error:', e);
      return [];
    }
  }

  private async searchR2(query: string, context: GaugeContext, limit: number): Promise<KnowledgeResult[]> {
    // R2 doesn't have native search. Two strategies:
    // 1. Pre-built index file (gauge-index.json) in the bucket
    // 2. Filename/path matching as fallback

    try {
      // Try to fetch pre-built index
      const indexUrl = `${this.r2Config.endpoint}/${encodeURIComponent(this.r2Config.bucket)}/gauge-index.json`;
      const indexRes = await this.r2Client.fetch(indexUrl);

      if (indexRes.ok) {
        const payload: unknown = await indexRes.json();
        const entries = Array.isArray(payload)
          ? payload
          : (payload && typeof payload === 'object' && Array.isArray((payload as GaugeIndex).entries)
            ? (payload as GaugeIndex).entries
            : []);
        return this.searchR2Index(entries, query, context, limit);
      }

      // Fallback: list objects and match by path
      return this.searchR2ByPath(query, context, limit);
    } catch (e) {
      console.error('R2 search error:', e);
      return [];
    }
  }

  private searchR2Index(index: GaugeIndexEntry[], query: string, context: GaugeContext, limit: number): KnowledgeResult[] {
    const terms = query.toLowerCase().match(/[a-z0-9]{3,}/g) || [];
    const scored = index
      .map((item) => {
        const text = `${item.title} ${item.path} ${item.tags?.join(' ') || ''}`.toLowerCase();
        const termMatches = terms.filter((term) => text.includes(term)).length;
        let score = termMatches;
        const path = item.path.toLowerCase();
        if (path.includes(context.project.toLowerCase())) score += 1.5;
        if (path.includes('acco')) score += 1.0;
        if (path.includes('sop')) score += 0.5;

        return {
          title: item.title,
          content: item.summary || 'Document in gauge-corpus',
          source: item.path,
          revision: item.last_modified || 'unknown',
          store: 'r2' as const,
          relevance: score,
        };
      })
      .filter((item) => item.relevance > 0)
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, limit);

    return scored;
  }

  private async searchR2ByPath(query: string, context: GaugeContext, limit: number): Promise<KnowledgeResult[]> {
    // List objects with relevant prefixes
    const prefixes = [
      `acco-sops/`,
      `rn04/`,
      `reference-manuals/`,
    ];

    const results: KnowledgeResult[] = [];
    const q = query.toLowerCase();

    for (const prefix of prefixes) {
      const listUrl = new URL(`${this.r2Config.endpoint}/${encodeURIComponent(this.r2Config.bucket)}`);
      listUrl.searchParams.set('list-type', '2');
      listUrl.searchParams.set('prefix', prefix);
      listUrl.searchParams.set('max-keys', limit.toString());
      try {
        const res = await this.r2Client.fetch(listUrl.toString());
        if (!res.ok) continue;
        const xml = await res.text();
        // Parse XML for Keys (simplified — in production use proper XML parser)
        const keys = xml.match(/<Key>([^<]+)<\/Key>/g) || [];

        for (const keyXml of keys) {
          const key = keyXml.replace(/<\/?Key>/g, '');
          if (key.toLowerCase().includes(q) ||
              key.toLowerCase().includes(context.project.toLowerCase())) {
            results.push({
              title: key.split('/').pop() || key,
              content: 'Raw document in gauge-corpus',
              source: key,
              revision: 'unknown',
              store: 'r2',
              relevance: key.includes('rn04') ? 2.0 : 1.0,
            });
          }
        }
      } catch (e) {
        console.error('R2 list error:', e);
      }
    }

    return results.slice(0, limit);
  }

  private mergeResults(
    supabase: KnowledgeResult[],
    r2: KnowledgeResult[],
    context: GaugeContext
  ): KnowledgeResult[] {
    // Deduplicate by source
    const seen = new Set<string>();
    const merged: KnowledgeResult[] = [];

    // Add Supabase first (curated = higher trust)
    for (const r of supabase) {
      const key = `${r.source}|${r.title}`;
      if (!seen.has(key)) {
        seen.add(key);
        // Boost if matches RNO4 context
        if (r.source?.toLowerCase().includes(context.project.toLowerCase())) {
          r.relevance += 1.0;
        }
        merged.push(r);
      }
    }

    // Add R2 if not duplicate
    for (const r of r2) {
      const key = `${r.source}|${r.title}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(r);
      }
    }

    // Sort by relevance descending
    return merged.sort((a, b) => b.relevance - a.relevance);
  }
}

// ============================================================================
// CONTEXT ENGINE
// ============================================================================

interface GaugeContext {
  user: string;
  project: string;
  trade: string;
  sopPrefix: string[];
}

class ContextEngine {
  private context: GaugeContext;

  constructor(envString: string) {
    // Default context for Dave / RNO4
    const defaults: GaugeContext = {
      user: 'Dave Douglas',
      project: 'RNO4',
      trade: 'Steamfitting / HVAC',
      sopPrefix: ['ACCO-HVAC', 'ACCO-SAFE', 'SWITCH-RNO4'],
    };

    try {
      const parsed = JSON.parse(envString || '{}');
      this.context = { ...defaults, ...parsed };
    } catch {
      this.context = defaults;
    }
  }

  getContext(): GaugeContext {
    return this.context;
  }

  /**
   * Inject context into a query to improve search relevance
   */
  enhanceQuery(query: string): string {
    const { project, trade, sopPrefix } = this.context;

    // If query already has project name, don't duplicate
    if (query.toLowerCase().includes(project.toLowerCase())) {
      return query;
    }

    // For short queries, append context
    if (query.split(' ').length <= 3) {
      return `${query} ${project} ${trade}`;
    }

    return query;
  }

  /**
   * Format context note for responses
   */
  formatContextNote(): string {
    return `📍 *Context:* ${this.context.user} | ${this.context.project} | ${this.context.trade}`;
  }
}

// ============================================================================
// RESPONSE FORMATTER
// ============================================================================

class ResponseFormatter {

  static formatCalculation(result: CalcResult, context: GaugeContext): string {
    const lines = [
      `🧮 *GAUGE — CALCULATION*`,
      ``,
      `*Result:* \`${result.value.toFixed(3)} ${result.unit}\``,
      ``,
      `*Formula:* ${result.formula}`,
      ``,
      `*Steps:*`,
      ...result.steps.map(s => `  ${s}`),
    ];

    if (result.related) {
      lines.push('', `*Related:*`);
      result.related.forEach(r => lines.push(`  • ${r}`));
    }

    lines.push('', `—`, `📍 ${context.project} | ${context.trade}`);

    return lines.join('\n');
  }

  static formatKnowledge(results: KnowledgeResult[], query: string, context: GaugeContext): string {
    if (results.length === 0) {
      return [
        `📚 *GAUGE — KNOWLEDGE*`,
        ``,
        `No results for "${query}".`,
        ``,
        `*Suggestions:*`,
        `  • Try /ref for universal trades knowledge`,
        `  • Try /sop for ACCO procedures`,
        `  • Try /rn04 for project-specific docs`,
        `  • Use /calc for math questions`,
        '',
        `—`,
        `📍 ${context.project} | ${context.trade}`,
      ].join('\n');
    }

    const lines = [
      `📚 *GAUGE — KNOWLEDGE*`,
      ``,
      `Query: "${query}"`,
      ``,
    ];

    results.forEach((r, i) => {
      const storeEmoji = r.store === 'supabase' ? '☁️' : '📦';
      lines.push(
        `${i + 1}. *${r.title}* ${storeEmoji}`,
        `   ${r.content}`,
        `   📋 *Source:* ${r.source} | Rev: ${r.revision}`,
        ``,
      );
    });

    lines.push(`—`, `📍 ${context.project} | ${context.trade}`);

    return lines.join('\n');
  }

  static formatHelp(): string {
    return [
      `🎯 *GAUGE — FIELD INTELLIGENCE*`,
      `Mayhem OS | Bigger Brain Mode`,
      ``,
      `*CALCULATION COMMANDS:*`,
      `  /offset <rise> <run> [angle] — Pipe offset travel`,
      `  /rolling <rise> <run> <roll> [angle] — 3D rolling offset`,
      `  /takeout <dia> <fitting> — Fitting center-to-end`,
      `  /convert <val> <unit> <to> — Unit conversion`,
      `  /torque <bolt> <grade> — Bolt torque spec`,
      `  /flange <nps> <class> — Flange torque approx`,
      ``,
      `*KNOWLEDGE COMMANDS:*`,
      `  /g <query> — General search (both stores)`,
      `  /sop <topic> — ACCO SOPs only`,
      `  /rn04 <topic> — RNO4 project docs only`,
      `  /ref <topic> — Universal trades reference only`,
      ``,
      `*NATURAL LANGUAGE:*`,
      `  Just type your question. Gauge detects intent.`,
      `  Examples:`,
      `    "what's the takeout for a 6 inch 90"`,
      `    "convert 45 psi to feet of head"`,
      `    "ACCO torque spec for 6 inch flange class 300"`,
      `    "RNO4 chilled water valve tagging"`,
      ``,
      `*RULE:* No source, no answer. Every knowledge reply is cited.`,
      `*OFFLINE:* Calculations work without internet. Knowledge needs connection.`,
    ].join('\n');
  }
}

// ============================================================================
// MAIN HANDLER
// ============================================================================

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Health check
    if (request.method === 'GET') {
      return new Response('GAUGE ONLINE — Mayhem OS Field Intelligence', { status: 200 });
    }

    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405 });
    }

    const webhookSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (!env.TELEGRAM_WEBHOOK_SECRET || !safeEqual(webhookSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
      return new Response('Forbidden', { status: 403 });
    }

    const telegram = new TelegramAPI(env.TELEGRAM_BOT_TOKEN);
    const contextEngine = new ContextEngine(env.GAUGE_CONTEXT);
    const knowledge = new KnowledgeFusion(env);
    const context = contextEngine.getContext();

    try {
      const update = await request.json() as any;
      const message = update.message;
      if (!message?.text) return new Response('OK');

      const chatId = message.chat.id;
      if (String(chatId) !== String(env.TELEGRAM_CHAT_ID)) {
        return new Response('OK');
      }
      const text = message.text.trim();
      const command = text.split(' ')[0].toLowerCase();
      const args = text.slice(command.length).trim();

      // Route by command
      switch (command) {
        case '/start':
        case '/help':
          await telegram.sendMessage(chatId, ResponseFormatter.formatHelp());
          break;

        case '/offset':
        case '/rolling':
        case '/takeout':
        case '/convert':
        case '/torque':
        case '/flange': {
          // Pass to calculator with command prefix
          const calcResult = GaugeCalculator.route(text);
          if (calcResult.result) {
            await telegram.sendMessage(chatId, ResponseFormatter.formatCalculation(calcResult.result, context));
          } else {
            await telegram.sendMessage(chatId, `⚠️ ${calcResult.error || 'Invalid input. See /help'}`);
          }
          break;
        }

        case '/g':
        case '/sop':
        case '/rn04':
        case '/ref': {
          // Knowledge search
          const query = args || text;

          // Filter by command type
          const storeFilter = command === '/sop' ? 'acco' :
                             command === '/rn04' ? 'rn04' :
                             command === '/ref' ? 'supabase' : 'all';

          await telegram.sendMessage(chatId, `🔍 Searching: "${query}"...`);

          const searchLimit = storeFilter === 'all' ? 3 : 10;
          const results = await knowledge.search(query, context, searchLimit);

          // Filter if specific store requested
          const filtered = storeFilter === 'all' ? results :
            results.filter(r => {
              if (storeFilter === 'acco') return r.source.toLowerCase().includes('acco');
              if (storeFilter === 'rn04') return r.source.toLowerCase().includes('rn04');
              if (storeFilter === 'supabase') return r.store === 'supabase';
              return true;
            });

          await telegram.sendMessage(chatId, ResponseFormatter.formatKnowledge(filtered.slice(0, 3), query, context));
          break;
        }

        default: {
          // Natural language — try calculator first, then knowledge
          const calcResult = GaugeCalculator.route(text);

          if (calcResult.result && calcResult.type !== 'unknown') {
            // It's a math question
            await telegram.sendMessage(chatId, ResponseFormatter.formatCalculation(calcResult.result, context));
          } else if (calcResult.type === 'error') {
            await telegram.sendMessage(chatId, `⚠️ ${calcResult.error || 'Invalid input. See /help'}`);
          } else {
            // It's a knowledge question
            await telegram.sendMessage(chatId, `🔍 Searching: "${text}"...`);

            const results = await knowledge.search(text, context, 3);
            await telegram.sendMessage(chatId, ResponseFormatter.formatKnowledge(results, text, context));
          }
          break;
        }
      }

      return new Response('OK');

    } catch (err: any) {
      console.error('Gauge error:', err);
      return new Response('Internal error', { status: 500 });
    }
  },
};

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) {
    difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return difference === 0;
}
