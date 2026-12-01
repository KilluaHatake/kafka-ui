import {
  ClusterTopology,
  TopologyEdgeRelation,
  TopologyNode,
} from 'lib/hooks/api/topology';

export interface TopicBundle {
  id: string;
  label: string;
  subtitle: string;
  topics: TopologyNode[];
  producerIds: string[];
  consumerIds: string[];
  consumerTopicCounts: Record<string, number>;
  totalMessages: number;
  totalPartitions: number;
}

export type DisplayItem =
  | {
      kind: 'NODE';
      id: string;
      column: number;
      node: TopologyNode;
      bundleId?: string;
    }
  | {
      kind: 'BUNDLE';
      id: string;
      column: 1;
      bundle: TopicBundle;
    }
  | {
      kind: 'BUNDLE_HEADER';
      id: string;
      column: 1;
      bundle: TopicBundle;
    };

export interface PositionedDisplayItem {
  item: DisplayItem;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayEdge {
  id: string;
  source: string;
  target: string;
  relation: TopologyEdgeRelation;
  topicCount?: number;
}

export interface TopologyDisplayGraph {
  items: PositionedDisplayItem[];
  itemMap: Record<string, PositionedDisplayItem>;
  edges: DisplayEdge[];
  bundles: TopicBundle[];
  bundleMap: Record<string, TopicBundle>;
  topicToBundleId: Record<string, string>;
  hasDlqColumn: boolean;
  width: number;
  height: number;
}

export const NODE_WIDTH = 248;
export const NODE_HEIGHT = 58;
export const BUNDLE_HEADER_HEIGHT = 36;
export const COL_GAP = 96;
export const ROW_GAP = 16;
const LEFT_PADDING = 24;
const TOP_PADDING = 44;

const isSourceNode = (node: TopologyNode): boolean => {
  if (
    node.type === 'CONNECT_CONNECTOR' &&
    node.metadata?.connectorType === 'SOURCE'
  ) {
    return true;
  }
  return node.type === 'FLINK_JOB' || node.type === 'REDPANDA_STREAM';
};

const uniqueSorted = (values: Iterable<string>): string[] =>
  Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));

const formatTopicCount = (count: number): string =>
  `${count} ${count === 1 ? 'Topic' : 'Topics'}`;

export interface TopologyFilterOptions {
  focusNodeId?: string;
  depth?: number;
  search?: string;
  includeConsumerGroups?: boolean;
}

export const filterTopologySnapshot = (
  topology: ClusterTopology | undefined,
  {
    focusNodeId,
    depth = 2,
    search = '',
    includeConsumerGroups = true,
  }: TopologyFilterOptions
): ClusterTopology | undefined => {
  if (!topology) return undefined;

  const nodes = includeConsumerGroups
    ? topology.nodes
    : topology.nodes.filter((n) => n.type !== 'CONSUMER_GROUP');
  const nodeIds = new Set(nodes.map((n) => n.id));
  const validEdges = topology.edges.filter(
    (e) => nodeIds.has(e.source) && nodeIds.has(e.target)
  );

  let selectedIds = nodeIds;
  if (focusNodeId && nodeIds.has(focusNodeId)) {
    const adjacency = new Map<string, string[]>();
    validEdges.forEach((e) => {
      const s = adjacency.get(e.source) ?? [];
      s.push(e.target);
      adjacency.set(e.source, s);
      const t = adjacency.get(e.target) ?? [];
      t.push(e.source);
      adjacency.set(e.target, t);
    });
    const visited = new Set<string>([focusNodeId]);
    const queue: Array<{ id: string; dist: number }> = [
      { id: focusNodeId, dist: 0 },
    ];
    while (queue.length > 0) {
      const curr = queue.shift();
      if (curr && curr.dist < depth) {
        (adjacency.get(curr.id) ?? []).forEach((next) => {
          if (!visited.has(next)) {
            visited.add(next);
            queue.push({ id: next, dist: curr.dist + 1 });
          }
        });
      }
    }
    selectedIds = visited;
  } else if (search.trim()) {
    const needle = search.trim().toLowerCase();
    const matched = new Set(
      nodes
        .filter(
          (n) =>
            n.label.toLowerCase().includes(needle) ||
            n.id.toLowerCase().includes(needle)
        )
        .map((n) => n.id)
    );
    const expanded = new Set(matched);
    validEdges.forEach((e) => {
      if (matched.has(e.source) || matched.has(e.target)) {
        expanded.add(e.source);
        expanded.add(e.target);
      }
    });
    selectedIds = expanded;
  }

  return {
    ...topology,
    nodes: nodes.filter((n) => selectedIds.has(n.id)),
    edges: validEdges.filter(
      (e) => selectedIds.has(e.source) && selectedIds.has(e.target)
    ),
  };
};

