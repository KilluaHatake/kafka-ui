package io.kafbat.ui.service.approval;

import static java.nio.charset.StandardCharsets.UTF_8;

import com.google.common.annotations.VisibleForTesting;
import io.kafbat.ui.config.ApprovalProperties;
import io.kafbat.ui.config.auth.AuthenticatedUser;
import io.kafbat.ui.exception.NotFoundException;
import io.kafbat.ui.exception.ValidationException;
import io.kafbat.ui.model.ConnectorActionDTO;
import io.kafbat.ui.model.KafkaCluster;
import io.kafbat.ui.model.NewConnectorDTO;
import io.kafbat.ui.model.TopicCreationDTO;
import io.kafbat.ui.model.TopicUpdateDTO;
import io.kafbat.ui.model.approval.ApprovalRequest;
import io.kafbat.ui.model.approval.ApprovalStatus;
import io.kafbat.ui.model.approval.ApprovalTargetType;
import io.kafbat.ui.model.rbac.AccessContext;
import io.kafbat.ui.model.rbac.Permission;
import io.kafbat.ui.model.rbac.Role;
import io.kafbat.ui.service.AdminClientService;
import io.kafbat.ui.service.BrokerService;
import io.kafbat.ui.service.ClustersStorage;
import io.kafbat.ui.service.ConsumerGroupService;
import io.kafbat.ui.service.KafkaConfigSanitizer;
import io.kafbat.ui.service.KafkaConnectService;
import io.kafbat.ui.service.MessagesService;
import io.kafbat.ui.service.ReactiveAdminClient;
import io.kafbat.ui.service.TopicReplayService;
import io.kafbat.ui.service.TopicsService;
import io.kafbat.ui.service.audit.AuditService;
import io.kafbat.ui.service.rbac.AccessControlService;
import io.kafbat.ui.util.KafkaClientSslPropertiesUtil;
import jakarta.annotation.PostConstruct;
import java.io.Closeable;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Properties;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;
import java.util.stream.Collectors;
import javax.annotation.Nullable;
import lombok.RequiredArgsConstructor;
import lombok.Setter;
import lombok.extern.slf4j.Slf4j;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.config.TopicConfig;
import org.apache.kafka.common.serialization.ByteArrayDeserializer;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.util.retry.Retry;

@Service
@RequiredArgsConstructor
@Slf4j
public class ApprovalService implements Closeable {

  private static final Duration REACTIVE_TIMEOUT = Duration.ofSeconds(5);
  private static final Duration BLOCK_TIMEOUT = Duration.ofSeconds(10);
  private static final Duration TOPIC_BLOCK_TIMEOUT = Duration.ofSeconds(5);

  private final ApprovalProperties approvalProperties;
  private final ClustersStorage clustersStorage;
  private final AdminClientService adminClientService;
  private final AuditService auditService;
  private final TopicsService topicsService;
  private final KafkaConnectService kafkaConnectService;
  private final BrokerService brokerService;
  private final ConsumerGroupService consumerGroupService;
  private final AccessControlService accessControlService;
  private final KafkaConfigSanitizer kafkaConfigSanitizer;

  @Setter(onMethod_ = @Autowired(required = false))
  private TopicReplayService topicReplayService;

  // In-memory cache: clusterName -> (requestId -> ApprovalRequest)
  private final Map<String, Map<String, ApprovalRequest>> requestsCache = new ConcurrentHashMap<>();
  private final Map<String, KafkaProducer<byte[], byte[]>> producers = new ConcurrentHashMap<>();

  @PostConstruct
  public void init() {
    for (var cluster : clustersStorage.getKafkaClusters()) {
      ensureClusterInitialized(cluster);
    }
  }

  public void ensureClusterInitialized(KafkaCluster cluster) {
    if (cluster == null) {
      return;
    }
    requestsCache.computeIfAbsent(cluster.getName(), k -> new ConcurrentHashMap<>());
    initTopicAndProducer(cluster);
  }

