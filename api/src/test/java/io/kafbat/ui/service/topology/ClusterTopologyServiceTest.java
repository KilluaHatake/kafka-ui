package io.kafbat.ui.service.topology;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.kafbat.ui.model.KafkaCluster;
import io.kafbat.ui.model.topology.ClusterTopology.EdgeRelation;
import io.kafbat.ui.model.topology.ClusterTopology.NodeType;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyEdge;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyNode;
import io.kafbat.ui.service.rbac.AccessControlService;
import io.kafbat.ui.service.topology.TopologyContributor.TopologyContribution;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

class ClusterTopologyServiceTest {

  @Test
  void buildTopologyFiltersByRbacAndNeighborhoodDepth() {
    final AccessControlService acs = mock(AccessControlService.class);
    when(acs.isTopicAccessible("orders", "local")).thenReturn(Mono.just(true));
    when(acs.isTopicAccessible("secret-topic", "local")).thenReturn(Mono.just(false));
    when(acs.isConsumerGroupAccessible("orders-cg", "local")).thenReturn(Mono.just(true));
    when(acs.isConnectorAccessible(anyString(), anyString(), anyString())).thenReturn(Mono.just(true));

    final TopologyContributor c1 = cluster -> Mono.just(new TopologyContribution(
        List.of(
            TopologyNode.builder().id("topic:orders").type(NodeType.TOPIC).label("orders")
                .status("ACTIVE").metadata(Map.of()).build(),
            TopologyNode.builder().id("topic:secret-topic").type(NodeType.TOPIC).label("secret-topic")
                .status("ACTIVE").metadata(Map.of()).build(),
            TopologyNode.builder().id("group:orders-cg").type(NodeType.CONSUMER_GROUP).label("orders-cg")
                .status("STABLE").metadata(Map.of("lag", 12L)).build(),
            TopologyNode.builder().id("connect:c1/orders-sink").type(NodeType.CONNECT_CONNECTOR)
                .label("orders-sink").status("RUNNING").metadata(Map.of("connect", "c1")).build()
        ),
        List.of(
            TopologyEdge.builder().id("e1").source("topic:orders").target("group:orders-cg")
                .relation(EdgeRelation.CONSUMES).metadata(Map.of()).build(),
            TopologyEdge.builder().id("e2").source("topic:orders").target("connect:c1/orders-sink")
                .relation(EdgeRelation.CONSUMES).metadata(Map.of()).build(),
            TopologyEdge.builder().id("e3").source("topic:secret-topic").target("group:orders-cg")
                .relation(EdgeRelation.CONSUMES).metadata(Map.of()).build()
        )
    ));

    final ClusterTopologyService service = new ClusterTopologyService(List.of(c1), acs);
    final KafkaCluster cluster = KafkaCluster.builder().name("local").build();

    StepVerifier.create(service.buildTopology(cluster, "topic:orders", 1, null, true))
        .assertNext(topology -> {
          assertThat(topology.getNodes()).extracting(TopologyNode::getId)
              .containsExactlyInAnyOrder("topic:orders", "group:orders-cg", "connect:c1/orders-sink");
          assertThat(topology.getEdges()).extracting(TopologyEdge::getId)
              .containsExactlyInAnyOrder("e1", "e2");
        })
        .verifyComplete();
  }

  @Test
  void buildTopologyPrioritizesConnectorsAndConsumersOverLargeTopicLists() {
    final AccessControlService acs = mock(AccessControlService.class);
    when(acs.isTopicAccessible(anyString(), anyString())).thenReturn(Mono.just(true));
    when(acs.isConsumerGroupAccessible(anyString(), anyString())).thenReturn(Mono.just(true));
    when(acs.isConnectorAccessible(anyString(), anyString(), anyString())).thenReturn(Mono.just(true));

    final List<TopologyNode> nodes = new ArrayList<>();
    final List<TopologyEdge> edges = new ArrayList<>();
    nodes.add(TopologyNode.builder()
        .id("connect:c1/src-db")
        .type(NodeType.CONNECT_CONNECTOR)
        .label("src-db")
        .status("RUNNING")
        .metadata(Map.of("connect", "c1", "connectorType", "SOURCE"))
        .build());
    nodes.add(TopologyNode.builder()
        .id("group:sink-cg")
        .type(NodeType.CONSUMER_GROUP)
        .label("sink-cg")
        .status("STABLE")
        .metadata(Map.of("lag", 0L))
        .build());

    for (int i = 0; i < 150; i++) {
      String topicName = String.format("table-%03d", i);
      String topicId = "topic:" + topicName;
      nodes.add(TopologyNode.builder()
          .id(topicId)
          .type(NodeType.TOPIC)
          .label(topicName)
          .status("ACTIVE")
          .metadata(Map.of())
          .build());
      edges.add(TopologyEdge.builder()
          .id("p-" + i)
          .source("connect:c1/src-db")
          .target(topicId)
          .relation(EdgeRelation.PRODUCES)
          .metadata(Map.of())
          .build());
      edges.add(TopologyEdge.builder()
          .id("c-" + i)
          .source(topicId)
          .target("group:sink-cg")
          .relation(EdgeRelation.CONSUMES)
          .metadata(Map.of())
          .build());
    }

    final TopologyContributor contributor = cluster -> Mono.just(new TopologyContribution(nodes, edges));
    final ClusterTopologyService service = new ClusterTopologyService(List.of(contributor), acs);
    final KafkaCluster cluster = KafkaCluster.builder().name("local").build();

    StepVerifier.create(service.buildTopology(cluster, null, 2, null, true))
        .assertNext(topology -> {
          assertThat(topology.isTruncated()).isFalse();
          assertThat(topology.getNodes()).hasSize(152);
          assertThat(topology.getNodes().get(0).getId()).isEqualTo("connect:c1/src-db");
          assertThat(topology.getNodes().get(1).getId()).isEqualTo("group:sink-cg");
        })
        .verifyComplete();
  }
}