export const buildTopologyDisplayGraph = (
  topology: ClusterTopology | undefined,
  expandedBundleIds: Set<string>,
  expandAll = false
): TopologyDisplayGraph => {
  const nodes = topology?.nodes ?? [];
  const rawEdges = topology?.edges ?? [];

  const nodeById = new Map<string, TopologyNode>();
  nodes.forEach((n) => nodeById.set(n.id, n));

  const dlqTargets = new Set(
    rawEdges.filter((e) => e.relation === 'ROUTES_DLQ').map((e) => e.target)
  );
  const isDlqTopic = (node: TopologyNode): boolean =>
    node.type === 'TOPIC' &&
    (Boolean(node.metadata?.dlq) || dlqTargets.has(node.id));

  const sources: TopologyNode[] = [];
  const normalTopics: TopologyNode[] = [];
  const consumers: TopologyNode[] = [];
  const dlqTopics: TopologyNode[] = [];

  nodes.forEach((node) => {
    if (isSourceNode(node)) {
      sources.push(node);
    } else if (isDlqTopic(node)) {
      dlqTopics.push(node);
    } else if (node.type === 'TOPIC') {
      normalTopics.push(node);
    } else {
      consumers.push(node);
    }
  });

  sources.sort((a, b) => a.label.localeCompare(b.label));
  dlqTopics.sort((a, b) => a.label.localeCompare(b.label));

  const normalTopicIds = new Set(normalTopics.map((t) => t.id));
  const producersByTopic = new Map<string, Set<string>>();
  const consumersByTopic = new Map<string, Set<string>>();
  const passthroughEdges: DisplayEdge[] = [];

  rawEdges.forEach((edge) => {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) return;

    if (edge.relation === 'PRODUCES' && normalTopicIds.has(edge.target)) {
      const set = producersByTopic.get(edge.target) ?? new Set<string>();
      set.add(edge.source);
      producersByTopic.set(edge.target, set);
      return;
    }
    if (edge.relation === 'CONSUMES' && normalTopicIds.has(edge.source)) {
      const set = consumersByTopic.get(edge.source) ?? new Set<string>();
      set.add(edge.target);
      consumersByTopic.set(edge.source, set);
      return;
    }
    passthroughEdges.push({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      relation: edge.relation,
    });
  });

  const groupedTopics = new Map<string, TopologyNode[]>();
  const topicToBundleId: Record<string, string> = {};

  normalTopics.forEach((topic) => {
    const producers = uniqueSorted(producersByTopic.get(topic.id) ?? []);
    const topicConsumers = uniqueSorted(consumersByTopic.get(topic.id) ?? []);

    let bundleId = 'bundle:standalone';
    if (producers.length > 0) {
      bundleId = `bundle:src:${producers.join('|')}`;
    } else if (topicConsumers.length > 0) {
      bundleId = `bundle:cons:${topicConsumers.join('|')}`;
    }

    topicToBundleId[topic.id] = bundleId;
    const list = groupedTopics.get(bundleId) ?? [];
    list.push(topic);
    groupedTopics.set(bundleId, list);
  });

  const sourceOrder = new Map(sources.map((s, idx) => [s.id, idx]));

  const bundles: TopicBundle[] = Array.from(groupedTopics.entries()).map(
    ([bundleId, topics]) => {
      const sortedTopics = [...topics].sort((a, b) =>
        a.label.localeCompare(b.label)
      );
      const producerSet = new Set<string>();
      const consumerSet = new Set<string>();
      const consumerTopicCounts: Record<string, number> = {};
      let totalMessages = 0;
      let totalPartitions = 0;

      sortedTopics.forEach((topic) => {
        totalMessages += Number(topic.metadata?.messages || 0);
        totalPartitions += Number(topic.metadata?.partitions || 0);
        (producersByTopic.get(topic.id) ?? new Set()).forEach((p) =>
          producerSet.add(p)
        );
        (consumersByTopic.get(topic.id) ?? new Set()).forEach((c) => {
          consumerSet.add(c);
          consumerTopicCounts[c] = (consumerTopicCounts[c] || 0) + 1;
        });
      });

      const producerIds = uniqueSorted(producerSet);
      const consumerIds = uniqueSorted(consumerSet);
      const count = sortedTopics.length;

      let label = formatTopicCount(count);
      let subtitle = 'No linked connectors or groups';
      if (bundleId === 'bundle:standalone') {
        label = `${count} Standalone ${count === 1 ? 'Topic' : 'Topics'}`;
      } else if (producerIds.length === 1) {
        subtitle = `from ${nodeById.get(producerIds[0])?.label || 'source'}`;
      } else if (producerIds.length > 1) {
        subtitle = `from ${producerIds.length} sources`;
      } else if (consumerIds.length === 1) {
        subtitle = `to ${nodeById.get(consumerIds[0])?.label || 'consumer'}`;
      } else if (consumerIds.length > 1) {
        subtitle = `to ${consumerIds.length} sink consumers`;
      }

      return {
        id: bundleId,
        label,
        subtitle,
        topics: sortedTopics,
        producerIds,
        consumerIds,
        consumerTopicCounts,
        totalMessages,
        totalPartitions,
      };
    }
  );

  bundles.sort((a, b) => {
    const rank = (bundle: TopicBundle): number => {
      if (bundle.producerIds.length > 0) return 0;
      if (bundle.consumerIds.length > 0) return 1;
      return 2;
    };
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    if (a.producerIds.length > 0 && b.producerIds.length > 0) {
      const minA = Math.min(
        ...a.producerIds.map((id) => sourceOrder.get(id) ?? 9999)
      );
      const minB = Math.min(
        ...b.producerIds.map((id) => sourceOrder.get(id) ?? 9999)
      );
      if (minA !== minB) return minA - minB;
    }
    return a.id.localeCompare(b.id);
  });

  const bundleMap: Record<string, TopicBundle> = {};
  bundles.forEach((b) => {
    bundleMap[b.id] = b;
  });

  const col0Items: DisplayItem[] = sources.map((node) => ({
    kind: 'NODE',
    id: node.id,
    column: 0,
    node,
  }));

  const col1Items: DisplayItem[] = [];
  const displayEdges: DisplayEdge[] = [...passthroughEdges];

  bundles.forEach((bundle) => {
    if (!expandAll && !expandedBundleIds.has(bundle.id)) {
      col1Items.push({
        kind: 'BUNDLE',
        id: bundle.id,
        column: 1,
        bundle,
      });
      bundle.producerIds.forEach((producerId) => {
        displayEdges.push({
          id: `edge:${producerId}->${bundle.id}:PRODUCES`,
          source: producerId,
          target: bundle.id,
          relation: 'PRODUCES',
          topicCount: bundle.topics.length,
        });
      });
      bundle.consumerIds.forEach((consumerId) => {
        displayEdges.push({
          id: `edge:${bundle.id}->${consumerId}:CONSUMES`,
          source: bundle.id,
          target: consumerId,
          relation: 'CONSUMES',
          topicCount: bundle.consumerTopicCounts[consumerId],
        });
      });
      return;
    }

    col1Items.push({
      kind: 'BUNDLE_HEADER',
      id: `${bundle.id}:header`,
      column: 1,
      bundle,
    });
    bundle.topics.forEach((topic) => {
      col1Items.push({
        kind: 'NODE',
        id: topic.id,
        column: 1,
        node: topic,
        bundleId: bundle.id,
      });
      (producersByTopic.get(topic.id) ?? new Set()).forEach((producerId) => {
        displayEdges.push({
          id: `edge:${producerId}->${topic.id}:PRODUCES`,
          source: producerId,
          target: topic.id,
          relation: 'PRODUCES',
        });
      });
      (consumersByTopic.get(topic.id) ?? new Set()).forEach((consumerId) => {
        displayEdges.push({
          id: `edge:${topic.id}->${consumerId}:CONSUMES`,
          source: topic.id,
          target: consumerId,
          relation: 'CONSUMES',
        });
      });
    });
  });

  const col1IndexById = new Map(col1Items.map((item, idx) => [item.id, idx]));
  const consumerEarliestSourceIdx = new Map<string, number>();
  displayEdges.forEach((edge) => {
    const idx = col1IndexById.get(edge.source);
    if (idx === undefined) return;
    const prev = consumerEarliestSourceIdx.get(edge.target);
    if (prev === undefined || idx < prev) {
      consumerEarliestSourceIdx.set(edge.target, idx);
    }
  });

  const sortedConsumers = [...consumers].sort((a, b) => {
    const idxA = consumerEarliestSourceIdx.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const idxB = consumerEarliestSourceIdx.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    if (idxA !== idxB) return idxA - idxB;
    return a.label.localeCompare(b.label);
  });

  const col2Items: DisplayItem[] = sortedConsumers.map((node) => ({
    kind: 'NODE',
    id: node.id,
    column: 2,
    node,
  }));

  const col3Items: DisplayItem[] = dlqTopics.map((node) => ({
    kind: 'NODE',
    id: node.id,
    column: 3,
    node,
  }));

  const columns: DisplayItem[][] = [col0Items, col1Items, col2Items];
  const hasDlqColumn = col3Items.length > 0;
  if (hasDlqColumn) {
    columns.push(col3Items);
  }

  const positionedItems: PositionedDisplayItem[] = [];
  const itemMap: Record<string, PositionedDisplayItem> = {};
  let maxColumnBottom = TOP_PADDING + NODE_HEIGHT;

  columns.forEach((colItems, colIdx) => {
    let cursorY = TOP_PADDING;
    const x = LEFT_PADDING + colIdx * (NODE_WIDTH + COL_GAP);

    colItems.forEach((item) => {
      const height =
        item.kind === 'BUNDLE_HEADER' ? BUNDLE_HEADER_HEIGHT : NODE_HEIGHT;
      const positioned: PositionedDisplayItem = {
        item,
        x,
        y: cursorY,
        width: NODE_WIDTH,
        height,
      };
      positionedItems.push(positioned);
      itemMap[item.id] = positioned;
      const gap = item.kind === 'BUNDLE_HEADER' ? 10 : ROW_GAP;
      cursorY += height + gap;
    });

    if (colItems.length > 0) {
      maxColumnBottom = Math.max(maxColumnBottom, cursorY);
    }
  });

  const totalCols = hasDlqColumn ? 4 : 3;
  const width = Math.max(
    760,
    LEFT_PADDING * 2 + totalCols * NODE_WIDTH + (totalCols - 1) * COL_GAP
  );
  const height = Math.max(360, maxColumnBottom + 24);

  return {
    items: positionedItems,
    itemMap,
    edges: displayEdges,
    bundles,
    bundleMap,
    topicToBundleId,
    hasDlqColumn,
    width,
    height,
  };
};
