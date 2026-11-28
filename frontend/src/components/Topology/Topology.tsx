import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import useAppParams from 'lib/hooks/useAppParams';
import {
  ClusterNameRoute,
  clusterConnectConnectorPath,
  clusterConsumerGroupDetailsPath,
  clusterTopicPath,
} from 'lib/paths';
import { buildPageTitle } from 'lib/pageTitles';
import ResourcePageHeading from 'components/common/ResourcePageHeading/ResourcePageHeading';
import PageLoader from 'components/common/PageLoader/PageLoader';
import { Button } from 'components/common/Button/Button';
import Input from 'components/common/Input/Input';
import { Tag } from 'components/common/Tag/Tag.styled';
import {
  TopologyEdge,
  TopologyNode,
  useClusterTopology,
} from 'lib/hooks/api/topology';

import * as S from './Topology.styled';

interface PositionedNode {
  node: TopologyNode;
  column: number;
  x: number;
  y: number;
}

const NODE_WIDTH = 210;
const NODE_HEIGHT = 56;
const COL_GAP = 100;
const ROW_GAP = 22;

const getColumnForNode = (
  node: TopologyNode,
  dlqTargets: Set<string>
): number => {
  if (
    node.type === 'CONNECT_CONNECTOR' &&
    node.metadata?.connectorType === 'SOURCE'
  ) {
    return 0;
  }
  if (node.type === 'FLINK_JOB' || node.type === 'REDPANDA_STREAM') {
    return 0;
  }
  if (node.type === 'TOPIC') {
    const isDlq = Boolean(node.metadata?.dlq) || dlqTargets.has(node.id);
    return isDlq ? 3 : 1;
  }
  return 2;
};

const getNodeAccent = (node: TopologyNode): string => {
  const status = (node.status || '').toUpperCase();
  if (status === 'FAILED' || status === 'TASK_FAILED' || status === 'DEAD') {
    return '#e5484d';
  }
  if (status === 'DLQ' || status === 'PAUSED' || status === 'UNASSIGNED') {
    return '#f5a623';
  }
  if (node.type === 'CONNECT_CONNECTOR') {
    return '#7c5dfa';
  }
  if (node.type === 'CONSUMER_GROUP') {
    return '#2e9f6b';
  }
  return '#2f80ed';
};

const getEdgeStroke = (edge: TopologyEdge): string => {
  if (edge.relation === 'ROUTES_DLQ') return '#e5484d';
  if (edge.relation === 'PRODUCES') return '#2f80ed';
  return '#2e9f6b';
};

const getTargetLink = (
  clusterName: string,
  node: TopologyNode
): string | null => {
  if (node.type === 'TOPIC') {
    return clusterTopicPath(clusterName, node.label);
  }
  if (node.type === 'CONSUMER_GROUP') {
    return clusterConsumerGroupDetailsPath(clusterName, node.label);
  }
  if (node.type === 'CONNECT_CONNECTOR') {
    const connectName = String(node.metadata?.connect || '');
    if (connectName) {
      return clusterConnectConnectorPath(clusterName, connectName, node.label);
    }
  }
  return null;
};

