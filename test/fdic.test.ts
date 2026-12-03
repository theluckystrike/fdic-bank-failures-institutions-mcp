import { describe, expect, it } from 'vitest';
import {
  getBankFinancials,
  getBranchLocations,
  getInstitutionHistory,
  InputError,
  searchBankFailures,
  searchInstitutions,
} from '../src/core.js';
import worker, { normalizeProtocolVersion } from '../src/worker.js';
import type { FetchText } from '../src/types.js';

const mockFetch = (payload: unknown): FetchText => async () => JSON.stringify(payload);

describe('FDIC core tools', () => {
  it('searches active FDIC institutions and formats assets', async () => {
    let seenUrl = '';
    const fetchText: FetchText = async (url) => {
      seenUrl = url;
      return JSON.stringify({
        meta: { total: 2 },
        data: [
          {
            data: {
              CERT: 628,
              NAME: 'JPMorgan Chase Bank, National Association',
              CITY: 'Columbus',
              STALP: 'OH',
              ASSET: 3500000000,
              DEP: 2500000000,
              ACTIVE: 1,
              BKCLASS: 'N',
            },
          },
        ],
      });
    };

    const res = await searchInstitutions(fetchText, { query: 'Chase', state: 'oh', limit: 5 });
    expect(seenUrl).toContain('api.fdic.gov/banks/institutions');
    expect(seenUrl).toContain('ACTIVE%3A1');
    expect(seenUrl).toContain('STALP%3AOH');
    expect(res.total_matches).toBe(2);
    expect(res.institutions[0].assets_formatted).toBe('$3.50T');
    expect(res.institutions[0].active).toBe(true);
  });

  it('rejects invalid state codes and cert numbers', async () => {
    await expect(searchInstitutions(mockFetch({}), { state: 'NEWYORK' })).rejects.toThrow(InputError);
    await expect(searchInstitutions(mockFetch({}), { cert: 'abc' })).rejects.toThrow(InputError);
  });

  it('fetches quarterly Call Report financials by CERT', async () => {
    const res = await getBankFinancials(
      mockFetch({
        meta: { total: 120 },
        data: [
          {
            data: {
              CERT: 628,
              NAME: 'JPMorgan Chase Bank, National Association',
              REPDTE: '20260630',
              ASSET: 3600000000,
              DEP: 2550000000,
              ROA: 1.42,
              ROE: 15.8,
              RBC1AAJ: 9.1,
            },
          },
        ],
      }),
      { cert: 628, limit: 2 }
    );
    expect(res.cert).toBe(628);
    expect(res.financials[0].roa_pct).toBe(1.42);
    expect(res.summary).toContain('JPMorgan Chase Bank');
  });

  it('searches FDIC bank failures by year and state', async () => {
    let seenUrl = '';
    const fetchText: FetchText = async (url) => {
      seenUrl = url;
      return JSON.stringify({
        meta: { total: 1 },
        data: [
          {
            data: {
              CERT: 24735,
              NAME: 'Silicon Valley Bank',
              CITYST: 'SANTA CLARA, CA',
              PSTALP: 'CA',
              FAILDATE: '3/10/2023',
              FAILYR: 2023,
              QBFASSET: 209000000,
              QBFDEP: 175400000,
              COST: 20000000,
              RESTYPE: 'FAILURE',
            },
          },
        ],
      });
    };

    const res = await searchBankFailures(fetchText, { state: 'ca', year: 2023, limit: 5 });
    expect(seenUrl).toContain('PSTALP%3ACA');
    expect(seenUrl).toContain('FAILYR%3A2023');
    expect(res.failures[0].assets_formatted).toBe('$209.00B');
  });

  it('rejects out-of-range failure years', async () => {
    await expect(searchBankFailures(mockFetch({}), { year: 1899 })).rejects.toThrow(InputError);
  });

  it('retrieves branch locations and validates ZIP code', async () => {
    await expect(getBranchLocations(mockFetch({}), {})).rejects.toThrow(InputError);
    await expect(getBranchLocations(mockFetch({}), { zip: '123' })).rejects.toThrow(InputError);

    const res = await getBranchLocations(
      mockFetch({
        meta: { total: 42 },
        data: [
          {
            data: {
              CERT: 628,
              NAME: 'JPMorgan Chase Bank',
              OFFNAME: 'Park Avenue Main',
              MAINOFF: 1,
              CITY: 'New York',
              STALP: 'NY',
              ZIP: '10017',
            },
          },
        ],
      }),
      { cert: 628, zip: '10017' }
    );
    expect(res.locations[0].is_main_office).toBe(true);
    expect(res.locations[0].zip).toBe('10017');
  });

  it('retrieves structural institution history', async () => {
    await expect(getInstitutionHistory(mockFetch({}), {})).rejects.toThrow(InputError);

    const res = await getInstitutionHistory(
      mockFetch({
        meta: { total: 5 },
        data: [
          {
            data: {
              CERT: 628,
              INSTNAME: 'JPMorgan Chase Bank, National Association',
              EFFDATE: '05/01/2023',
              CHANGECODE: 221,
              CHANGECODE_DESC: 'Merger / Acquisition',
            },
          },
        ],
      }),
      { cert: 628 }
    );
    expect(res.total_events).toBe(5);
    expect(res.events[0].change_description).toBe('Merger / Acquisition');
  });

  it('throws on invalid JSON from upstream', async () => {
    const badFetch: FetchText = async () => 'not-json';
    await expect(searchInstitutions(badFetch, {})).rejects.toThrow(/invalid JSON/i);
  });
});

describe('Worker HTTP and MCP protocol', () => {
  it('normalizes future MCP protocol version 2026-07-28 down to latest supported', () => {
    const req = new Request('https://example.com/mcp', {
      method: 'POST',
      headers: { 'mcp-protocol-version': '2026-07-28' },
    });
    const norm = normalizeProtocolVersion(req);
    expect(norm.headers.get('mcp-protocol-version')).toBe('2025-11-25');
  });

  it('serves /health, /, OPTIONS, and 405 on GET /mcp', async () => {
    const health = await worker.fetch(new Request('https://example.com/health'));
    expect(health.status).toBe(200);
    const body = (await health.json()) as { ok: boolean; name: string };
    expect(body.ok).toBe(true);
    expect(body.name).toBe('fdic-bank-failures-institutions-mcp');

    const home = await worker.fetch(new Request('https://example.com/'));
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('fdic-bank-failures-institutions-mcp');

    const opt = await worker.fetch(new Request('https://example.com/mcp', { method: 'OPTIONS' }));
    expect(opt.status).toBe(204);

    const getMcp = await worker.fetch(new Request('https://example.com/mcp', { method: 'GET' }));
    expect(getMcp.status).toBe(405);
  });

  it('handles MCP initialize and tools/list over Streamable HTTP', async () => {
    const initRes = await worker.fetch(
      new Request('https://example.com/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2026-07-28',
            capabilities: {},
            clientInfo: { name: 'vitest', version: '1.0' },
          },
        }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    expect(initJson.result.serverInfo.name).toBe('fdic-bank-failures-institutions-mcp');

    const listRes = await worker.fetch(
      new Request('https://example.com/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> } };
    expect(listJson.result.tools).toHaveLength(5);
    expect(listJson.result.tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });
});