  public ApprovalProperties getApprovalProperties(@Nullable String clusterName) {
    if (clusterName != null && clustersStorage != null) {
      var clusterOpt = clustersStorage.getClusterByName(clusterName);
      if (clusterOpt.isPresent()) {
        var clusterApproval = clusterOpt.get().getOriginalProperties().getApproval();
        if (clusterApproval != null) {
          return clusterApproval;
        }
      }
    }
    return approvalProperties;
  }

  public Set<String> getUserRolesForCluster(@Nullable String clusterName, AuthenticatedUser user) {
    if (user == null || user.groups() == null || user.groups().isEmpty()) {
      return Set.of();
    }
    if (accessControlService == null || !accessControlService.isRbacEnabled()
        || accessControlService.getRoles() == null || accessControlService.getRoles().isEmpty()) {
      return Set.copyOf(user.groups());
    }
    if (clusterName == null) {
      return Set.copyOf(user.groups());
    }
    return accessControlService.getRoles().stream()
        .filter(role -> role != null && role.getName() != null && user.groups().contains(role.getName()))
        .filter(role -> role.getClusters() != null && role.getClusters().stream()
            .anyMatch(c -> matchesClusterPattern(clusterName, c)))
        .map(Role::getName)
        .collect(Collectors.toSet());
  }

  private boolean matchesClusterPattern(String clusterName, @Nullable String pattern) {
    if (pattern == null) {
      return false;
    }
    if (pattern.equalsIgnoreCase(clusterName) || ".*".equals(pattern)) {
      return true;
    }
    try {
      return Pattern.compile(pattern).matcher(clusterName).matches();
    } catch (PatternSyntaxException ex) {
      log.warn("Invalid cluster pattern '{}' in RBAC role", pattern, ex);
      return false;
    }
  }

  public boolean isDirectApply(@Nullable String clusterName, AuthenticatedUser user) {
    Set<String> roles = getUserRolesForCluster(clusterName, user);
    var props = getApprovalProperties(clusterName);
    return props != null && props.getDirectApplyRoles() != null
        && roles.stream().anyMatch(role -> props.getDirectApplyRoles().contains(role));
  }

  public boolean isDirectApply(AuthenticatedUser user) {
    return isDirectApply(null, user);
  }

  public boolean isApprover(@Nullable String clusterName, AuthenticatedUser user) {
    Set<String> roles = getUserRolesForCluster(clusterName, user);
    var props = getApprovalProperties(clusterName);
    return props != null && props.getApproverRoles() != null
        && roles.stream().anyMatch(role -> props.getApproverRoles().contains(role));
  }

  public boolean isApprover(AuthenticatedUser user) {
    return isApprover(null, user);
  }

  public boolean isApprovalRequired(ApprovalTargetType type, @Nullable String clusterName, AuthenticatedUser user) {
    var props = getApprovalProperties(clusterName);
    if (props == null || !props.isEnabled()) {
      return false;
    }

    boolean gated = switch (type) {
      case TOPIC_CREATE -> props.isRequireTopicCreation();
      case TOPIC_CONFIG_UPDATE -> props.isRequireTopicConfigUpdates();
      case CONNECTOR_CREATE, CONNECTOR_UPDATE, CONNECTOR_ACTION -> props.isRequireConnectorDeployments();
      case BROKER_CONFIG_UPDATE -> props.isRequireBrokerConfigUpdates();
      case CONSUMER_GROUP_DELETE -> props.isRequireConsumerGroupDelete();
      case CONNECTOR_RESET_OFFSETS -> props.isRequireConnectorResetOffsets();
      case DLQ_REPLAY -> props.isRequireDlqReplay();
    };

    if (!gated) {
      return false;
    }

    return !isDirectApply(clusterName, user);
  }

