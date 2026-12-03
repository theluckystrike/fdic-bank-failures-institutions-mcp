// Core FDIC BankFind Suite API logic shared by stdio and Cloudflare Worker entries.
import type { FetchText } from './types.js';

export const REPO = 'fdic-bank-failures-institutions-mcp';
export const BASE_URL = 'https://api.fdic.gov/banks';
export const BUNDLE_URL = `https://mcp.zovo.one/buy/bundle?src=gh.${REPO}`;
export const CHECK_URL = 'https://www.mcpstamp.com/check/';
export const SERVICES_URL = 'https://www.mcpstamp.com/services/#audit';
export const FREE_SERVERS_URL = 'https://www.mcpstamp.com/free-servers/';

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

interface FdicRow {
  data?: Record<string, unknown>;
  score?: number;
}

interface FdicResponse {
  meta?: {
    total?: number;
    parameters?: Record<string, unknown>;
    index?: { name?: string; createTimestamp?: string };
  };
  data?: FdicRow[];
}

function cleanFilterValue(raw: string): string {
  return raw.replace(/["\\:*?[\]{}()]/g, ' ').replace(/\s+/g, ' ').trim();
}

function clampLimit(limit: number | undefined, def = 10, max = 100): number {
  const n = limit ?? def;
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new InputError(`limit must be an integer between 1 and ${max}.`);
  }
  return n;
}

function validateCert(cert: number | string | undefined): string | undefined {
  if (cert === undefined || cert === null || cert === '') return undefined;
  const s = String(cert).trim();
  if (!/^\d{1,7}$/.test(s)) throw new InputError('cert must be a numeric FDIC certificate number (1 to 7 digits).');
  return s;
}

function validateState(state: string | undefined): string | undefined {
  if (!state) return undefined;
  const s = state.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(s)) throw new InputError('state must be a 2-letter U.S. state or territory code (e.g. "NY", "CA").');
  return s;
}

async function fetchFdic(fetchText: FetchText, path: string, params: Record<string, string | number | undefined>, cacheTtl = 1800): Promise<FdicResponse> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') qs.set(k, String(v));
  }
  const url = `${BASE_URL}/${path}?${qs.toString()}`;
  const raw = await fetchText(url, { cacheTtl });
  let parsed: FdicResponse;
  try {
    parsed = JSON.parse(raw) as FdicResponse;
  } catch {
    throw new Error('upstream FDIC API returned invalid JSON');
  }
  return parsed;
}

function fmtUsdThousands(val: unknown): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return 'n/a';
  const dollars = n * 1000;
  if (Math.abs(dollars) >= 1e12) return `$${(dollars / 1e12).toFixed(2)}T`;
  if (Math.abs(dollars) >= 1e9) return `$${(dollars / 1e9).toFixed(2)}B`;
  if (Math.abs(dollars) >= 1e6) return `$${(dollars / 1e6).toFixed(2)}M`;
  return `$${Math.round(dollars).toLocaleString('en-US')}`;
}

export interface SearchInstitutionsArgs {
  query?: string;
  cert?: number | string;
  state?: string;
  city?: string;
  active_only?: boolean;
  min_assets_thousands?: number;
  limit?: number;
}

