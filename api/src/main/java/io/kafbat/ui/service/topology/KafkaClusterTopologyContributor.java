package io.kafbat.ui.service.topology;

import io.kafbat.ui.model.KafkaCluster;
import io.kafbat.ui.model.Statistics;
import io.kafbat.ui.model.topology.ClusterTopology.EdgeRelation;
import io.kafbat.ui.model.topology.ClusterTopology.NodeType;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyEdge;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyNode;
import io.kafbat.ui.service.StatisticsCache;
import io.kafbat.ui.service.metrics.scrape.ScrapedClusterState;
import io.kafbat.ui.util.ConsumerGroupUtil;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.kafka.common.TopicPartition;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

@Component
@RequiredArgsConstructor
public class KafkaClusterTopologyContributor implements TopologyContributor {

  private final StatisticsCache statisticsCache;

  public static String topicNodeId(String topicName) {
    return "topic:" + topicName;
  }

  public static String groupNodeId(String groupId) {
    return "group:" + groupId;
  }

  @Override
  public Mono<TopologyContribution> contribute(KafkaCluster cluster) {
    return Mono.fromSupplier(() -> buildContribution(cluster));
  }

  private TopologyContribution buildContribution(KafkaCluster cluster) {
    Statistics stats = statisticsCache.get(cluster);
    ScrapedClusterState state = stats != null ? stats.getClusterState() : null;
    if (state == null) {
      return TopologyContribution.empty();
    }

    Map<String, ScrapedClusterState.TopicState> topicStates =
        state.getTopicStates() != null ? state.getTopicStates() : Map.of();
    Map<String, ScrapedClusterState.ConsumerGroupState> groupStates =
        state.getConsumerGroupsStates() != null ? state.getConsumerGroupsStates() : Map.of();

    List<TopologyNode> nodes = new ArrayList<>();
    List<TopologyEdge> edges = new ArrayList<>();
    collectTopicNodes(topicStates, nodes);
    collectConsumerGroupNodesAndEdges(groupStates, topicStates, nodes, edges);
    return new TopologyContribution(nodes, edges);
  }

  private void collectTopicNodes(
      Map<String, ScrapedClusterState.TopicState> topicStates,
      List<TopologyNode> nodes) {
    for (var entry : topicStates.entrySet()) {
      String topicName = entry.getKey();
      var ts = entry.getValue();
      if (topicName == null || topicName.startsWith("_") || ts == null) {
        continue;
      }
      int partitions = ts.description() != null && ts.description().partitions() != null
          ? ts.description().partitions().size()
          : 0;
      long messageCount = 0L;
      if (ts.endOffsets() != null && ts.startOffsets() != null) {
        for (var part : ts.endOffsets().entrySet()) {
          long start = ts.startOffsets().getOrDefault(part.getKey(), 0L);
          messageCount += Math.max(0L, part.getValue() - start);
        }
      }
      boolean isDlq = topicName.toLowerCase().endsWith("dlq")
          || topicName.toLowerCase().contains(".dlq")
          || topicName.toLowerCase().contains("-dlq");

      Map<String, Object> meta = new HashMap<>();
      meta.put("partitions", partitions);
      meta.put("messages", messageCount);
      meta.put("dlq", isDlq);

      nodes.add(TopologyNode.builder()
          .id(topicNodeId(topicName))
          .type(NodeType.TOPIC)
          .label(topicName)
          .status(isDlq ? "DLQ" : "ACTIVE")
          .metadata(meta)
          .build());
    }
  }

  private void collectConsumerGroupNodesAndEdges(
      Map<String, ScrapedClusterState.ConsumerGroupState> groupStates,
      Map<String, ScrapedClusterState.TopicState> topicStates,
      List<TopologyNode> nodes,
      List<TopologyEdge> edges) {
    for (var entry : groupStates.entrySet()) {
      String groupId = entry.getKey();
      var gs = entry.getValue();
      if (groupId == null || gs == null) {
        continue;
      }

      Set<String> subscribedTopics = new LinkedHashSet<>();
      Map<TopicPartition, Long> committed =
          gs.committedOffsets() != null ? gs.committedOffsets() : Map.of();
      committed.keySet().forEach(tp -> subscribedTopics.add(tp.topic()));

      if (gs.description() != null && gs.description().members() != null) {
        gs.description().members().forEach(m -> {
          if (m.assignment() != null && m.assignment().topicPartitions() != null) {
            m.assignment().topicPartitions().forEach(tp -> subscribedTopics.add(tp.topic()));
          }
        });
      }

      Map<TopicPartition, Long> endOffsets = new HashMap<>();
      for (TopicPartition tp : committed.keySet()) {
        var ts = topicStates.get(tp.topic());
        if (ts != null && ts.endOffsets() != null && ts.endOffsets().containsKey(tp.partition())) {
          endOffsets.put(tp, ts.endOffsets().get(tp.partition()));
        }
      }
      Long lag = ConsumerGroupUtil.calculateConsumerLag(committed, endOffsets);

      String groupStatus = gs.description() != null && gs.description().state() != null
          ? gs.description().state().name()
          : "UNKNOWN";
      int members = gs.description() != null && gs.description().members() != null
          ? gs.description().members().size()
          : 0;

      Map<String, Object> meta = new HashMap<>();
      meta.put("state", groupStatus);
      meta.put("members", members);
      if (lag != null) {
        meta.put("lag", lag);
      }

      String groupNodeId = groupNodeId(groupId);
      nodes.add(TopologyNode.builder()
          .id(groupNodeId)
          .type(NodeType.CONSUMER_GROUP)
          .label(groupId)
          .status(groupStatus)
          .metadata(meta)
          .build());

      for (String topic : subscribedTopics) {
        if (topic.startsWith("_")) {
          continue;
        }
        String topicNodeId = topicNodeId(topic);
        edges.add(TopologyEdge.builder()
            .id("edge:" + topicNodeId + "->" + groupNodeId + ":CONSUMES")
            .source(topicNodeId)
            .target(groupNodeId)
            .relation(EdgeRelation.CONSUMES)
            .metadata(lag != null ? Map.of("lag", lag) : Map.of())
            .build());
      }
    }
  }
}