  public boolean isApprovalRequired(ApprovalTargetType type, AuthenticatedUser user) {
    return isApprovalRequired(type, null, user);
  }

  public boolean canManageWorkflowSettings(@Nullable String clusterName, AuthenticatedUser user) {
    if (accessControlService != null && !accessControlService.isRbacEnabled()) {
      return true;
    }
    return isApprover(clusterName, user) || isDirectApply(clusterName, user);
  }

  public boolean canManageWorkflowSettings(AuthenticatedUser user) {
    return canManageWorkflowSettings(null, user);
  }

  public boolean canAccessApprovals(String clusterName, AuthenticatedUser user) {
    if (accessControlService != null && !accessControlService.isRbacEnabled()) {
      return true;
    }
    if (isApprover(clusterName, user) || isDirectApply(clusterName, user)) {
      return true;
    }
    if (accessControlService == null) {
      return true;
    }
    List<Permission> permissions = accessControlService.getUserPermissions(user, clusterName);
    if (permissions == null || permissions.isEmpty()) {
      return false;
    }
    return permissions.stream().anyMatch(this::hasMutationAction);
  }

  private boolean hasMutationAction(Permission permission) {
    if (permission.getActions() == null) {
      return false;
    }
    return permission.getActions().stream()
        .anyMatch(action -> !action.equalsIgnoreCase("view") && !action.equalsIgnoreCase("messages_read"));
  }

  public Mono<ApprovalRequest> createRequest(
      String clusterName,
      ApprovalTargetType type,
      String targetName,
      @Nullable String connectName,
      AuthenticatedUser requester,
      @Nullable Map<String, Object> oldConfig,
      Map<String, Object> newConfig,
      @Nullable Map<String, Object> metadata
  ) {
    String now = DateTimeFormatter.ISO_INSTANT.format(Instant.now());
    ApprovalRequest request = ApprovalRequest.builder()
        .id(UUID.randomUUID().toString())
        .clusterName(clusterName)
        .type(type)
        .targetName(targetName)
        .connectName(connectName)
        .requesterEmail(requester.principal())
        .requesterRoles(requester.groups() != null ? requester.groups().stream().toList() : List.of())
        .status(ApprovalStatus.PENDING)
        .createdAt(now)
        .updatedAt(now)
        .oldConfig(oldConfig)
        .newConfig(newConfig)
        .metadata(metadata)
        .build();

    requestsCache.computeIfAbsent(clusterName, k -> new ConcurrentHashMap<>()).put(request.getId(), request);
    writeRecordToTopic(clusterName, request);

    log.info("Created approval request {} for [{}] {} on cluster '{}' by '{}'",
        request.getId(), type, targetName, clusterName, requester.principal());

    return Mono.just(request);
  }

  public ApprovalRequest sanitizeForDisplay(ApprovalRequest request) {
    if (request == null) {
      return null;
    }
    return request.toBuilder()
        .oldConfig(sanitizeConfig(request.getOldConfig()))
        .newConfig(sanitizeConfig(request.getNewConfig()))
        .metadata(sanitizeConfig(request.getMetadata()))
        .build();
  }

  @Nullable
  @SuppressWarnings("unchecked")
  private Map<String, Object> sanitizeConfig(@Nullable Map<String, Object> config) {
    if (config == null) {
      return null;
    }
    Map<String, Object> sanitized = new HashMap<>();
    config.forEach((k, v) -> {
      if (v instanceof Map<?, ?> nested) {
        sanitized.put(k, sanitizeConfig((Map<String, Object>) nested));
      } else {
        sanitized.put(k, kafkaConfigSanitizer.sanitize(k, v));
      }
    });
    return sanitized;
  }

