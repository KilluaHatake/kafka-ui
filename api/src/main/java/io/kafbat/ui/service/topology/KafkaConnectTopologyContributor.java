package io.kafbat.ui.service.topology;

import io.kafbat.ui.model.ConnectorTypeDTO;
import io.kafbat.ui.model.FullConnectorInfoDTO;
import io.kafbat.ui.model.KafkaCluster;
import io.kafbat.ui.model.topology.ClusterTopology.EdgeRelation;
import io.kafbat.ui.model.topology.ClusterTopology.NodeType;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyEdge;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyNode;
import io.kafbat.ui.service.KafkaConnectService;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

@Component
@RequiredArgsConstructor
@Slf4j
public class KafkaConnectTopologyContributor implements TopologyContributor {

  private static final Duration CONNECT_FETCH_TIMEOUT = Duration.ofSeconds(5);
  private static final int CONNECT_CONFIG_CONCURRENCY = 4;

  private final KafkaConnectService kafkaConnectService;

  public static String connectorNodeId(String connectName, String connectorName) {
    return "connect:" + connectName + "/" + connectorName;
  }

  @Override
  public Mono<TopologyContribution> contribute(KafkaCluster cluster) {
    if (cluster.getOriginalProperties().getKafkaConnect() == null
        || cluster.getOriginalProperties().getKafkaConnect().isEmpty()) {
      return Mono.just(TopologyContribution.empty());
    }

    return kafkaConnectService.getAllConnectors(cluster, null, false)
        .timeout(CONNECT_FETCH_TIMEOUT)
        .flatMap(
            connector -> kafkaConnectService
                .getConnectorConfig(cluster, connector.getConnect(), connector.getName())
                .timeout(CONNECT_FETCH_TIMEOUT)
                .onErrorResume(th -> Mono.just(Map.of()))
                .map(config -> buildForConnector(connector, config)),
            CONNECT_CONFIG_CONCURRENCY)
        .collectList()
        .map(list -> {
          List<TopologyNode> nodes = new ArrayList<>();
          List<TopologyEdge> edges = new ArrayList<>();
          for (var c : list) {
            nodes.addAll(c.nodes());
            edges.addAll(c.edges());
          }
          return new TopologyContribution(nodes, edges);
        })
        .onErrorResume(th -> {
          log.warn("Failed to collect Kafka Connect topology for cluster '{}': {}",
              cluster.getName(), th.getMessage());
          return Mono.just(TopologyContribution.empty());
        });
  }

  private TopologyContribution buildForConnector(
      FullConnectorInfoDTO connector,
      Map<String, Object> config) {
    final String connectName = connector.getConnect();
    final String connectorName = connector.getName();
    final String connectorNodeId = connectorNodeId(connectName, connectorName);

    String state = connector.getStatus() != null && connector.getStatus().getState() != null
        ? connector.getStatus().getState().name()
        : "UNKNOWN";
    if ("RUNNING".equals(state)
        && connector.getFailedTasksCount() != null
        && connector.getFailedTasksCount() > 0) {
      state = "TASK_FAILED";
    }

    Map<String, Object> meta = new HashMap<>();
    meta.put("connect", connectName);
    meta.put("connectorName", connectorName);
    if (connector.getType() != null) {
      meta.put("connectorType", connector.getType().name());
    }
    if (connector.getTasksCount() != null) {
      meta.put("tasksCount", connector.getTasksCount());
    }
    if (connector.getFailedTasksCount() != null) {
      meta.put("failedTasksCount", connector.getFailedTasksCount());
    }
    if (connector.getConsumer() != null) {
      meta.put("consumerGroup", connector.getConsumer());
    }

    final List<TopologyNode> nodes = new ArrayList<>();
    final List<TopologyEdge> edges = new ArrayList<>();

    nodes.add(TopologyNode.builder()
        .id(connectorNodeId)
        .type(NodeType.CONNECT_CONNECTOR)
        .label(connectorName)
        .status(state)
        .metadata(meta)
        .build());

    Set<String> topics = new LinkedHashSet<>();
    if (connector.getTopics() != null) {
      topics.addAll(connector.getTopics());
    }
    Object configuredTopics = config.get("topics");
    if (configuredTopics instanceof String s && StringUtils.hasText(s)) {
      for (String token : s.split(",")) {
        if (StringUtils.hasText(token)) {
          topics.add(token.trim());
        }
      }
    }

    boolean isSource = connector.getType() == ConnectorTypeDTO.SOURCE;
    for (String topic : topics) {
      String topicNodeId = KafkaClusterTopologyContributor.topicNodeId(topic);
      if (isSource) {
        edges.add(TopologyEdge.builder()
            .id("edge:" + connectorNodeId + "->" + topicNodeId + ":PRODUCES")
            .source(connectorNodeId)
            .target(topicNodeId)
            .relation(EdgeRelation.PRODUCES)
            .metadata(Map.of("connect", connectName))
            .build());
      } else {
        edges.add(TopologyEdge.builder()
            .id("edge:" + topicNodeId + "->" + connectorNodeId + ":CONSUMES")
            .source(topicNodeId)
            .target(connectorNodeId)
            .relation(EdgeRelation.CONSUMES)
            .metadata(Map.of("connect", connectName))
            .build());
      }
    }

    Object dlqTopic = config.get("errors.deadletterqueue.topic.name");
    if (dlqTopic instanceof String dlq && StringUtils.hasText(dlq)) {
      String dlqNodeId = KafkaClusterTopologyContributor.topicNodeId(dlq.trim());
      edges.add(TopologyEdge.builder()
          .id("edge:" + connectorNodeId + "->" + dlqNodeId + ":ROUTES_DLQ")
          .source(connectorNodeId)
          .target(dlqNodeId)
          .relation(EdgeRelation.ROUTES_DLQ)
          .metadata(Map.of("connect", connectName))
          .build());
    }

    return new TopologyContribution(nodes, edges);
  }
}