export async function searchInstitutions(fetchText: FetchText, args: SearchInstitutionsArgs = {}) {
  const limit = clampLimit(args.limit, 10, 100);
  const cert = validateCert(args.cert);
  const state = validateState(args.state);
  const filters: string[] = [];

  if (args.active_only !== false) filters.push('ACTIVE:1');
  if (cert) filters.push(`CERT:${cert}`);
  if (state) filters.push(`STALP:${state}`);
  if (args.city) {
    const city = cleanFilterValue(args.city);
    if (city) filters.push(`CITY:"${city}"`);
  }
  if (args.min_assets_thousands !== undefined) {
    if (!Number.isFinite(args.min_assets_thousands) || args.min_assets_thousands < 0) {
      throw new InputError('min_assets_thousands must be a non-negative number.');
    }
    filters.push(`ASSET:[${Math.floor(args.min_assets_thousands)} TO *]`);
  }

  const search = args.query ? `NAME:${cleanFilterValue(args.query)}` : undefined;
  const fields = 'CERT,NAME,CITY,STALP,ZIP,ASSET,DEP,EQ,NETINC,ROA,ROE,ACTIVE,BKCLASS,CHARTER,REGAGNT,WEBADDR,ESTYMD,REPDTE';
  const res = await fetchFdic(fetchText, 'institutions', {
    search,
    filters: filters.join(' AND ') || undefined,
    fields,
    sort_by: 'ASSET',
    sort_order: 'DESC',
    limit,
  });

  const rows = (res.data ?? []).map((r) => {
    const d = r.data ?? {};
    return {
      cert: d.CERT ?? null,
      name: d.NAME ?? null,
      city: d.CITY ?? null,
      state: d.STALP ?? null,
      zip: d.ZIP ?? null,
      active: d.ACTIVE === 1,
      bank_class: d.BKCLASS ?? null,
      regulator: d.REGAGNT ?? null,
      assets_thousands_usd: d.ASSET ?? null,
      assets_formatted: fmtUsdThousands(d.ASSET),
      deposits_thousands_usd: d.DEP ?? null,
      deposits_formatted: fmtUsdThousands(d.DEP),
      equity_thousands_usd: d.EQ ?? null,
      net_income_thousands_usd: d.NETINC ?? null,
      roa_pct: d.ROA ?? null,
      roe_pct: d.ROE ?? null,
      established_date: d.ESTYMD ?? null,
      report_date: d.REPDTE ?? null,
      website: d.WEBADDR ?? null,
    };
  });

  const total = res.meta?.total ?? rows.length;
  const top = rows[0];
  const summary =
    rows.length === 0
      ? 'No FDIC-insured institutions matched the given filters.'
      : `Found ${total.toLocaleString('en-US')} FDIC institutions (showing ${rows.length}). Largest match: ${top.name} (CERT ${top.cert}, ${top.city}, ${top.state}, assets ${top.assets_formatted}).`;

  return {
    summary,
    source: 'FDIC BankFind Suite API (api.fdic.gov/banks/institutions)',
    total_matches: total,
    returned: rows.length,
    institutions: rows,
  };
}

export interface GetBankFinancialsArgs {
  cert: number | string;
  limit?: number;
}

export async function getBankFinancials(fetchText: FetchText, args: GetBankFinancialsArgs) {
  const cert = validateCert(args.cert);
  if (!cert) throw new InputError('cert (FDIC certificate number) is required.');
  const limit = clampLimit(args.limit, 4, 40);

  const fields = 'CERT,NAME,REPDTE,ASSET,DEP,DEPDOM,EQ,LNLSNET,NETINC,INTINC,EINTEXP,NIMY,ROA,ROE,IDT1CER,IDT1RWAJR,RBC1AAJ,LNATRES,NUMEMP';
  const res = await fetchFdic(fetchText, 'financials', {
    filters: `CERT:${cert}`,
    fields,
    sort_by: 'REPDTE',
    sort_order: 'DESC',
    limit,
  });

  const rows = (res.data ?? []).map((r) => {
    const d = r.data ?? {};
    return {
      cert: d.CERT ?? Number(cert),
      name: d.NAME ?? null,
      report_date: d.REPDTE ?? null,
      assets_thousands_usd: d.ASSET ?? null,
      assets_formatted: fmtUsdThousands(d.ASSET),
      deposits_thousands_usd: d.DEP ?? null,
      domestic_deposits_thousands_usd: d.DEPDOM ?? null,
      equity_thousands_usd: d.EQ ?? null,
      net_loans_thousands_usd: d.LNLSNET ?? null,
      loan_loss_allowance_thousands_usd: d.LNATRES ?? null,
      net_income_thousands_usd: d.NETINC ?? null,
      interest_income_thousands_usd: d.INTINC ?? null,
      interest_expense_thousands_usd: d.EINTEXP ?? null,
      net_interest_margin_pct: d.NIMY ?? null,
      roa_pct: d.ROA ?? null,
      roe_pct: d.ROE ?? null,
      tier1_leverage_ratio_pct: d.RBC1AAJ ?? null,
      cet1_ratio_pct: d.IDT1CER ?? null,
      employees: d.NUMEMP ?? null,
    };
  });

  const total = res.meta?.total ?? rows.length;
  const latest = rows[0];
  const summary =
    rows.length === 0
      ? `No FDIC quarterly financial records found for CERT ${cert}.`
      : `Retrieved ${rows.length} quarterly Call Report filings for ${latest.name ?? `CERT ${cert}`} (total available: ${total}). Latest report ${latest.report_date}: assets ${latest.assets_formatted}, ROA ${latest.roa_pct ?? 'n/a'}%, ROE ${latest.roe_pct ?? 'n/a'}%.`;

  return {
    summary,
    source: 'FDIC BankFind Suite API (api.fdic.gov/banks/financials)',
    cert: Number(cert),
    total_filings: total,
    returned: rows.length,
    financials: rows,
  };
}

