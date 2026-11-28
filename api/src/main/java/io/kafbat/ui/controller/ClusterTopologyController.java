package io.kafbat.ui.controller;

import io.kafbat.ui.model.rbac.AccessContext;
import io.kafbat.ui.model.topology.ClusterTopology;
import io.kafbat.ui.service.topology.ClusterTopologyService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

@RestController
@RequiredArgsConstructor
public class ClusterTopologyController extends AbstractController {

  private final ClusterTopologyService clusterTopologyService;

  @GetMapping("/api/clusters/{clusterName}/topology")
  public Mono<ResponseEntity<ClusterTopology>> getClusterTopology(
      @PathVariable String clusterName,
      @RequestParam(required = false) String focusNodeId,
      @RequestParam(defaultValue = "2") int depth,
      @RequestParam(required = false) String search,
      @RequestParam(defaultValue = "true") boolean includeConsumerGroups) {
    var context = AccessContext.builder()
        .cluster(clusterName)
        .operationName("getClusterTopology")
        .build();

    return validateAccess(context)
        .then(clusterTopologyService.buildTopology(
            getCluster(clusterName), focusNodeId, depth, search, includeConsumerGroups))
        .map(ResponseEntity::ok)
        .doOnEach(sig -> audit(context, sig));
  }
}
