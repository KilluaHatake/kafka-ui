import { act, renderHook } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { TestQueryClientProvider } from 'lib/testHelpers';
import { useUpdateAppConfig } from 'lib/hooks/api/appConfig';

describe('appConfig hooks', () => {
  beforeEach(() => fetchMock.restore());

  it('useUpdateAppConfig preserves kafka settings and cluster approval metadata when updating a cluster', async () => {
    const existingConfig = {
      properties: {
        auth: { type: 'LDAP' },
        kafka: {
          adminClientTimeout: 10000,
          clusters: [
            {
              name: 'local-cluster',
              bootstrapServers: 'kafka-1:9092',
              kafkaConnect: [
                { name: 'connect-1', address: 'http://connect-1:8083' },
              ],
              approval: {
                enabled: true,
                approverRoles: ['Architect', 'Admin', 'QA'],
              },
              audit: { topicAuditEnabled: true },
            },
          ],
        },
      },
    };

    fetchMock.getOnce('/api/config', existingConfig);
    const putMock = fetchMock.putOnce('/api/config', 200);

    const { result } = renderHook(
      () => useUpdateAppConfig({ initialName: 'local-cluster' }),
      { wrapper: TestQueryClientProvider }
    );

    await act(async () => {
      await result.current.mutateAsync({
        name: 'local-cluster',
        bootstrapServers: 'kafka-1:9092,kafka-2:9092',
        kafkaConnect: [
          { name: 'connect-1', address: 'http://connect-1:8083' },
          { name: 'connect-2', address: 'http://connect-2:8083' },
        ],
      });
    });

    const putCalls = putMock.calls('/api/config', 'PUT');
    expect(putCalls).toHaveLength(1);
    const sentBody = JSON.parse(String(putCalls[0]?.[1]?.body));
    expect(sentBody.config.properties.kafka.adminClientTimeout).toBe(10000);
    expect(
      sentBody.config.properties.kafka.clusters[0].kafkaConnect
    ).toHaveLength(2);
    expect(sentBody.config.properties.kafka.clusters[0].approval).toEqual({
      enabled: true,
      approverRoles: ['Architect', 'Admin', 'QA'],
    });
    expect(sentBody.config.properties.kafka.clusters[0].audit).toEqual({
      topicAuditEnabled: true,
    });
  });
});