export interface SearchBankFailuresArgs {
  query?: string;
  state?: string;
  year?: number;
  limit?: number;
}

export async function searchBankFailures(fetchText: FetchText, args: SearchBankFailuresArgs = {}) {
  const limit = clampLimit(args.limit, 10, 100);
  const state = validateState(args.state);
  const filters: string[] = [];

  if (state) filters.push(`PSTALP:${state}`);
  if (args.year !== undefined) {
    if (!Number.isInteger(args.year) || args.year < 1934 || args.year > 2030) {
      throw new InputError('year must be an integer between 1934 and 2030.');
    }
    filters.push(`FAILYR:${args.year}`);
  }

  const search = args.query ? `NAME:${cleanFilterValue(args.query)}` : undefined;
  const fields = 'CERT,NAME,CITYST,PSTALP,FAILDATE,FAILYR,QBFASSET,QBFDEP,COST,RESTYPE,FIN,SAVR,CHCLASS1';
  const res = await fetchFdic(fetchText, 'failures', {
    search,
    filters: filters.join(' AND ') || undefined,
    fields,
    sort_by: 'FAILDATE',
    sort_order: 'DESC',
    limit,
  });

  const rows = (res.data ?? []).map((r) => {
    const d = r.data ?? {};
    return {
      cert: d.CERT ?? null,
      name: d.NAME ?? null,
      city_state: d.CITYST ?? null,
      state: d.PSTALP ?? null,
      fail_date: d.FAILDATE ?? null,
      fail_year: d.FAILYR ?? null,
      assets_thousands_usd: d.QBFASSET ?? null,
      assets_formatted: fmtUsdThousands(d.QBFASSET),
      deposits_thousands_usd: d.QBFDEP ?? null,
      deposits_formatted: fmtUsdThousands(d.QBFDEP),
      estimated_cost_thousands_usd: d.COST ?? null,
      estimated_cost_formatted: fmtUsdThousands(d.COST),
      resolution_type: d.RESTYPE ?? null,
      fund: d.SAVR ?? null,
      charter_class: d.CHCLASS1 ?? null,
      fund_id: d.FIN ?? null,
    };
  });

  const total = res.meta?.total ?? rows.length;
  const latest = rows[0];
  const summary =
    rows.length === 0
      ? 'No FDIC bank failures matched the given filters.'
      : `Found ${total.toLocaleString('en-US')} FDIC bank failure records (showing ${rows.length}). Most recent: ${latest.name} (${latest.city_state}, failed ${latest.fail_date}, assets ${latest.assets_formatted}).`;

  return {
    summary,
    source: 'FDIC BankFind Suite API (api.fdic.gov/banks/failures)',
    total_matches: total,
    returned: rows.length,
    failures: rows,
  };
}

export interface GetBranchLocationsArgs {
  cert?: number | string;
  query?: string;
  state?: string;
  city?: string;
  zip?: string;
  limit?: number;
}

