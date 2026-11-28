package io.kafbat.ui.model.topology;

import java.util.List;
import java.util.Map;
import lombok.Builder;
import lombok.Value;

@Value
@Builder
public class ClusterTopology {
  List<TopologyNode> nodes;
  List<TopologyEdge> edges;
  int totalNodes;
  int totalEdges;
  boolean truncated;

  public enum NodeType {
    TOPIC,
    CONSUMER_GROUP,
    CONNECT_CONNECTOR,
    FLINK_JOB,
    REDPANDA_STREAM
  }

  public enum EdgeRelation {
    PRODUCES,
    CONSUMES,
    ROUTES_DLQ
  }

  @Value
  @Builder
  public static class TopologyNode {
    String id;
    NodeType type;
    String label;
    String status;
    Map<String, Object> metadata;
  }

  @Value
  @Builder
  public static class TopologyEdge {
    String id;
    String source;
    String target;
    EdgeRelation relation;
    Map<String, Object> metadata;
  }
}
