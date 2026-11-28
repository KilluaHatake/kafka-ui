import { useQuery } from '@tanstack/react-query';
import { fetchJson, ServerResponse } from 'lib/errorHandling';

export type TopologyNodeType =
  | 'TOPIC'
  | 'CONSUMER_GROUP'
  | 'CONNECT_CONNECTOR'
  | 'FLINK_JOB'
  | 'REDPANDA_STREAM';

export type TopologyEdgeRelation = 'PRODUCES' | 'CONSUMES' | 'ROUTES_DLQ';

export interface TopologyNode {
  id: string;
  type: TopologyNodeType;
  label: string;
  status: string;
  metadata?: Record<string, unknown>;
}

export interface TopologyEdge {
  id: string;
  source: string;
  target: string;
  relation: TopologyEdgeRelation;
  metadata?: Record<string, unknown>;
}

export interface ClusterTopology {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  totalNodes: number;
  totalEdges: number;
  truncated: boolean;
}

export interface UseClusterTopologyParams {
  clusterName: string;
  focusNodeId?: string;
  depth?: number;
  search?: string;
  includeConsumerGroups?: boolean;
}

export function useClusterTopology({
  clusterName,
  focusNodeId,
  depth = 2,
  search,
  includeConsumerGroups = true,
}: UseClusterTopologyParams) {
  return useQuery<ClusterTopology, ServerResponse>({
    queryKey: [
      'clusters',
      clusterName,
      'topology',
      focusNodeId,
      depth,
      search,
      includeConsumerGroups,
    ],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (focusNodeId) qs.set('focusNodeId', focusNodeId);
      qs.set('depth', String(depth));
      if (search?.trim()) qs.set('search', search.trim());
      qs.set('includeConsumerGroups', String(includeConsumerGroups));

      return fetchJson<ClusterTopology>(
        `/api/clusters/${encodeURIComponent(
          clusterName
        )}/topology?${qs.toString()}`,
        {},
        'Failed to load topology'
      );
    },
    staleTime: Infinity,
    gcTime: 30 * 60 * 1000,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });
}