  public Flux<ApprovalRequest> getRequests(
      String clusterName,
      @Nullable ApprovalStatus status,
      @Nullable ApprovalTargetType type
  ) {
    Map<String, ApprovalRequest> clusterMap = requestsCache.getOrDefault(clusterName, Map.of());
    return Flux.fromIterable(clusterMap.values())
        .filter(r -> status == null || r.getStatus() == status)
        .filter(r -> type == null || r.getType() == type)
        .sort(Comparator.comparing(ApprovalRequest::getCreatedAt).reversed());
  }

  public Mono<ApprovalRequest> getRequest(String clusterName, String id) {
    Map<String, ApprovalRequest> clusterMap = requestsCache.get(clusterName);
    if (clusterMap == null || !clusterMap.containsKey(id)) {
      return Mono.error(new NotFoundException(
          "Approval request %s not found in cluster %s".formatted(id, clusterName)));
    }
    return Mono.just(clusterMap.get(id));
  }

  public Mono<ApprovalRequest> approveRequest(
      KafkaCluster cluster,
      String id,
      AuthenticatedUser approver
  ) {
    if (!isApprover(cluster.getName(), approver)) {
      return Mono.error(new AccessDeniedException("User is not authorized to approve configuration requests"));
    }

    return getRequest(cluster.getName(), id).flatMap(request -> {
      synchronized (request) {
        if (request.getStatus() != ApprovalStatus.PENDING) {
          return Mono.error(new ValidationException(
              "Only PENDING requests can be approved. Current status: " + request.getStatus()));
        }
        request.setStatus(ApprovalStatus.APPROVED);
        request.setApproverEmail(approver.principal());
        request.setUpdatedAt(DateTimeFormatter.ISO_INSTANT.format(Instant.now()));
      }

      return executeApprovedAction(cluster, request)
          .then(Mono.fromCallable(() -> {
            String now = DateTimeFormatter.ISO_INSTANT.format(Instant.now());
            synchronized (request) {
              request.setStatus(ApprovalStatus.EXECUTED);
              request.setApproverEmail(approver.principal());
              request.setUpdatedAt(now);
            }

            requestsCache.computeIfAbsent(cluster.getName(), k -> new ConcurrentHashMap<>())
                .put(request.getId(), request);
            writeRecordToTopic(cluster.getName(), request);

            auditService.sendAuditRecord(
                AccessContext.builder()
                    .cluster(cluster.getName())
                    .operationName("APPROVAL_EXECUTE")
                    .operationParams(Map.of(
                        "approvalId", request.getId(),
                        "targetType", request.getType().name(),
                        "targetName", request.getTargetName(),
                        "requestedBy", request.getRequesterEmail(),
                        "approvedBy", approver.principal()
                    ))
                    .build(),
                approver
            );

            log.info("Approval request {} executed successfully by '{}'", request.getId(), approver.principal());
            return request;
          }))
          .onErrorResume(th -> {
            log.error("Failed to execute approved action for request {}", request.getId(), th);
            String now = DateTimeFormatter.ISO_INSTANT.format(Instant.now());
            synchronized (request) {
              request.setStatus(ApprovalStatus.EXECUTION_FAILED);
              request.setApproverEmail(approver.principal());
              request.setExecutionError(th.getMessage());
              request.setUpdatedAt(now);
            }

            writeRecordToTopic(cluster.getName(), request);
            auditService.sendAuditRecord(
                AccessContext.builder()
                    .cluster(cluster.getName())
                    .operationName("APPROVAL_EXECUTE")
                    .operationParams(Map.of(
                        "approvalId", request.getId(),
                        "targetType", request.getType().name(),
                        "targetName", request.getTargetName(),
                        "approvedBy", approver.principal()
                    ))
                    .build(),
                approver,
                th
            );
            return Mono.just(request);
          });
    });
  }

