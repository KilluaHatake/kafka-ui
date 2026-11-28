package io.kafbat.ui.controller;

import static io.kafbat.ui.model.rbac.permission.TopicAction.MESSAGES_PRODUCE;
import static io.kafbat.ui.model.rbac.permission.TopicAction.MESSAGES_READ;

import io.kafbat.ui.exception.ApprovalRequiredException;
import io.kafbat.ui.exception.ValidationException;
import io.kafbat.ui.model.approval.ApprovalRequest;
import io.kafbat.ui.model.approval.ApprovalTargetType;
import io.kafbat.ui.model.rbac.AccessContext;
import io.kafbat.ui.service.TopicReplayService;
import io.kafbat.ui.service.TopicReplayService.TopicReplayRequest;
import io.kafbat.ui.service.TopicReplayService.TopicReplayResponse;
import io.kafbat.ui.service.approval.ApprovalService;
import java.util.LinkedHashMap;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

@RestController
@RequiredArgsConstructor
public class TopicReplayController extends AbstractController {

  private final TopicReplayService topicReplayService;
  private final ApprovalService approvalService;

  @PostMapping("/api/clusters/{clusterName}/topics/{topicName}/replay")
  public Mono<ResponseEntity<TopicReplayResponse>> replayTopicMessages(
      @PathVariable String clusterName,
      @PathVariable String topicName,
      @RequestBody Mono<TopicReplayRequest> requestMono) {
    return requestMono.flatMap(request -> {
      try {
        topicReplayService.validateRequest(request);
      } catch (ValidationException ex) {
        return Mono.error(ex);
      }

      String targetTopic = request.getTargetTopic();
      if (approvalService.isApprovalTopic(clusterName, topicName)
          || approvalService.isApprovalTopic(clusterName, targetTopic)) {
        return Mono.error(new ValidationException("Cannot replay messages to or from internal approval topic"));
      }

      var context = AccessContext.builder()
          .cluster(clusterName)
          .topicActions(topicName, MESSAGES_READ)
          .topicActions(targetTopic, MESSAGES_PRODUCE)
          .operationName("replayTopicMessages")
          .build();

      return validateAccess(context).then(
          Mono.defer(() -> {
            var cluster = getCluster(clusterName);
            if (request.isDryRun()) {
              return topicReplayService.replayMessages(cluster, topicName, request).map(ResponseEntity::ok);
            }
            return getAuthenticatedUserOrSystemFallback().flatMap(user -> {
              if (approvalService.isApprovalRequired(ApprovalTargetType.DLQ_REPLAY, clusterName, user)) {
                Map<String, Object> metadata = new LinkedHashMap<>();
                metadata.put("sourceTopic", topicName);
                metadata.put("targetTopic", targetTopic);
                metadata.put("stripDlqHeaders", request.isStripDlqHeaders());
                metadata.put("items", request.getItems());
                if (request.getOverrideValue() != null) {
                  metadata.put("overrideValue", request.getOverrideValue());
                }
                if (request.getTargetPartition() != null) {
                  metadata.put("targetPartition", request.getTargetPartition());
                }

                return approvalService.createRequest(
                    clusterName,
                    ApprovalTargetType.DLQ_REPLAY,
                    topicName + " -> " + targetTopic,
                    null,
                    user,
                    Map.of("sourceTopic", topicName, "messageCount", request.getItems().size()),
                    Map.of(
                        "targetTopic", targetTopic,
                        "stripDlqHeaders", request.isStripDlqHeaders(),
                        "messageCount", request.getItems().size()),
                    metadata
                ).flatMap((ApprovalRequest req) -> Mono.error(new ApprovalRequiredException(
                    "DLQ message replay submitted for approval (ID: " + req.getId() + ")",
                    req.getId())));
              }
              return topicReplayService.replayMessages(cluster, topicName, request).map(ResponseEntity::ok);
            });
          })
      ).doOnEach(sig -> audit(context, sig));
    });
  }
}
