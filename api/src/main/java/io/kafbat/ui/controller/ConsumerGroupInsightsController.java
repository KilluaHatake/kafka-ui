package io.kafbat.ui.controller;

import static io.kafbat.ui.model.rbac.permission.ConsumerGroupAction.VIEW;

import io.kafbat.ui.exception.ValidationException;
import io.kafbat.ui.model.ConsumerGroupOffsetsResetDTO;
import io.kafbat.ui.model.offsets.OffsetsResetPreview;
import io.kafbat.ui.model.rbac.AccessContext;
import io.kafbat.ui.model.rbac.permission.TopicAction;
import io.kafbat.ui.service.ConsumerLagHistoryService;
import io.kafbat.ui.service.ConsumerLagHistoryService.ConsumerGroupLagTrend;
import io.kafbat.ui.service.OffsetsResetService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

@RestController
@RequiredArgsConstructor
public class ConsumerGroupInsightsController extends AbstractController {

  private final OffsetsResetService offsetsResetService;
  private final ConsumerLagHistoryService consumerLagHistoryService;

  @PostMapping("/api/clusters/{clusterName}/consumer-groups/{group}/offsets/preview")
  public Mono<ResponseEntity<OffsetsResetPreview>> previewOffsetsReset(
      @PathVariable String clusterName,
      @PathVariable String group,
      @RequestBody Mono<ConsumerGroupOffsetsResetDTO> resetDto) {
    return resetDto.flatMap(reset -> {
      if (!StringUtils.hasText(reset.getTopic()) || reset.getResetType() == null) {
        return Mono.error(new ValidationException("topic and resetType are required for preview"));
      }
      var context = AccessContext.builder()
          .cluster(clusterName)
          .topicActions(reset.getTopic(), TopicAction.VIEW)
          .consumerGroupActions(group, VIEW)
          .operationName("previewOffsetsReset")
          .build();

      return validateAccess(context)
          .then(offsetsResetService.previewResetOffsets(getCluster(clusterName), group, reset))
          .map(ResponseEntity::ok)
          .doOnEach(sig -> audit(context, sig));
    });
  }

  @GetMapping("/api/clusters/{clusterName}/consumer-groups/{group}/lag-trend")
  public Mono<ResponseEntity<ConsumerGroupLagTrend>> getConsumerGroupLagTrend(
      @PathVariable String clusterName,
      @PathVariable String group) {
    var context = AccessContext.builder()
        .cluster(clusterName)
        .consumerGroupActions(group, VIEW)
        .operationName("getConsumerGroupLagTrend")
        .build();

    return validateAccess(context)
        .then(Mono.fromSupplier(() ->
            ResponseEntity.ok(consumerLagHistoryService.getGroupLagTrend(getCluster(clusterName).getName(), group))))
        .doOnEach(sig -> audit(context, sig));
  }
}
