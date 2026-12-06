import { describe, expect, it } from 'vitest';
import { agentCard, route } from '../../src/api/wellknown';
import { paymentOptions } from '../../src/payments/options';

describe('/.well-known/agent.json', () => {
  it('builds an A2A card with skills, prices, Hedera-only payment networks and ENS', () => {
    const card = agentCard({
      baseUrl: 'https://phlux.example',
      options: paymentOptions('testnet'),
      payTo: '0.0.1001',
    });
    expect(card).toMatchObject({
      name: 'Phlux',
      url: 'https://phlux.example/v1',
      'x-ens': 'phluxtrade.eth',
    });
    expect(card.skills.map((s) => s.id)).toEqual(['buy', 'quote', 'quote-preview']);
    expect(card['x-x402'].pricingUsd['GET /v1/preview/quote']).toBe(0);
    expect(card['x-x402'].pricingUsd['GET /v1/quote']).toBe(0.01);
    expect(card['x-x402'].accepts.map((a) => [a.network, a.asset])).toEqual([
      ['hedera:testnet', 'USDC'],
      ['hedera:testnet', 'HBAR'],
    ]);
  });

  it('is served free at /.well-known/agent.json', async () => {
    expect(route.basePath).toBe('/.well-known');
    const res = await route.app.request('http://localhost/agent.json');
    expect(res.status).toBe(200);
    const card = (await res.json()) as ReturnType<typeof agentCard>;
    expect(card.url).toBe('http://localhost/v1');
    expect(card.capabilities.extensions[0]?.required).toBe(true);
  });
});