  public Mono<ApprovalRequest> rejectRequest(
      KafkaCluster cluster,
      String id,
      AuthenticatedUser approver,
      @Nullable String reason
  ) {
    if (!isApprover(cluster.getName(), approver)) {
      return Mono.error(new AccessDeniedException("User is not authorized to reject configuration requests"));
    }

    return getRequest(cluster.getName(), id).map(request -> {
      synchronized (request) {
        if (request.getStatus() != ApprovalStatus.PENDING) {
          throw new ValidationException(
              "Only PENDING requests can be rejected. Current status: " + request.getStatus());
        }

        String now = DateTimeFormatter.ISO_INSTANT.format(Instant.now());
        request.setStatus(ApprovalStatus.REJECTED);
        request.setApproverEmail(approver.principal());
        request.setRejectionReason(reason);
        request.setUpdatedAt(now);
      }

      requestsCache.computeIfAbsent(cluster.getName(), k -> new ConcurrentHashMap<>()).put(request.getId(), request);
      writeRecordToTopic(cluster.getName(), request);

      auditService.sendAuditRecord(
          AccessContext.builder()
              .cluster(cluster.getName())
              .operationName("APPROVAL_REJECT")
              .operationParams(Map.of(
                  "approvalId", request.getId(),
                  "targetType", request.getType().name(),
                  "targetName", request.getTargetName(),
                  "rejectedBy", approver.principal(),
                  "reason", reason != null ? reason : ""
              ))
              .build(),
          approver
      );

      log.info("Approval request {} rejected by '{}'", request.getId(), approver.principal());
      return request;
    });
  }

  public Mono<Void> deleteRequest(
      KafkaCluster cluster,
      String id,
      AuthenticatedUser user
  ) {
    return getRequest(cluster.getName(), id).flatMap(request -> {
      boolean isRequester = request.getRequesterEmail() != null
          && request.getRequesterEmail().equalsIgnoreCase(user.principal());
      boolean approver = isApprover(cluster.getName(), user);

      if (!isRequester && !approver) {
        return Mono.error(new AccessDeniedException("User is not authorized to delete this request"));
      }
      synchronized (request) {
        if (request.getStatus() != ApprovalStatus.PENDING) {
          return Mono.error(new ValidationException(
              "Only PENDING requests can be deleted. Current status: " + request.getStatus()));
        }
        request.setStatus(ApprovalStatus.CANCELLED);
      }

      requestsCache.computeIfPresent(cluster.getName(), (k, map) -> {
        map.remove(id);
        return map;
      });
      writeTombstoneToTopic(cluster.getName(), id);

      log.info("Approval request {} deleted by '{}'", id, user.principal());
      return Mono.empty();
    });
  }

  public boolean isApprovalTopic(@Nullable String clusterName, String topicName) {
    if (topicName == null) {
      return false;
    }
    String defaultTopic = ApprovalProperties.DEFAULT_APPROVAL_TOPIC;
    if (defaultTopic.equals(topicName)) {
      return true;
    }
    var props = getApprovalProperties(clusterName);
    if (props != null && topicName.equals(props.getTopic())) {
      return true;
    }
    return approvalProperties != null && topicName.equals(approvalProperties.getTopic());
  }

  public boolean isApprovalTopic(String topicName) {
    return isApprovalTopic(null, topicName);
  }