const Topology: React.FC = () => {
  const { clusterName } = useAppParams<ClusterNameRoute>();
  const [search, setSearch] = useState('');
  const [focusNodeId, setFocusNodeId] = useState<string | undefined>(undefined);
  const [includeConsumerGroups, setIncludeConsumerGroups] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const { data, isLoading, isError, error, refetch } = useClusterTopology({
    clusterName,
    focusNodeId,
    depth: 2,
    search,
    includeConsumerGroups,
  });

  const layout = useMemo(() => {
    const nodes = data?.nodes ?? [];
    const edges = data?.edges ?? [];
    const dlqTargets = new Set(
      edges.filter((e) => e.relation === 'ROUTES_DLQ').map((e) => e.target)
    );

    const columns: Record<number, TopologyNode[]> = {
      0: [],
      1: [],
      2: [],
      3: [],
    };
    nodes.forEach((n) => {
      const col = getColumnForNode(n, dlqTargets);
      columns[col].push(n);
    });

    const positionedMap: Record<string, PositionedNode> = {};
    let maxRows = 1;
    Object.entries(columns).forEach(([colKey, colNodes]) => {
      const col = Number(colKey);
      maxRows = Math.max(maxRows, colNodes.length);
      colNodes.forEach((node, rowIdx) => {
        positionedMap[node.id] = {
          node,
          column: col,
          x: 24 + col * (NODE_WIDTH + COL_GAP),
          y: 28 + rowIdx * (NODE_HEIGHT + ROW_GAP),
        };
      });
    });

    const activeCols = Object.values(columns).filter(
      (c) => c.length > 0
    ).length;
    const width = Math.max(
      760,
      Math.max(activeCols, 3) * (NODE_WIDTH + COL_GAP)
    );
    const height = Math.max(360, 64 + maxRows * (NODE_HEIGHT + ROW_GAP));

    return { positionedMap, width, height, edges };
  }, [data]);

  const selectedNode = useMemo(
    () => (data?.nodes ?? []).find((n) => n.id === selectedNodeId) ?? null,
    [data, selectedNodeId]
  );

  const detailsLink = selectedNode
    ? getTargetLink(clusterName, selectedNode)
    : null;

  return (
    <S.Container>
      <ResourcePageHeading
        text="Dataflow Topology"
        documentTitle={buildPageTitle('Dataflow Topology', clusterName)}
      >
        <Button buttonSize="M" buttonType="secondary" onClick={() => refetch()}>
          Refresh
        </Button>
      </ResourcePageHeading>

      <S.Toolbar>
        <div style={{ minWidth: '280px' }}>
          <Input
            type="text"
            aria-label="Filter topology nodes"
            placeholder="Filter by topic, consumer group, or connector..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <S.FilterGroup>
          <input
            type="checkbox"
            checked={includeConsumerGroups}
            onChange={(e) => setIncludeConsumerGroups(e.target.checked)}
          />
          Include Consumer Groups
        </S.FilterGroup>
        {focusNodeId && (
          <Button
            buttonSize="S"
            buttonType="secondary"
            onClick={() => setFocusNodeId(undefined)}
          >
            Clear Focus ({focusNodeId})
          </Button>
        )}
      </S.Toolbar>

      <S.Legend>
        <span>Blue solid: Produces</span>
        <span>Green solid: Consumes</span>
        <span>Red dashed: Dead-Letter Queue (DLQ)</span>
        <span>Click any node to inspect or focus its 2-hop lineage</span>
      </S.Legend>

      {data?.truncated && (
        <S.Banner>
          Showing first {data.nodes.length} of {data.totalNodes} accessible
          nodes. Filter or click Focus on a node to narrow scope.
        </S.Banner>
      )}

      {isLoading && <PageLoader />}
      {isError && (
        <S.Banner>
          {error?.message || 'Unable to load cluster topology'}
        </S.Banner>
      )}

      {!isLoading && data && (
        <S.Workspace>
          <S.CanvasWrapper>
            {data.nodes.length === 0 ? (
              <div style={{ padding: '24px', fontSize: '14px' }}>
                No matching topics, consumer groups, or connectors found.
              </div>
            ) : (
              <svg
                width={layout.width}
                height={layout.height}
                role="img"
                aria-label="Cluster dataflow topology graph"
              >
                <defs>
                  <marker
                    id="arrow-default"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#6b7280" />
                  </marker>
                </defs>

                {layout.edges.map((edge) => {
                  const src = layout.positionedMap[edge.source];
                  const dst = layout.positionedMap[edge.target];
                  if (!src || !dst) return null;
                  const x1 = src.x + NODE_WIDTH;
                  const y1 = src.y + NODE_HEIGHT / 2;
                  const x2 = dst.x;
                  const y2 = dst.y + NODE_HEIGHT / 2;
                  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
                  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${
                    x2 - dx
                  } ${y2}, ${x2} ${y2}`;
                  const isHighlighted =
                    !selectedNodeId ||
                    edge.source === selectedNodeId ||
                    edge.target === selectedNodeId;
                  return (
                    <path
                      key={edge.id}
                      d={d}
                      fill="none"
                      stroke={getEdgeStroke(edge)}
                      strokeWidth={isHighlighted ? 2 : 1}
                      strokeOpacity={isHighlighted ? 0.9 : 0.22}
                      strokeDasharray={
                        edge.relation === 'ROUTES_DLQ' ? '6 4' : undefined
                      }
                      markerEnd="url(#arrow-default)"
                    />
                  );
                })}

                {Object.values(layout.positionedMap).map(({ node, x, y }) => {
                  const accent = getNodeAccent(node);
                  const isSelected = node.id === selectedNodeId;
                  return (
                    <g
                      key={node.id}
                      transform={`translate(${x}, ${y})`}
                      onClick={() => setSelectedNodeId(node.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <rect
                        width={NODE_WIDTH}
                        height={NODE_HEIGHT}
                        rx={8}
                        fill="#1e222b"
                        stroke={isSelected ? '#ffffff' : accent}
                        strokeWidth={isSelected ? 2.5 : 1.5}
                      />
                      <rect
                        width={5}
                        height={NODE_HEIGHT}
                        rx={2}
                        fill={accent}
                      />
                      <text
                        x={14}
                        y={21}
                        fill="#f8fafc"
                        fontSize={12}
                        fontWeight={600}
                      >
                        {node.label.length > 24
                          ? `${node.label.slice(0, 23)}…`
                          : node.label}
                      </text>
                      <text x={14} y={40} fill="#94a3b8" fontSize={11}>
                        {node.type.replace('_', ' ')} · {node.status}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </S.CanvasWrapper>

          <S.InspectorCard data-testid="topology-inspector">
            {selectedNode ? (
              <>
                <S.InspectorTitle>{selectedNode.label}</S.InspectorTitle>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <Tag color="gray">{selectedNode.type}</Tag>
                  <Tag color="blue">{selectedNode.status}</Tag>
                </div>
                {Object.entries(selectedNode.metadata || {}).map(([k, v]) => (
                  <S.MetaRow key={k}>
                    <span>{k}</span>
                    <strong>{String(v)}</strong>
                  </S.MetaRow>
                ))}
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <Button
                    buttonSize="S"
                    buttonType="secondary"
                    onClick={() => setFocusNodeId(selectedNode.id)}
                  >
                    Focus Lineage
                  </Button>
                  {detailsLink && (
                    <Link to={detailsLink}>
                      <Button buttonSize="S" buttonType="primary">
                        Open Details
                      </Button>
                    </Link>
                  )}
                </div>
              </>
            ) : (
              <div>
                Select a topic, consumer group, or connector in the graph to
                inspect metadata, focus its lineage, or jump to details.
              </div>
            )}
          </S.InspectorCard>
        </S.Workspace>
      )}
    </S.Container>
  );
};

export default Topology;
