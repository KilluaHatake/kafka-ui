package io.kafbat.ui.service.topology;

import io.kafbat.ui.model.KafkaCluster;
import io.kafbat.ui.model.topology.ClusterTopology;
import io.kafbat.ui.model.topology.ClusterTopology.NodeType;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyEdge;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyNode;
import io.kafbat.ui.service.rbac.AccessControlService;
import io.kafbat.ui.service.topology.TopologyContributor.TopologyContribution;
import jakarta.annotation.Nullable;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

@Service
@RequiredArgsConstructor
public class ClusterTopologyService {

  static final int MAX_NODES = 2000;

  private static int nodeTypePriority(NodeType type) {
    return switch (type) {
      case CONNECT_CONNECTOR, FLINK_JOB, REDPANDA_STREAM -> 0;
      case CONSUMER_GROUP -> 1;
      case TOPIC -> 2;
    };
  }

  private final List<TopologyContributor> contributors;
  private final AccessControlService accessControlService;

  public Mono<ClusterTopology> buildTopology(
      KafkaCluster cluster,
      @Nullable String focusNodeId,
      int depth,
      @Nullable String search,
      boolean includeConsumerGroups) {
    int boundedDepth = Math.max(1, Math.min(depth, 4));
    return Flux.fromIterable(contributors)
        .flatMap(c -> c.contribute(cluster))
        .collectList()
        .flatMap(contributions -> assembleAndFilter(
            cluster.getName(), contributions, focusNodeId, boundedDepth, search, includeConsumerGroups));
  }

  private Mono<ClusterTopology> assembleAndFilter(
      String clusterName,
      List<TopologyContribution> contributions,
      @Nullable String focusNodeId,
      int depth,
      @Nullable String search,
      boolean includeConsumerGroups) {
    Map<String, TopologyNode> nodeMap = new LinkedHashMap<>();
    Map<String, TopologyEdge> edgeMap = new LinkedHashMap<>();

    for (TopologyContribution c : contributions) {
      for (TopologyNode n : c.nodes()) {
        if (!includeConsumerGroups && n.getType() == NodeType.CONSUMER_GROUP) {
          continue;
        }
        nodeMap.putIfAbsent(n.getId(), n);
      }
      for (TopologyEdge e : c.edges()) {
        edgeMap.putIfAbsent(e.getId(), e);
      }
    }

    return Flux.fromIterable(nodeMap.values())
        .filterWhen(node -> isNodeAccessible(clusterName, node))
        .collectList()
        .map(accessibleNodes -> buildFilteredGraph(accessibleNodes, edgeMap.values(), focusNodeId, depth, search));
  }

  private Mono<Boolean> isNodeAccessible(String clusterName, TopologyNode node) {
    if (accessControlService == null) {
      return Mono.just(true);
    }
    return switch (node.getType()) {
      case TOPIC -> accessControlService.isTopicAccessible(node.getLabel(), clusterName);
      case CONSUMER_GROUP -> accessControlService.isConsumerGroupAccessible(node.getLabel(), clusterName);
      case CONNECT_CONNECTOR -> {
        Object connectObj = node.getMetadata() != null ? node.getMetadata().get("connect") : null;
        String connectName = connectObj instanceof String s ? s : "";
        yield accessControlService.isConnectorAccessible(connectName, node.getLabel(), clusterName);
      }
      case FLINK_JOB, REDPANDA_STREAM -> Mono.just(true);
    };
  }

  private ClusterTopology buildFilteredGraph(
      List<TopologyNode> accessibleNodes,
      Iterable<TopologyEdge> allEdges,
      @Nullable String focusNodeId,
      int depth,
      @Nullable String search) {
    Map<String, TopologyNode> nodesById = new LinkedHashMap<>();
    accessibleNodes.forEach(n -> nodesById.put(n.getId(), n));

    List<TopologyEdge> validEdges = new ArrayList<>();
    for (TopologyEdge edge : allEdges) {
      if (nodesById.containsKey(edge.getSource()) && nodesById.containsKey(edge.getTarget())) {
        validEdges.add(edge);
      }
    }

    Set<String> selectedIds = new HashSet<>(nodesById.keySet());
    if (StringUtils.hasText(focusNodeId) && nodesById.containsKey(focusNodeId)) {
      selectedIds = collectNeighborhood(focusNodeId, depth, validEdges);
    } else if (StringUtils.hasText(search)) {
      String needle = search.trim().toLowerCase(Locale.ROOT);
      Set<String> matched = new HashSet<>();
      for (TopologyNode n : accessibleNodes) {
        if (n.getLabel().toLowerCase(Locale.ROOT).contains(needle)
            || n.getId().toLowerCase(Locale.ROOT).contains(needle)) {
          matched.add(n.getId());
        }
      }
      Set<String> expanded = new HashSet<>(matched);
      for (TopologyEdge e : validEdges) {
        if (matched.contains(e.getSource()) || matched.contains(e.getTarget())) {
          expanded.add(e.getSource());
          expanded.add(e.getTarget());
        }
      }
      selectedIds = expanded;
    }

    Set<String> connectedIds = new HashSet<>();
    for (TopologyEdge e : validEdges) {
      if (selectedIds.contains(e.getSource()) && selectedIds.contains(e.getTarget())) {
        connectedIds.add(e.getSource());
        connectedIds.add(e.getTarget());
      }
    }

    Set<String> finalSelectedIds = selectedIds;
    List<TopologyNode> orderedNodes = accessibleNodes.stream()
        .filter(n -> finalSelectedIds.contains(n.getId()))
        .sorted(Comparator
            .comparing((TopologyNode n) -> !connectedIds.contains(n.getId()))
            .thenComparingInt(n -> nodeTypePriority(n.getType()))
            .thenComparing(TopologyNode::getLabel))
        .toList();

    int totalNodes = orderedNodes.size();
    boolean truncated = totalNodes > MAX_NODES;
    List<TopologyNode> cappedNodes = truncated ? orderedNodes.subList(0, MAX_NODES) : orderedNodes;
    Set<String> cappedIds = new HashSet<>();
    cappedNodes.forEach(n -> cappedIds.add(n.getId()));

    List<TopologyEdge> cappedEdges = validEdges.stream()
        .filter(e -> cappedIds.contains(e.getSource()) && cappedIds.contains(e.getTarget()))
        .toList();

    return ClusterTopology.builder()
        .nodes(cappedNodes)
        .edges(cappedEdges)
        .totalNodes(totalNodes)
        .totalEdges(validEdges.size())
        .truncated(truncated)
        .build();
  }

  private Set<String> collectNeighborhood(String rootId, int maxDepth, List<TopologyEdge> edges) {
    Map<String, List<String>> adjacency = new HashMap<>();
    for (TopologyEdge e : edges) {
      adjacency.computeIfAbsent(e.getSource(), k -> new ArrayList<>()).add(e.getTarget());
      adjacency.computeIfAbsent(e.getTarget(), k -> new ArrayList<>()).add(e.getSource());
    }
    Set<String> visited = new HashSet<>();
    Deque<String> queue = new ArrayDeque<>();
    Map<String, Integer> dist = new HashMap<>();
    visited.add(rootId);
    dist.put(rootId, 0);
    queue.add(rootId);

    while (!queue.isEmpty()) {
      String curr = queue.poll();
      int d = dist.getOrDefault(curr, 0);
      if (d >= maxDepth) {
        continue;
      }
      for (String next : adjacency.getOrDefault(curr, List.of())) {
        if (visited.add(next)) {
          dist.put(next, d + 1);
          queue.add(next);
        }
      }
    }
    return visited;
  }
}