  private Mono<Void> executeApprovedAction(KafkaCluster cluster, ApprovalRequest request) {
    return switch (request.getType()) {
      case TOPIC_CREATE -> {
        TopicCreationDTO dto = new TopicCreationDTO();
        dto.setName(request.getTargetName());
        if (request.getMetadata() != null) {
          dto.setPartitions(request.getMetadata().get("partitions") instanceof Number p ? p.intValue() : null);
          dto.setReplicationFactor(
              request.getMetadata().get("replicationFactor") instanceof Number rf ? rf.intValue() : null);
        }
        dto.setConfigs(toStringConfigMap(request.getNewConfig()));
        yield topicsService.createTopic(cluster, dto).then();
      }
      case TOPIC_CONFIG_UPDATE -> {
        TopicUpdateDTO dto = new TopicUpdateDTO();
        dto.setConfigs(toStringConfigMap(request.getNewConfig()));
        yield topicsService.updateTopic(cluster, request.getTargetName(), Mono.just(dto)).then();
      }
      case CONNECTOR_CREATE -> {
        NewConnectorDTO dto = new NewConnectorDTO();
        dto.setName(request.getTargetName());
        dto.setConfig(request.getNewConfig());
        yield kafkaConnectService.createConnector(cluster, request.getConnectName(), Mono.just(dto)).then();
      }
      case CONNECTOR_UPDATE ->
          kafkaConnectService.setConnectorConfig(
              cluster, request.getConnectName(), request.getTargetName(), Mono.just(request.getNewConfig())).then();
      case CONNECTOR_ACTION -> {
        String actionStr = request.getMetadata() != null ? (String) request.getMetadata().get("action") : null;
        ConnectorActionDTO action = actionStr != null ? ConnectorActionDTO.fromValue(actionStr) : null;
        if (action == null) {
          yield Mono.error(new ValidationException("Missing connector action in approval request metadata"));
        }
        yield kafkaConnectService.updateConnectorState(
            cluster, request.getConnectName(), request.getTargetName(), action);
      }
      case BROKER_CONFIG_UPDATE -> {
        if (request.getMetadata() == null
            || !(request.getMetadata().get("brokerId") instanceof Number brokerIdNum)
            || !(request.getMetadata().get("configName") instanceof String configName)) {
          yield Mono.error(new ValidationException("Missing broker configuration metadata in approval request"));
        }
        String configValue = request.getMetadata().get("configValue") instanceof String val ? val : null;
        yield brokerService.updateBrokerConfigByName(cluster, brokerIdNum.intValue(), configName, configValue);
      }
      case CONSUMER_GROUP_DELETE -> consumerGroupService.deleteConsumerGroupById(cluster, request.getTargetName());
      case CONNECTOR_RESET_OFFSETS -> kafkaConnectService.resetConnectorOffsets(
          cluster, request.getConnectName(), request.getTargetName()
      );
      case DLQ_REPLAY -> topicReplayService != null
          ? topicReplayService.executeApprovedReplay(cluster, request.getMetadata())
          : Mono.error(new ValidationException("TopicReplayService is not configured"));
    };
  }

  private void initTopicAndProducer(KafkaCluster cluster) {
    var props = getApprovalProperties(cluster.getName());
    if (props == null || !props.isEnabled()) {
      return;
    }
    String topicName = Optional.ofNullable(props.getTopic())
        .orElse(ApprovalProperties.DEFAULT_APPROVAL_TOPIC);

    Supplier<ReactiveAdminClient> adminClientSupplier = () -> adminClientService.get(cluster)
        .timeout(REACTIVE_TIMEOUT)
        .retryWhen(Retry.backoff(3, Duration.ofSeconds(2))
            .maxBackoff(Duration.ofSeconds(10))
        )
        .block(BLOCK_TIMEOUT);

    boolean topicReady = createTopicIfNeeded(cluster, adminClientSupplier, topicName, props);
    if (topicReady) {
      try {
        var producer = MessagesService.createProducer(cluster, Map.of(
            ProducerConfig.COMPRESSION_TYPE_CONFIG, "gzip"
        ));
        producers.put(cluster.getName(), producer);
        replayRequestsFromTopic(cluster);
      } catch (Exception e) {
        log.warn("Error initializing approval producer for cluster '{}'", cluster.getName(), e);
      }
    } else {
      log.warn("Approval topic '{}' could not be verified or created for cluster '{}'",
          topicName, cluster.getName());
    }
  }

