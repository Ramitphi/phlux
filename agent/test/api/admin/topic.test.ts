import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
vi.mock('@hashgraph/sdk', () => {
  const client = { setOperator: () => client };
  class TopicCreateTransaction {
    setTopicMemo(m: string) {
      calls.push(`memo:${m}`);
      return this;
    }
    setSubmitKey() {
      calls.push('submitKey');
      return this;
    }
    setAdminKey() {
      calls.push('adminKey');
      return this;
    }
    async execute() {
      return { getReceipt: async () => ({ topicId: { toString: () => '0.0.42' } }) };
    }
  }
  class TopicMessageSubmitTransaction {
    setTopicId(t: string) {
      calls.push(`topic:${t}`);
      return this;
    }
    setMessage() {
      return this;
    }
    async execute() {
      return { getReceipt: async () => ({ topicSequenceNumber: { toString: () => '1' } }) };
    }
  }
  return {
    AccountId: { fromString: (s: string) => s },
    PrivateKey: { fromStringECDSA: () => ({ publicKey: 'pub' }) },
    Client: { forMainnet: () => client, forTestnet: () => client },
    TopicCreateTransaction,
    TopicMessageSubmitTransaction,
  };
});

const { sdkTopicAdmin, helloMessage } = await import('../../../src/hedera/hcs/topic');

describe('sdkTopicAdmin (mocked SDK)', () => {
  beforeEach(() => void (calls.length = 0));

  it('creates a topic with the operator as submit key; admin key only when asked', async () => {
    const admin = sdkTopicAdmin('testnet', '0.0.1', 'aa');
    expect(await admin.createTopic('phlux decisions v1')).toBe('0.0.42');
    expect(calls).toEqual(['memo:phlux decisions v1', 'submitKey']);
    await admin.createTopic('m', { adminKey: true });
    expect(calls).toContain('adminKey');
  });

  it('submits raw bytes and returns the sequence number', async () => {
    const admin = sdkTopicAdmin('mainnet', '0.0.1', 'aa');
    expect(await admin.submitRaw('0.0.42', new Uint8Array([1]))).toEqual({ sequenceNumber: 1 });
    expect(calls).toEqual(['topic:0.0.42']);
  });

  it('helloMessage shape', () => {
    expect(helloMessage('phlux.eth', new Date(0))).toEqual({
      v: 1,
      kind: 'hello',
      agent: 'phlux.eth',
      ts: '1970-01-01T00:00:00.000Z',
    });
  });
});
