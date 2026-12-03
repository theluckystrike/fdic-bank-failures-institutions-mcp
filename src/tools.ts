// Tool registry shared by the stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  getBankFinancials,
  getBranchLocations,
  getInstitutionHistory,
  InputError,
  REPO,
  searchBankFailures,
  searchInstitutions,
} from './core.js';
import type { FetchText } from './types.js';

export const VERSION = '1.0.0';

export const META = {
  alias: 'fdic-bank-failures-institutions',
  metaDescription:
    'Live FDIC BankFind Suite MCP server for U.S. bank institutions, quarterly Call Report financials, failed bank records, branch locations, and structural history.',
  intro:
    'Live FDIC-insured U.S. bank profiles, quarterly Call Report financial statements, failed bank records, branch locations, and structural change history read directly from the official FDIC BankFind Suite API.',
};

export const TOOL_INFO = [
  {
    name: 'search_institutions',
    blurb: 'Search FDIC-insured U.S. banks and thrifts by name, state, city, active status, minimum assets, or FDIC CERT number.',
  },
  {
    name: 'get_bank_financials',
    blurb: 'Fetch quarterly FDIC Call Report financials including assets, deposits, equity, net income, ROA, ROE, and Tier 1 capital ratios by CERT number.',
  },
  {
    name: 'search_bank_failures',
    blurb: 'Search the official FDIC Failed Bank List by bank name, state, or failure year, sorted newest failure first.',
  },
  {
    name: 'get_branch_locations',
    blurb: 'Look up FDIC-insured bank branch offices and main offices by CERT number, institution name, state, city, or ZIP code.',
  },
  {
    name: 'get_institution_history',
    blurb: 'Retrieve FDIC structural change history including mergers, acquisitions, charter conversions, and name changes by CERT or name.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: Record<string, unknown> & { summary: string }) {
  return {
    content: [{ type: 'text' as const, text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${e instanceof InputError ? 'Error' : 'Upstream FDIC API error'}: ${msg}` }],
  };
}

const wrap = <A>(fn: (a: A) => Promise<Record<string, unknown> & { summary: string }>) => async (a: A) => {
  try {
    return ok(await fn(a));
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText: FetchText): McpServer {
  const server = new McpServer({ name: REPO, version: VERSION });

  server.registerTool(
    'search_institutions',
    {
      title: 'Search FDIC-insured U.S. banks',
      description:
        'Search FDIC-insured U.S. banks and thrifts sorted by total assets descending. Filter by institution name, FDIC CERT number, state, city, active status, or minimum asset size (in thousands of USD).',
      inputSchema: {
        query: z.string().optional().describe('Institution name search string (e.g. "Chase", "Wells Fargo", "Silicon Valley").'),
        cert: z.union([z.number().int(), z.string()]).optional().describe('Exact FDIC certificate number (e.g. 628 or "628").'),
        state: z.string().optional().describe('2-letter U.S. state or territory code (e.g. "NY", "CA", "TX").'),
        city: z.string().optional().describe('City name (e.g. "New York", "San Francisco").'),
        active_only: z.boolean().optional().describe('If true (default), return only currently active institutions. Set false to include inactive banks.'),
        min_assets_thousands: z.number().min(0).optional().describe('Minimum total assets in thousands of USD (e.g. 10000000 for $10B+).'),
        limit: z.number().int().min(1).max(100).optional().describe('Maximum institutions to return (1 to 100). Default 10.'),
      },
      annotations: { title: 'Search FDIC-insured U.S. banks', ...RO },
    },
    wrap((a: any) => searchInstitutions(fetchText, a))
  );

  server.registerTool(
    'get_bank_financials',
    {
      title: 'Get FDIC quarterly bank financials',
      description:
        'Retrieve quarterly Call Report / Statistics on Depository Institutions (SDI) financial metrics for a U.S. bank by FDIC CERT number, sorted newest quarter first.',
      inputSchema: {
        cert: z.union([z.number().int(), z.string()]).describe('FDIC certificate number (e.g. 628 for JPMorgan Chase Bank, N.A.).'),
        limit: z.number().int().min(1).max(40).optional().describe('Number of quarterly filings to return (1 to 40). Default 4.'),
      },
      annotations: { title: 'Get FDIC quarterly bank financials', ...RO },
    },
    wrap((a: any) => getBankFinancials(fetchText, a))
  );

  server.registerTool(
    'search_bank_failures',
    {
      title: 'Search FDIC failed banks list',
      description:
        'Search historical and recent U.S. bank failures tracked by the FDIC, sorted by failure date descending. Returns total assets, deposits, estimated DIF cost, and resolution type.',
      inputSchema: {
        query: z.string().optional().describe('Failed bank name search string (e.g. "Signature", "First Republic", "Silicon Valley").'),
        state: z.string().optional().describe('2-letter U.S. state code (e.g. "CA", "NY", "IL").'),
        year: z.number().int().min(1934).max(2030).optional().describe('4-digit failure year (e.g. 2023, 2024, 2025).'),
        limit: z.number().int().min(1).max(100).optional().describe('Maximum failure records to return (1 to 100). Default 10.'),
      },
      annotations: { title: 'Search FDIC failed banks list', ...RO },
    },
    wrap((a: any) => searchBankFailures(fetchText, a))
  );

  server.registerTool(
    'get_branch_locations',
    {
      title: 'Get FDIC bank branch locations',
      description:
        'Look up physical branch offices and main offices of FDIC-insured institutions by CERT number, institution name, state, city, or 5-digit ZIP code.',
      inputSchema: {
        cert: z.union([z.number().int(), z.string()]).optional().describe('FDIC certificate number (e.g. 628).'),
        query: z.string().optional().describe('Institution name search string.'),
        state: z.string().optional().describe('2-letter U.S. state code (e.g. "CA", "NY").'),
        city: z.string().optional().describe('City name.'),
        zip: z.string().optional().describe('5-digit U.S. ZIP code (e.g. "10017").'),
        limit: z.number().int().min(1).max(100).optional().describe('Maximum branch locations to return (1 to 100). Default 10.'),
      },
      annotations: { title: 'Get FDIC bank branch locations', ...RO },
    },
    wrap((a: any) => getBranchLocations(fetchText, a))
  );

  server.registerTool(
    'get_institution_history',
    {
      title: 'Get FDIC bank structural history',
      description:
        'Fetch structural change events (mergers, acquisitions, charter changes, name changes, and reorganizations) for an FDIC-insured bank by CERT number or name.',
      inputSchema: {
        cert: z.union([z.number().int(), z.string()]).optional().describe('FDIC certificate number (e.g. 628).'),
        query: z.string().optional().describe('Institution name search string.'),
        limit: z.number().int().min(1).max(100).optional().describe('Maximum history events to return (1 to 100). Default 10.'),
      },
      annotations: { title: 'Get FDIC bank structural history', ...RO },
    },
    wrap((a: any) => getInstitutionHistory(fetchText, a))
  );

  return server;
}