  @VisibleForTesting
  boolean createTopicIfNeeded(KafkaCluster cluster,
                              Supplier<ReactiveAdminClient> acSupplier,
                              String approvalTopicName,
                              ApprovalProperties props) {
    ReactiveAdminClient ac;
    try {
      ac = acSupplier.get();
    } catch (Exception e) {
      log.warn("Error while connecting to cluster '{}' to create approval topic '{}'",
          cluster.getName(), approvalTopicName, e);
      return false;
    }

    try {
      boolean topicExists = Objects.requireNonNull(ac.listTopics(true).block(TOPIC_BLOCK_TIMEOUT))
          .contains(approvalTopicName);

      if (topicExists) {
        log.debug("Approval topic '{}' already exists for cluster '{}'", approvalTopicName, cluster.getName());
        return true;
      }
    } catch (Exception e) {
      log.warn("Error while checking existence of approval topic '{}' for cluster '{}'",
          approvalTopicName, cluster.getName(), e);
      return false;
    }

    try {
      Map<String, String> topicConfig = new HashMap<>();
      topicConfig.put(TopicConfig.CLEANUP_POLICY_CONFIG, TopicConfig.CLEANUP_POLICY_COMPACT);
      if (props != null && props.getTopicProperties() != null) {
        topicConfig.putAll(props.getTopicProperties());
      }

      int topicPartitions = (props != null && props.getPartitions() > 0)
          ? props.getPartitions()
          : 1;

      log.info("Creating approval topic '{}' for cluster '{}'", approvalTopicName, cluster.getName());
      ac.createTopic(approvalTopicName, topicPartitions, null, topicConfig).block(TOPIC_BLOCK_TIMEOUT);
      log.info("Approval topic '{}' created for cluster '{}'", approvalTopicName, cluster.getName());
      return true;
    } catch (Exception e) {
      log.warn("Error creating approval topic '{}' for cluster '{}'", approvalTopicName, cluster.getName(), e);
      return false;
    }
  }

  @VisibleForTesting
  boolean createTopicIfNeeded(KafkaCluster cluster,
                              Supplier<ReactiveAdminClient> acSupplier,
                              String approvalTopicName) {
    return createTopicIfNeeded(cluster, acSupplier, approvalTopicName, getApprovalProperties(cluster.getName()));
  }

  public void replayRequestsFromTopic(KafkaCluster cluster) {
    var props = getApprovalProperties(cluster.getName());
    String topicName = props != null && props.getTopic() != null
        ? props.getTopic()
        : ApprovalProperties.DEFAULT_APPROVAL_TOPIC;
    try (var consumer = createConsumer(cluster)) {
      var partitionInfos = consumer.partitionsFor(topicName, Duration.ofSeconds(5));
      if (partitionInfos == null || partitionInfos.isEmpty()) {
        return;
      }
      List<TopicPartition> partitions = partitionInfos.stream()
          .map(pi -> new TopicPartition(pi.topic(), pi.partition()))
          .toList();
      consumer.assign(partitions);
      consumer.seekToBeginning(partitions);
      Map<TopicPartition, Long> endOffsets = consumer.endOffsets(partitions, Duration.ofSeconds(5));

      boolean allEmpty = partitions.stream().allMatch(tp -> {
        Long end = endOffsets.get(tp);
        return end == null || end == 0L;
      });

      if (allEmpty) {
        log.debug("Approval topic '{}' on cluster '{}' is empty, nothing to replay", topicName, cluster.getName());
        return;
      }

      int count = 0;
      long startTime = System.currentTimeMillis();
      while (System.currentTimeMillis() - startTime < 10000) {
        var records = consumer.poll(Duration.ofMillis(500));
        for (var record : records) {
          if (record.value() != null) {
            try {
              ApprovalRequest request = ApprovalRequest.fromJson(new String(record.value(), UTF_8));
              requestsCache.computeIfAbsent(cluster.getName(), k -> new ConcurrentHashMap<>())
                  .put(request.getId(), request);
              count++;
            } catch (Exception ex) {
              log.warn("Failed to deserialize approval record at offset {} in {}",
                  record.offset(), record.partition(), ex);
            }
          } else if (record.key() != null) {
            String tombstoneId = new String(record.key(), UTF_8);
            requestsCache.computeIfPresent(cluster.getName(), (k, map) -> {
              map.remove(tombstoneId);
              return map;
            });
          }
        }
        boolean finished = partitions.stream()
            .allMatch(tp -> consumer.position(tp) >= endOffsets.getOrDefault(tp, 0L));
        if (finished || records.isEmpty()) {
          break;
        }
      }
      log.info("Replayed {} approval requests from topic '{}' on cluster '{}'", count, topicName, cluster.getName());
    } catch (Exception e) {
      log.warn("Failed to replay approval requests from topic '{}' for cluster '{}'",
          topicName, cluster.getName(), e);
    }
  }

