import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from 'styled-components';
import { UseQueryResult } from '@tanstack/react-query';
import { render } from 'lib/testHelpers';
import { darkTheme, theme } from 'theme/theme';
import Topology from 'components/Topology/Topology';
import useAppParams from 'lib/hooks/useAppParams';
import { ClusterTopology, useClusterTopology } from 'lib/hooks/api/topology';
import { ServerResponse } from 'lib/errorHandling';

jest.mock('lib/hooks/useAppParams');
jest.mock('lib/hooks/api/topology');

const buildTopologyQueryResult = (
  data: ClusterTopology
): UseQueryResult<ClusterTopology, ServerResponse> =>
  ({
    data,
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
  }) as unknown as UseQueryResult<ClusterTopology, ServerResponse>;

describe('Topology', () => {
  beforeEach(() => {
    jest.mocked(useAppParams).mockReturnValue({ clusterName: 'local' });
    jest.mocked(useClusterTopology).mockReturnValue(
      buildTopologyQueryResult({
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
            metadata: { partitions: 3, messages: 120 },
          },
          {
            id: 'topic:order-items',
            type: 'TOPIC',
            label: 'order-items',
            status: 'ACTIVE',
            metadata: { partitions: 6, messages: 450 },
          },
          {
            id: 'group:orders-cg',
            type: 'CONSUMER_GROUP',
            label: 'orders-cg',
            status: 'STABLE',
            metadata: { lag: 5 },
          },
          {
            id: 'group:analytics-cg',
            type: 'CONSUMER_GROUP',
            label: 'analytics-cg',
            status: 'STABLE',
            metadata: { lag: 0 },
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
            source: 'connect:c1/src-orders',
            target: 'topic:order-items',
            relation: 'PRODUCES',
          },
          {
            id: 'e3',
            source: 'topic:orders',
            target: 'group:orders-cg',
            relation: 'CONSUMES',
          },
          {
            id: 'e4',
            source: 'topic:order-items',
            target: 'group:analytics-cg',
            relation: 'CONSUMES',
          },
        ],
        totalNodes: 5,
        totalEdges: 4,
        truncated: false,
      })
    );
  });

  it('collapses source topics into a count node by default and expands on click', async () => {
    render(<Topology />);

    expect(
      screen.getByRole('img', { name: 'Cluster dataflow topology graph' })
    ).toBeInTheDocument();

    expect(
      screen.getByText('src-orders', { selector: 'text' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Expand 2 Topics/i })
    ).toBeInTheDocument();
    expect(
      screen.getByText('orders-cg', { selector: 'text' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('analytics-cg', { selector: 'text' })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('order-items', { selector: 'text' })
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: /Expand 2 Topics/i })
    );

    expect(
      screen.getByText('orders', { selector: 'text' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('order-items', { selector: 'text' })
    ).toBeInTheDocument();

    const inspector = screen.getByTestId('topology-inspector');
    expect(inspector).toHaveTextContent('2 Topics');
    expect(inspector).toHaveTextContent('orders-cg');
    expect(inspector).toHaveTextContent('analytics-cg');

    await userEvent.click(screen.getByText('orders-cg', { selector: 'text' }));

    expect(inspector).toHaveTextContent('orders-cg');
    expect(inspector).toHaveTextContent('CONSUMER_GROUP');
    expect(
      screen.getByRole('button', { name: 'Focus Lineage' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open Details' })
    ).toBeInTheDocument();
  });

  it('collapses expanded topics back to count summary when collapse header is clicked', async () => {
    render(<Topology />);

    await userEvent.click(
      screen.getByRole('button', { name: /Expand 2 Topics/i })
    );
    expect(
      screen.getByText('order-items', { selector: 'text' })
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: /Collapse 2 Topics/i })
    );
    expect(
      screen.queryByText('order-items', { selector: 'text' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Expand 2 Topics/i })
    ).toBeInTheDocument();
  });

  it('applies distinct light and dark theme surface and text colors', () => {
    const { container, unmount } = render(
      <ThemeProvider theme={theme}>
        <Topology />
      </ThemeProvider>
    );

    const lightTitle = screen.getByText('src-orders', { selector: 'text' });
    expect(lightTitle).toHaveAttribute('fill', theme.topology.nodeTitle);
    const lightRect = lightTitle.closest('g')?.querySelector('rect');
    expect(lightRect).toHaveAttribute('fill', theme.topology.nodeBackground);
    expect(container.firstChild).toBeTruthy();

    unmount();

    render(
      <ThemeProvider theme={darkTheme}>
        <Topology />
      </ThemeProvider>
    );

    const darkTitle = screen.getByText('src-orders', { selector: 'text' });
    expect(darkTitle).toHaveAttribute('fill', darkTheme.topology.nodeTitle);
    const darkRect = darkTitle.closest('g')?.querySelector('rect');
    expect(darkRect).toHaveAttribute('fill', darkTheme.topology.nodeBackground);
    expect(darkTheme.layout.mainBackgroundColor).toBe(
      darkTheme.default.backgroundColor
    );
  });

  it('filters search and consumer group visibility locally without changing fetch query params', async () => {
    render(<Topology />);

    expect(jest.mocked(useClusterTopology)).toHaveBeenCalledWith({
      clusterName: 'local',
    });

    await userEvent.type(
      screen.getByLabelText('Filter topology nodes'),
      'order-items'
    );

    expect(
      screen.getByText('order-items', { selector: 'text' })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('orders', { selector: 'text' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('analytics-cg', { selector: 'text' })
    ).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('Include Consumer Groups'));
    expect(
      screen.queryByText('analytics-cg', { selector: 'text' })
    ).not.toBeInTheDocument();

    expect(jest.mocked(useClusterTopology)).toHaveBeenLastCalledWith({
      clusterName: 'local',
    });
  });
});
