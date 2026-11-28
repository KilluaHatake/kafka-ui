package io.kafbat.ui.service.topology;

import io.kafbat.ui.model.KafkaCluster;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyEdge;
import io.kafbat.ui.model.topology.ClusterTopology.TopologyNode;
import java.util.List;
import reactor.core.publisher.Mono;

public interface TopologyContributor {

  Mono<TopologyContribution> contribute(KafkaCluster cluster);

  record TopologyContribution(List<TopologyNode> nodes, List<TopologyEdge> edges) {
    public static TopologyContribution empty() {
      return new TopologyContribution(List.of(), List.of());
    }
  }
}
