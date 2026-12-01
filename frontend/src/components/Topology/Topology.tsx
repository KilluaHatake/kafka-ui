import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTheme } from 'styled-components';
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
  TopologyEdgeRelation,
  TopologyNode,
  useClusterTopology,
} from 'lib/hooks/api/topology';

import * as S from './Topology.styled';
import {
  COL_GAP,
  NODE_WIDTH,
  TopicBundle,
  buildTopologyDisplayGraph,
  filterTopologySnapshot,
} from './topologyGraph';

const truncateLabel = (text: string, max = 28): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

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

const handleSvgButtonKeyDown = (
  e: React.KeyboardEvent<SVGGElement>,
  onActivate: () => void
) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    onActivate();
  } else if (e.key === ' ') {
    e.preventDefault();
  }
};

const handleSvgButtonKeyUp = (
  e: React.KeyboardEvent<SVGGElement>,
  onActivate: () => void
) => {
  if (e.key === ' ') {
    e.preventDefault();
    onActivate();
  }
};

const Topology: React.FC = () => {
  const { clusterName } = useAppParams<ClusterNameRoute>();
  const theme = useTheme();
  const [search, setSearch] = useState('');
  const [focusNodeId, setFocusNodeId] = useState<string | undefined>(undefined);
  const [includeConsumerGroups, setIncludeConsumerGroups] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expandedBundleIds, setExpandedBundleIds] = useState<Set<string>>(
    () => new Set()
  );
  const [bundleTopicFilter, setBundleTopicFilter] = useState('');

  const { data, isLoading, isError, error, refetch } = useClusterTopology({
    clusterName,
  });

  const filteredData = useMemo(
    () =>
      filterTopologySnapshot(data, {
        focusNodeId,
        depth: 2,
        search,
        includeConsumerGroups,
      }),
    [data, focusNodeId, search, includeConsumerGroups]
  );

  const graph = useMemo(
    () =>
      buildTopologyDisplayGraph(
        filteredData,
        expandedBundleIds,
        Boolean(search.trim())
      ),
    [filteredData, expandedBundleIds, search]
  );

  const nodeById = useMemo(() => {
    const map = new Map<string, TopologyNode>();
    (filteredData?.nodes ?? []).forEach((n) => map.set(n.id, n));
    return map;
  }, [filteredData]);

  const getNodeAccent = (node: TopologyNode): string => {
    const status = (node.status || '').toUpperCase();
    if (status === 'FAILED' || status === 'TASK_FAILED' || status === 'DEAD') {
      return theme.topology.accent.error;
    }
    if (status === 'DLQ' || status === 'PAUSED' || status === 'UNASSIGNED') {
      return theme.topology.accent.warning;
    }
    if (node.type === 'CONNECT_CONNECTOR') {
      return theme.topology.accent.connector;
    }
    if (node.type === 'CONSUMER_GROUP') {
      return theme.topology.accent.consumerGroup;
    }
    return theme.topology.accent.topic;
  };

  const getEdgeStroke = (relation: TopologyEdgeRelation): string => {
    if (relation === 'ROUTES_DLQ') return theme.topology.edge.dlq;
    if (relation === 'PRODUCES') return theme.topology.edge.produces;
    return theme.topology.edge.consumes;
  };

  const toggleBundle = (bundleId: string) => {
    setBundleTopicFilter('');
    setExpandedBundleIds((prev) => {
      const next = new Set(prev);
      if (next.has(bundleId)) {
        next.delete(bundleId);
      } else {
        next.add(bundleId);
      }
      return next;
    });
    setSelectedId(bundleId);
  };

  const selectedNode = useMemo(
    () => (selectedId ? (nodeById.get(selectedId) ?? null) : null),
    [nodeById, selectedId]
  );

  const selectedBundle: TopicBundle | null = useMemo(() => {
    if (!selectedId) return null;
    if (graph.bundleMap[selectedId]) return graph.bundleMap[selectedId];
    if (selectedId.endsWith(':header')) {
      return graph.bundleMap[selectedId.slice(0, -':header'.length)] ?? null;
    }
    return null;
  }, [graph.bundleMap, selectedId]);

  const detailsLink = selectedNode
    ? getTargetLink(clusterName, selectedNode)
    : null;

  const filteredBundleTopics = useMemo(() => {
    if (!selectedBundle) return [];
    const needle = bundleTopicFilter.trim().toLowerCase();
    if (!needle) return selectedBundle.topics;
    return selectedBundle.topics.filter((t) =>
      t.label.toLowerCase().includes(needle)
    );
  }, [selectedBundle, bundleTopicFilter]);

  const anyBundleExpanded = expandedBundleIds.size > 0;
  const columnHeaders = useMemo(() => {
    const headers: Array<{ label: string; col: number }> = [];
    const colsUsed = new Set(graph.items.map((p) => p.item.column));
    if (colsUsed.has(0)) headers.push({ label: 'Sources', col: 0 });
    if (colsUsed.has(1)) headers.push({ label: 'Topics', col: 1 });
    if (colsUsed.has(2)) headers.push({ label: 'Sink Consumers', col: 2 });
    if (colsUsed.has(3)) headers.push({ label: 'Dead-Letter Queues', col: 3 });
    return headers;
  }, [graph.items]);

  const renderInspectorContent = () => {
    if (selectedBundle) {
      return (
        <>
          <S.InspectorTitle>{selectedBundle.label}</S.InspectorTitle>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Tag color="blue">TOPIC GROUP</Tag>
            <Tag color="gray">{selectedBundle.subtitle}</Tag>
          </div>
          <S.MetaRow>
            <span>Topics</span>
            <strong>{selectedBundle.topics.length}</strong>
          </S.MetaRow>
          <S.MetaRow>
            <span>Total Partitions</span>
            <strong>{selectedBundle.totalPartitions}</strong>
          </S.MetaRow>
          <S.MetaRow>
            <span>Total Messages</span>
            <strong>{selectedBundle.totalMessages}</strong>
          </S.MetaRow>
          <S.MetaRow>
            <span>Sink Consumers</span>
            <strong>{selectedBundle.consumerIds.length}</strong>
          </S.MetaRow>

          {selectedBundle.consumerIds.length > 0 && (
            <>
              <S.InspectorSectionLabel>
                Linked Sink Consumers
              </S.InspectorSectionLabel>
              {selectedBundle.consumerIds.map((cId) => {
                const cNode = nodeById.get(cId);
                return (
                  <S.MetaRow key={cId}>
                    <span>{cNode?.label || cId}</span>
                    <strong>
                      {selectedBundle.consumerTopicCounts[cId]} topics
                    </strong>
                  </S.MetaRow>
                );
              })}
            </>
          )}

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Button
              buttonSize="S"
              buttonType="primary"
              onClick={() => toggleBundle(selectedBundle.id)}
            >
              {expandedBundleIds.has(selectedBundle.id)
                ? 'Collapse Topics'
                : 'Expand Topics'}
            </Button>
          </div>

          <S.InspectorSectionLabel>
            Topics in Group ({filteredBundleTopics.length})
          </S.InspectorSectionLabel>
          {selectedBundle.topics.length > 6 && (
            <Input
              type="text"
              aria-label="Filter topics in group"
              placeholder="Filter topics in group..."
              value={bundleTopicFilter}
              onChange={(e) => setBundleTopicFilter(e.target.value)}
            />
          )}
          <S.TopicList>
            {filteredBundleTopics.map((topic) => (
              <S.TopicListItem
                key={topic.id}
                type="button"
                onClick={() => {
                  setExpandedBundleIds((prev) =>
                    new Set(prev).add(selectedBundle.id)
                  );
                  setSelectedId(topic.id);
                }}
              >
                {topic.label}
              </S.TopicListItem>
            ))}
          </S.TopicList>
        </>
      );
    }

    if (selectedNode) {
      return (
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
              onClick={() => {
                if (selectedNode.id.startsWith('topic:')) {
                  const bundleId = graph.topicToBundleId[selectedNode.id];
                  if (bundleId) {
                    setExpandedBundleIds((prev) => new Set(prev).add(bundleId));
                  }
                }
                setFocusNodeId(selectedNode.id);
              }}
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
      );
    }

    return (
      <div>
        Click a topic count node to expand its streamed topics, or select any
        connector, topic, or consumer group to inspect metadata and lineage.
      </div>
    );
  };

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
        {graph.bundles.length > 0 && (
          <Button
            buttonSize="S"
            buttonType="secondary"
            onClick={() =>
              setExpandedBundleIds(
                anyBundleExpanded
                  ? new Set()
                  : new Set(graph.bundles.map((b) => b.id))
              )
            }
          >
            {anyBundleExpanded ? 'Collapse All Topics' : 'Expand All Topics'}
          </Button>
        )}
        {focusNodeId && (
          <Button
            buttonSize="S"
            buttonType="secondary"
            onClick={() => {
              setFocusNodeId(undefined);
              setExpandedBundleIds(new Set());
            }}
          >
            Clear Focus ({focusNodeId})
          </Button>
        )}
      </S.Toolbar>

      <S.Legend>
        <S.LegendItem>
          <svg width="20" height="8" aria-hidden="true">
            <line
              x1="0"
              y1="4"
              x2="20"
              y2="4"
              stroke={theme.topology.edge.produces}
              strokeWidth="2.5"
            />
          </svg>
          Produces
        </S.LegendItem>
        <S.LegendItem>
          <svg width="20" height="8" aria-hidden="true">
            <line
              x1="0"
              y1="4"
              x2="20"
              y2="4"
              stroke={theme.topology.edge.consumes}
              strokeWidth="2.5"
            />
          </svg>
          Consumes
        </S.LegendItem>
        <S.LegendItem>
          <svg width="20" height="8" aria-hidden="true">
            <line
              x1="0"
              y1="4"
              x2="20"
              y2="4"
              stroke={theme.topology.edge.dlq}
              strokeWidth="2.5"
              strokeDasharray="4 3"
            />
          </svg>
          Dead-Letter Queue (DLQ)
        </S.LegendItem>
        <span>
          Click a topic count to expand its topics, or click any node to inspect
        </span>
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

      {!isLoading && filteredData && (
        <S.Workspace>
          <S.CanvasWrapper>
            {filteredData.nodes.length === 0 ? (
              <div style={{ padding: '24px', fontSize: '14px' }}>
                No matching topics, consumer groups, or connectors found.
              </div>
            ) : (
              <svg
                width={graph.width}
                height={graph.height}
                role="img"
                aria-label="Cluster dataflow topology graph"
              >
                <defs>
                  <marker
                    id="topology-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path
                      d="M 0 0 L 10 5 L 0 10 z"
                      fill={theme.topology.arrowColor}
                    />
                  </marker>
                </defs>

                {columnHeaders.map(({ label, col }) => (
                  <text
                    key={label}
                    x={24 + col * (NODE_WIDTH + COL_GAP)}
                    y={24}
                    fill={theme.topology.columnHeaderColor}
                    fontSize={11}
                    fontWeight={600}
                    letterSpacing="0.06em"
                  >
                    {label.toUpperCase()}
                  </text>
                ))}

                {graph.edges.map((edge) => {
                  const src = graph.itemMap[edge.source];
                  const dst = graph.itemMap[edge.target];
                  if (!src || !dst) return null;

                  const x1 = src.x + src.width;
                  const y1 = src.y + src.height / 2;
                  const x2 = dst.x;
                  const y2 = dst.y + dst.height / 2;
                  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
                  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${
                    x2 - dx
                  } ${y2}, ${x2} ${y2}`;

                  const isHighlighted =
                    !selectedId ||
                    edge.source === selectedId ||
                    edge.target === selectedId;

                  return (
                    <path
                      key={edge.id}
                      d={d}
                      fill="none"
                      stroke={getEdgeStroke(edge.relation)}
                      strokeWidth={isHighlighted ? 2 : 1.2}
                      strokeOpacity={isHighlighted ? 0.88 : 0.2}
                      strokeDasharray={
                        edge.relation === 'ROUTES_DLQ' ? '6 4' : undefined
                      }
                      markerEnd="url(#topology-arrow)"
                    />
                  );
                })}

                {graph.items.map(({ item, x, y, width, height }) => {
                  if (item.kind === 'BUNDLE') {
                    const { bundle } = item;
                    const isSelected = selectedId === bundle.id;
                    return (
                      <S.NodeGroup
                        key={item.id}
                        transform={`translate(${x}, ${y})`}
                        role="button"
                        tabIndex={0}
                        aria-expanded={false}
                        aria-label={`Expand ${bundle.label} ${bundle.subtitle}`}
                        onClick={() => toggleBundle(bundle.id)}
                        onKeyDown={(e) =>
                          handleSvgButtonKeyDown(e, () =>
                            toggleBundle(bundle.id)
                          )
                        }
                        onKeyUp={(e) =>
                          handleSvgButtonKeyUp(e, () => toggleBundle(bundle.id))
                        }
                      >
                        <title>
                          {`${bundle.label} (${bundle.subtitle}) — Click to expand`}
                        </title>
                        <rect
                          width={width}
                          height={height}
                          rx={8}
                          fill={theme.topology.bundleBackground}
                          stroke={
                            isSelected
                              ? theme.topology.nodeSelectedBorder
                              : theme.topology.accent.topic
                          }
                          strokeWidth={isSelected ? 2.5 : 1.5}
                        />
                        <rect
                          width={6}
                          height={height}
                          rx={2}
                          fill={theme.topology.accent.topic}
                        />
                        <text
                          x={16}
                          y={23}
                          fill={theme.topology.nodeTitle}
                          fontSize={13}
                          fontWeight={600}
                        >
                          {bundle.label}
                        </text>
                        <text
                          x={16}
                          y={42}
                          fill={theme.topology.nodeSubtitle}
                          fontSize={11}
                        >
                          {truncateLabel(bundle.subtitle, 24)} · Expand
                        </text>
                        <rect
                          x={width - 34}
                          y={16}
                          width={24}
                          height={24}
                          rx={6}
                          fill={theme.topology.bundleBadgeBackground}
                        />
                        <text
                          x={width - 22}
                          y={32}
                          textAnchor="middle"
                          fill={theme.topology.bundleBadgeText}
                          fontSize={13}
                          fontWeight={700}
                        >
                          ▸
                        </text>
                      </S.NodeGroup>
                    );
                  }

                  if (item.kind === 'BUNDLE_HEADER') {
                    const { bundle } = item;
                    return (
                      <S.NodeGroup
                        key={item.id}
                        transform={`translate(${x}, ${y})`}
                        role="button"
                        tabIndex={0}
                        aria-expanded
                        aria-label={`Collapse ${bundle.label} ${bundle.subtitle}`}
                        onClick={() => toggleBundle(bundle.id)}
                        onKeyDown={(e) =>
                          handleSvgButtonKeyDown(e, () =>
                            toggleBundle(bundle.id)
                          )
                        }
                        onKeyUp={(e) =>
                          handleSvgButtonKeyUp(e, () => toggleBundle(bundle.id))
                        }
                      >
                        <title>{`Collapse ${bundle.label}`}</title>
                        <rect
                          width={width}
                          height={height}
                          rx={6}
                          fill={theme.topology.bundleBadgeBackground}
                          stroke={theme.topology.accent.topic}
                          strokeWidth={1.2}
                          strokeDasharray="4 2"
                        />
                        <text
                          x={12}
                          y={22}
                          fill={theme.topology.bundleBadgeText}
                          fontSize={12}
                          fontWeight={600}
                        >
                          ▾ {truncateLabel(`${bundle.label} · Collapse`, 30)}
                        </text>
                      </S.NodeGroup>
                    );
                  }

                  const { node } = item;
                  const accent = getNodeAccent(node);
                  const isSelected = node.id === selectedId;
                  return (
                    <S.NodeGroup
                      key={node.id}
                      transform={`translate(${x}, ${y})`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${node.type.replace(/_/g, ' ')} ${
                        node.label
                      }, status ${node.status}`}
                      onClick={() => setSelectedId(node.id)}
                      onKeyDown={(e) =>
                        handleSvgButtonKeyDown(e, () => setSelectedId(node.id))
                      }
                      onKeyUp={(e) =>
                        handleSvgButtonKeyUp(e, () => setSelectedId(node.id))
                      }
                    >
                      <title>{node.label}</title>
                      <rect
                        width={width}
                        height={height}
                        rx={8}
                        fill={theme.topology.nodeBackground}
                        stroke={
                          isSelected
                            ? theme.topology.nodeSelectedBorder
                            : accent
                        }
                        strokeWidth={isSelected ? 2.5 : 1.5}
                      />
                      <rect width={5} height={height} rx={2} fill={accent} />
                      <text
                        x={14}
                        y={22}
                        fill={theme.topology.nodeTitle}
                        fontSize={12}
                        fontWeight={600}
                      >
                        {truncateLabel(node.label)}
                      </text>
                      <text
                        x={14}
                        y={41}
                        fill={theme.topology.nodeSubtitle}
                        fontSize={11}
                      >
                        {node.type.replace(/_/g, ' ')} · {node.status}
                      </text>
                    </S.NodeGroup>
                  );
                })}
              </svg>
            )}
          </S.CanvasWrapper>

          <S.InspectorCard data-testid="topology-inspector">
            {renderInspectorContent()}
          </S.InspectorCard>
        </S.Workspace>
      )}
    </S.Container>
  );
};

export default Topology;
