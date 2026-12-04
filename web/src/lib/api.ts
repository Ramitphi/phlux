// Typed client for the Phlux agent HTTP API (agent/). The web app is just one client
// of that API; other agents pay via x402, the UI authenticates with an owner signature.
// When the API is unreachable (or NEXT_PUBLIC_USE_MOCKS=true) calls resolve to mocks
// and the result is flagged `demo: true` so the UI can show a "demo data" badge.
import type { ChainKey, DecisionRecord, PolicyConfig, RankedVenue, Side } from '@phlux/config';
import * as mocks from './mocks';

export interface QuoteResponse {
  asset: string;
  side: Side;
  notionalUsd: number;
  referencePrice?: number;
  venues: RankedVenue[];
}

/** Owner authorisation: an EIP-191 signature over `message` by `owner`. */
export interface OwnerAuth {
  owner: `0x${string}`;
  message: string;
  signature: `0x${string}`;
}

export interface CreateAgentRequest {
  handle: string;
  owner: `0x${string}`;
  /** true = predict ENS name + vault address, write nothing. */
  dryRun?: boolean;
  policy?: Partial<PolicyConfig>;
  auth?: OwnerAuth;
}

export interface AgentInfo {
  ens: string;
  handle: string;
  owner: `0x${string}`;
  /** CREATE2 vault address, identical on every EVM chain. */
  vaultAddress: `0x${string}`;
  chains: ChainKey[];
  hcsTopicId?: string;
  policy?: PolicyConfig;
  status: 'predicted' | 'created';
}

export interface IntentRequest {
  ens: string;
  text: string;
  auth?: OwnerAuth;
}

export interface IntentResponse {
  id: string;
  decision: DecisionRecord;
  quotes: QuoteResponse;
}

export interface Holding {
  chain: ChainKey;
  symbol: string;
  amount: string;
  valueUsd: number;
}

export interface Portfolio {
  ens: string;
  totalUsd: number;
  holdings: Holding[];
}

export interface Result<T> {
  data: T;
  demo: boolean;
}

export interface ApiClientOptions {
  baseUrl?: string;
  useMocks?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createApiClient(opts: ApiClientOptions = {}) {
  const baseUrl = (opts.baseUrl ?? '').replace(/\/$/, '');
  const forceMocks = opts.useMocks || !baseUrl;
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = opts.timeoutMs ?? 5000;

  async function call<T>(
    path: string,
    init: RequestInit | undefined,
    mock: () => T,
  ): Promise<Result<T>> {
    if (forceMocks) return { data: mock(), demo: true };
    try {
      const res = await doFetch(`${baseUrl}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', ...init?.headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        // 4xx = the API answered and said no: surface it. 5xx = treat as offline.
        if (res.status < 500) throw new ApiError(res.status, await res.text());
        return { data: mock(), demo: true };
      }
      return { data: (await res.json()) as T, demo: false };
    } catch (e) {
      if (e instanceof ApiError) throw e;
      return { data: mock(), demo: true };
    }
  }

  const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });
  const enc = encodeURIComponent;

  return {
    getQuote: (asset: string, side: Side, notionalUsd: number) =>
      call<QuoteResponse>(
        `/v1/quote?asset=${enc(asset)}&side=${side}&notionalUsd=${notionalUsd}`,
        undefined,
        () => mocks.quote(asset, side, notionalUsd),
      ),
    createAgent: (req: CreateAgentRequest) =>
      call<AgentInfo>('/v1/agents', post(req), () =>
        mocks.agent(req.handle, req.owner, !req.dryRun),
      ),
    submitIntent: (req: IntentRequest) =>
      call<IntentResponse>('/v1/intents', post(req), () => mocks.intent(req.ens, req.text)),
    getAgent: (ens: string) =>
      call<AgentInfo>(`/v1/agents/${enc(ens)}`, undefined, () => mocks.agentByEns(ens)),
    getPortfolio: (ens: string) =>
      call<Portfolio>(`/v1/agents/${enc(ens)}/portfolio`, undefined, () => mocks.portfolio(ens)),
    getDecisions: (ens: string) =>
      call<DecisionRecord[]>(`/v1/agents/${enc(ens)}/decisions`, undefined, () =>
        mocks.decisions(ens),
      ),
  };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: string,
  ) {
    super(`Agent API ${status}: ${body.slice(0, 200)}`);
  }
}

export type ApiClient = ReturnType<typeof createApiClient>;

export const api = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_AGENT_API_URL,
  useMocks: process.env.NEXT_PUBLIC_USE_MOCKS === 'true',
});