  public KafkaConsumer<byte[], byte[]> createConsumer(KafkaCluster cluster) {
    Properties properties = new Properties();
    KafkaClientSslPropertiesUtil.addKafkaSslProperties(cluster.getOriginalProperties().getSsl(), properties);
    properties.putAll(cluster.getProperties());
    properties.putAll(cluster.getConsumerProperties());
    properties.put(ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, cluster.getBootstrapServers());
    properties.put(ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, ByteArrayDeserializer.class);
    properties.put(ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, ByteArrayDeserializer.class);
    properties.put(ConsumerConfig.GROUP_ID_CONFIG, "kafbat-ui-approval-replay-" + UUID.randomUUID());
    properties.put(ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest");
    properties.put(ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG, "false");
    properties.put(ConsumerConfig.MAX_POLL_RECORDS_CONFIG, "5000");
    return new KafkaConsumer<>(properties);
  }

  private String resolveApprovalTopic(String clusterName) {
    var props = getApprovalProperties(clusterName);
    return props != null && props.getTopic() != null
        ? props.getTopic()
        : ApprovalProperties.DEFAULT_APPROVAL_TOPIC;
  }

  @Nullable
  private KafkaProducer<byte[], byte[]> getOrCreateProducer(String clusterName) {
    return producers.computeIfAbsent(clusterName, name ->
        clustersStorage.getClusterByName(name)
            .map(c -> MessagesService.createProducer(c, Map.of(
                ProducerConfig.COMPRESSION_TYPE_CONFIG, "gzip"
            )))
            .orElse(null)
    );
  }

  private static Map<String, String> toStringConfigMap(@Nullable Map<String, Object> source) {
    Map<String, String> configs = new HashMap<>();
    if (source != null) {
      source.forEach((k, v) -> {
        if (v != null) {
          configs.put(k, String.valueOf(v));
        }
      });
    }
    return configs;
  }

  private void writeRecordToTopic(String clusterName, ApprovalRequest request) {
    try {
      sendToApprovalTopic(clusterName, request.getId(), request.toJson().getBytes(UTF_8), "record");
    } catch (Exception e) {
      log.warn("Error serializing approval request for topic write", e);
    }
  }

  private void writeTombstoneToTopic(String clusterName, String id) {
    sendToApprovalTopic(clusterName, id, null, "tombstone");
  }

  private void sendToApprovalTopic(String clusterName, String key, @Nullable byte[] value, String kind) {
    KafkaProducer<byte[], byte[]> producer = getOrCreateProducer(clusterName);
    if (producer == null) {
      return;
    }
    try {
      String topicName = resolveApprovalTopic(clusterName);
      producer.send(
          new ProducerRecord<>(topicName, key.getBytes(UTF_8), value),
          (metadata, ex) -> {
            if (ex != null) {
              log.warn("Error writing approval {} to topic on cluster {}", kind, clusterName, ex);
            }
          }
      );
    } catch (Exception e) {
      log.warn("Error sending approval {} to topic on cluster {}", kind, clusterName, e);
    }
  }

  @Override
  public void close() {
    producers.values().forEach(p -> Optional.ofNullable(p).ifPresent(KafkaProducer::close));
  }
}
