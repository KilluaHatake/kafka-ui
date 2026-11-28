import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from 'lib/testHelpers';
import Topology from 'components/Topology/Topology';
import useAppParams from 'lib/hooks/useAppParams';
import { useClusterTopology } from 'lib/hooks/api/topology';

jest.mock('lib/hooks/useAppParams');
jest.mock('lib/hooks/api/topology');

describe('Topology', () => {
  beforeEach(() => {
    jest.mocked(useAppParams).mockReturnValue({ clusterName: 'local' });
    jest.mocked(useClusterTopology).mockReturnValue({
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
      data: {
        nodes: [
          {
            id: 'connect:c1/src-orders',
            type: 'CONNECT_CONNECTOR',
            label: 'src-orders',
            status: 'RUNNING',
            metadata: { connect: 'c1', connectorType: 'SOURCE' },
          },
          {
            id: 'topic:orders',
            type: 'TOPIC',
            label: 'orders',
            status: 'ACTIVE',
            metadata: { partitions: 3 },
          },
          {
            id: 'group:orders-cg',
            type: 'CONSUMER_GROUP',
            label: 'orders-cg',
            status: 'STABLE',
            metadata: { lag: 5 },
          },
        ],
        edges: [
          {
            id: 'e1',
            source: 'connect:c1/src-orders',
            target: 'topic:orders',
            relation: 'PRODUCES',
          },
          {
            id: 'e2',
            source: 'topic:orders',
            target: 'group:orders-cg',
            relation: 'CONSUMES',
          },
        ],
        totalNodes: 3,
        totalEdges: 2,
        truncated: false,
      },
    } as never);
  });

  it('renders graph nodes and updates inspector panel on click', async () => {
    render(<Topology />);

    expect(
      screen.getByRole('img', { name: 'Cluster dataflow topology graph' })
    ).toBeInTheDocument();

    await userEvent.click(screen.getByText('orders-cg'));

    const inspector = screen.getByTestId('topology-inspector');
    expect(inspector).toHaveTextContent('orders-cg');
    expect(inspector).toHaveTextContent('CONSUMER_GROUP');
    expect(
      screen.getByRole('button', { name: 'Focus Lineage' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open Details' })
    ).toBeInTheDocument();
  });
});