export async function getBranchLocations(fetchText: FetchText, args: GetBranchLocationsArgs = {}) {
  const limit = clampLimit(args.limit, 10, 100);
  const cert = validateCert(args.cert);
  const state = validateState(args.state);
  const filters: string[] = [];

  if (cert) filters.push(`CERT:${cert}`);
  if (state) filters.push(`STALP:${state}`);
  if (args.city) {
    const city = cleanFilterValue(args.city);
    if (city) filters.push(`CITY:"${city}"`);
  }
  if (args.zip) {
    const zip = args.zip.trim();
    if (!/^\d{5}$/.test(zip)) throw new InputError('zip must be a 5-digit U.S. ZIP code.');
    filters.push(`ZIP:${zip}`);
  }

  const search = args.query ? `NAME:${cleanFilterValue(args.query)}` : undefined;
  if (!search && filters.length === 0) {
    throw new InputError('Provide at least one filter: cert, query, state, city, or zip.');
  }

  const fields = 'CERT,NAME,OFFNAME,OFFNUM,MAINOFF,ADDRESS,CITY,STALP,ZIP,COUNTY,LATITUDE,LONGITUDE,SERVTYPE,ESTYMD';
  const res = await fetchFdic(fetchText, 'locations', {
    search,
    filters: filters.join(' AND ') || undefined,
    fields,
    limit,
  });

  const rows = (res.data ?? []).map((r) => {
    const d = r.data ?? {};
    return {
      cert: d.CERT ?? null,
      institution_name: d.NAME ?? null,
      office_name: d.OFFNAME ?? null,
      office_number: d.OFFNUM ?? null,
      is_main_office: d.MAINOFF === 1,
      address: d.ADDRESS ?? null,
      city: d.CITY ?? null,
      state: d.STALP ?? null,
      zip: d.ZIP ?? null,
      county: d.COUNTY ?? null,
      latitude: d.LATITUDE ?? null,
      longitude: d.LONGITUDE ?? null,
      service_type: d.SERVTYPE ?? null,
      established_date: d.ESTYMD ?? null,
    };
  });

  const total = res.meta?.total ?? rows.length;
  const summary =
    rows.length === 0
      ? 'No FDIC branch locations matched the given filters.'
      : `Found ${total.toLocaleString('en-US')} FDIC branch locations (showing ${rows.length}). First office: ${rows[0].office_name ?? rows[0].institution_name} in ${rows[0].city}, ${rows[0].state} ${rows[0].zip}.`;

  return {
    summary,
    source: 'FDIC BankFind Suite API (api.fdic.gov/banks/locations)',
    total_matches: total,
    returned: rows.length,
    locations: rows,
  };
}

export interface GetInstitutionHistoryArgs {
  cert?: number | string;
  query?: string;
  limit?: number;
}

export async function getInstitutionHistory(fetchText: FetchText, args: GetInstitutionHistoryArgs = {}) {
  const limit = clampLimit(args.limit, 10, 100);
  const cert = validateCert(args.cert);
  const search = args.query ? `INSTNAME:${cleanFilterValue(args.query)}` : undefined;
  if (!cert && !search) {
    throw new InputError('Provide either cert or query to look up institution history.');
  }

  const fields = 'CERT,INSTNAME,PCITY,PSTALP,EFFDATE,PROCDATE,CHANGECODE,CHANGECODE_DESC,ACQ_CERT,ACQ_INSTNAME,OUT_CERT,OUT_INSTNAME';
  const res = await fetchFdic(fetchText, 'history', {
    search,
    filters: cert ? `CERT:${cert}` : undefined,
    fields,
    sort_by: 'PROCDATE',
    sort_order: 'DESC',
    limit,
  });

  const rows = (res.data ?? []).map((r) => {
    const d = r.data ?? {};
    return {
      cert: d.CERT ?? null,
      institution_name: d.INSTNAME ?? null,
      city: d.PCITY ?? null,
      state: d.PSTALP ?? null,
      effective_date: d.EFFDATE ?? null,
      process_date: d.PROCDATE ?? null,
      change_code: d.CHANGECODE ?? null,
      change_description: d.CHANGECODE_DESC ?? null,
      acquiring_cert: d.ACQ_CERT ?? null,
      acquiring_institution: d.ACQ_INSTNAME ?? null,
      out_cert: d.OUT_CERT ?? null,
      out_institution: d.OUT_INSTNAME ?? null,
    };
  });

  const total = res.meta?.total ?? rows.length;
  const summary =
    rows.length === 0
      ? 'No FDIC structural history events matched the given criteria.'
      : `Found ${total.toLocaleString('en-US')} FDIC history events (showing ${rows.length}). Latest event: ${rows[0].change_description ?? `code ${rows[0].change_code}`} on ${rows[0].effective_date ?? rows[0].process_date}.`;

  return {
    summary,
    source: 'FDIC BankFind Suite API (api.fdic.gov/banks/history)',
    total_events: total,
    returned: rows.length,
    events: rows,
  };
}
