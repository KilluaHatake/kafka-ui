package io.kafbat.ui.service;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import io.kafbat.ui.emitter.EnhancedConsumer;
import io.kafbat.ui.exception.ValidationException;
import io.kafbat.ui.model.KafkaCluster;
import jakarta.annotation.Nullable;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Collectors;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.ConsumerRecords;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.header.Header;
import org.apache.kafka.common.header.internals.RecordHeader;
import org.apache.kafka.common.header.internals.RecordHeaders;
import org.apache.kafka.common.utils.Bytes;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

@Service
@RequiredArgsConstructor
@Slf4j
public class TopicReplayService {

  public static final int MAX_REPLAY_BATCH_SIZE = 500;
  private static final int PREVIEW_CHAR_LIMIT = 256;
  private static final int MAX_POLL_ATTEMPTS = 5;
  private static final Duration POLL_TIMEOUT = Duration.ofMillis(500);
  private static final List<String> DEFAULT_DLQ_HEADER_PREFIXES = List.of(
      "__connect.errors.",
      "x-dlq-",
      "dlq.",
      "x-exception-"
  );

  private final AdminClientService adminClientService;
  private final ConsumerGroupService consumerGroupService;

  public void validateRequest(@Nullable TopicReplayRequest request) {
    if (request == null || !StringUtils.hasText(request.getTargetTopic())) {
      throw new ValidationException("targetTopic is required");
    }
    if (request.getItems() == null || request.getItems().isEmpty()) {
      throw new ValidationException("At least one message coordinate (partition, offset) is required");
    }
    if (request.getItems().size() > MAX_REPLAY_BATCH_SIZE) {
      throw new ValidationException("Replay batch exceeds maximum of " + MAX_REPLAY_BATCH_SIZE + " messages");
    }
    for (MessageCoordinate coord : request.getItems()) {
      if (coord == null || coord.getPartition() < 0 || coord.getOffset() < 0) {
        throw new ValidationException("Message partition and offset must be non-negative");
      }
    }
    if (StringUtils.hasText(request.getOverrideValue()) && request.getItems().size() > 1) {
      throw new ValidationException("overrideValue is only supported when replaying a single message");
    }
  }

  public Mono<TopicReplayResponse> replayMessages(
      KafkaCluster cluster,
      String sourceTopic,
      TopicReplayRequest request) {
    try {
      validateRequest(request);
    } catch (ValidationException ex) {
      return Mono.error(ex);
    }

    return adminClientService.get(cluster)
        .flatMap(ac -> Mono.zip(
            ac.describeTopic(sourceTopic)
                .switchIfEmpty(Mono.error(new ValidationException("Source topic not found: " + sourceTopic))),
            ac.describeTopic(request.getTargetTopic())
                .switchIfEmpty(Mono.error(
                    new ValidationException("Target topic not found: " + request.getTargetTopic())))))
        .publishOn(Schedulers.boundedElastic())
        .map(ignored -> executeReplaySync(cluster, sourceTopic, request));
  }

  public Mono<Void> executeApprovedReplay(KafkaCluster cluster, @Nullable Map<String, Object> metadata) {
    if (metadata == null) {
      return Mono.error(new ValidationException("Missing DLQ replay metadata in approval request"));
    }
    String sourceTopic = metadata.get("sourceTopic") instanceof String s ? s : null;
    String targetTopic = metadata.get("targetTopic") instanceof String t ? t : null;
    boolean stripDlqHeaders = !(metadata.get("stripDlqHeaders") instanceof Boolean b) || b;
    String overrideValue = metadata.get("overrideValue") instanceof String v ? v : null;
    Integer targetPartition = metadata.get("targetPartition") instanceof Number n ? n.intValue() : null;

    if (!StringUtils.hasText(sourceTopic) || !StringUtils.hasText(targetTopic)) {
      return Mono.error(new ValidationException("Missing sourceTopic or targetTopic in replay metadata"));
    }

    List<MessageCoordinate> items = new ArrayList<>();
    if (metadata.get("items") instanceof List<?> rawList) {
      for (Object itemObj : rawList) {
        if (itemObj instanceof Map<?, ?> itemMap
            && itemMap.get("partition") instanceof Number p
            && itemMap.get("offset") instanceof Number o) {
          items.add(new MessageCoordinate(p.intValue(), o.longValue()));
        }
      }
    }

    TopicReplayRequest request = TopicReplayRequest.builder()
        .targetTopic(targetTopic)
        .items(items)
        .dryRun(false)
        .stripDlqHeaders(stripDlqHeaders)
        .overrideValue(overrideValue)
        .targetPartition(targetPartition)
        .build();

    return replayMessages(cluster, sourceTopic, request).flatMap(resp -> {
      if (resp.getFailedCount() > 0 && resp.getReplayedCount() == 0) {
        return Mono.error(new ValidationException("DLQ replay failed: all selected offsets failed or were missing"));
      }
      return Mono.empty();
    });
  }

  private TopicReplayResponse executeReplaySync(
      KafkaCluster cluster,
      String sourceTopic,
      TopicReplayRequest request) {
    Map<TopicPartition, List<Long>> targetsByPartition = groupOffsetsByPartition(sourceTopic, request.getItems());
    Map<TopicPartition, Map<Long, ConsumerRecord<Bytes, Bytes>>> fetched =
        fetchTargetedRecords(cluster, targetsByPartition);

    if (request.isDryRun()) {
      return buildDryRunResponse(sourceTopic, request, fetched);
    }
    return produceReplayBatch(cluster, sourceTopic, request, fetched);
  }

  private TopicReplayResponse buildDryRunResponse(
      String sourceTopic,
      TopicReplayRequest request,
      Map<TopicPartition, Map<Long, ConsumerRecord<Bytes, Bytes>>> fetched) {
    List<ReplayItemResult> results = new ArrayList<>();
    int missingCount = 0;

    for (MessageCoordinate coord : request.getItems()) {
      ConsumerRecord<Bytes, Bytes> rec = fetched
          .getOrDefault(new TopicPartition(sourceTopic, coord.getPartition()), Map.of())
          .get(coord.getOffset());
      if (rec == null) {
        missingCount++;
        results.add(missingItemResult(coord));
        continue;
      }
      FilteredHeaders filtered = filterHeaders(rec.headers(), request.isStripDlqHeaders());
      results.add(ReplayItemResult.builder()
          .sourcePartition(coord.getPartition())
          .sourceOffset(coord.getOffset())
          .found(true)
          .strippedHeadersCount(filtered.strippedCount())
          .remainingHeadersCount(filtered.remainingCount())
          .previewKey(previewBytes(rec.key()))
          .previewValue(request.getOverrideValue() != null
              ? truncatePreview(request.getOverrideValue())
              : previewBytes(rec.value()))
          .build());
    }

    return TopicReplayResponse.builder()
        .dryRun(true)
        .sourceTopic(sourceTopic)
        .targetTopic(request.getTargetTopic())
        .requestedCount(request.getItems().size())
        .foundCount(request.getItems().size() - missingCount)
        .missingCount(missingCount)
        .replayedCount(0)
        .failedCount(0)
        .items(results)
        .build();
  }

  private TopicReplayResponse produceReplayBatch(
      KafkaCluster cluster,
      String sourceTopic,
      TopicReplayRequest request,
      Map<TopicPartition, Map<Long, ConsumerRecord<Bytes, Bytes>>> fetched) {
    List<ReplayItemResult> results = new ArrayList<>();
    int replayedCount = 0;
    int missingCount = 0;
    int failedCount = 0;

    try (KafkaProducer<byte[], byte[]> producer = MessagesService.createProducer(cluster, Map.of())) {
      for (MessageCoordinate coord : request.getItems()) {
        ConsumerRecord<Bytes, Bytes> rec = fetched
            .getOrDefault(new TopicPartition(sourceTopic, coord.getPartition()), Map.of())
            .get(coord.getOffset());
        if (rec == null) {
          missingCount++;
          failedCount++;
          results.add(missingItemResult(coord));
          continue;
        }
        FilteredHeaders filtered = filterHeaders(rec.headers(), request.isStripDlqHeaders());
        byte[] keyBytes = rec.key() != null ? rec.key().get() : null;
        byte[] valueBytes = request.getOverrideValue() != null
            ? request.getOverrideValue().getBytes(StandardCharsets.UTF_8)
            : (rec.value() != null ? rec.value().get() : null);
        ProducerRecord<byte[], byte[]> out = new ProducerRecord<>(
            request.getTargetTopic(),
            request.getTargetPartition(),
            keyBytes,
            valueBytes,
            filtered.headers());

        try {
          CompletableFuture<RecordMetadata> future = new CompletableFuture<>();
          producer.send(out, (meta, ex) -> {
            if (ex != null) {
              future.completeExceptionally(ex);
            } else {
              future.complete(meta);
            }
          });
          RecordMetadata meta = future.get();
          replayedCount++;
          results.add(ReplayItemResult.builder()
              .sourcePartition(coord.getPartition())
              .sourceOffset(coord.getOffset())
              .found(true)
              .targetPartition(meta.partition())
              .targetOffset(meta.offset())
              .strippedHeadersCount(filtered.strippedCount())
              .remainingHeadersCount(filtered.remainingCount())
              .build());
        } catch (Exception ex) {
          failedCount++;
          results.add(ReplayItemResult.builder()
              .sourcePartition(coord.getPartition())
              .sourceOffset(coord.getOffset())
              .found(true)
              .error(ex.getMessage())
              .build());
        }
      }
      producer.flush();
    }

    return TopicReplayResponse.builder()
        .dryRun(false)
        .sourceTopic(sourceTopic)
        .targetTopic(request.getTargetTopic())
        .requestedCount(request.getItems().size())
        .foundCount(request.getItems().size() - missingCount)
        .missingCount(missingCount)
        .replayedCount(replayedCount)
        .failedCount(failedCount)
        .items(results)
        .build();
  }

  private ReplayItemResult missingItemResult(MessageCoordinate coord) {
    return ReplayItemResult.builder()
        .sourcePartition(coord.getPartition())
        .sourceOffset(coord.getOffset())
        .found(false)
        .error("Message not found at offset (may be compacted or expired)")
        .build();
  }

  private Map<TopicPartition, List<Long>> groupOffsetsByPartition(
      String topic,
      List<MessageCoordinate> items) {
    Map<TopicPartition, List<Long>> grouped = new HashMap<>();
    for (MessageCoordinate item : items) {
      grouped.computeIfAbsent(new TopicPartition(topic, item.getPartition()), k -> new ArrayList<>())
          .add(item.getOffset());
    }
    return grouped;
  }

  private Map<TopicPartition, Map<Long, ConsumerRecord<Bytes, Bytes>>> fetchTargetedRecords(
      KafkaCluster cluster,
      Map<TopicPartition, List<Long>> targetsByPartition) {
    Map<TopicPartition, Map<Long, ConsumerRecord<Bytes, Bytes>>> result = new HashMap<>();
    Map<TopicPartition, Set<Long>> remaining = targetsByPartition.entrySet().stream()
        .collect(Collectors.toMap(Map.Entry::getKey, e -> new HashSet<>(e.getValue())));

    try (EnhancedConsumer consumer = consumerGroupService.createConsumer(
        cluster, Map.of(ConsumerConfig.MAX_POLL_RECORDS_CONFIG, MAX_REPLAY_BATCH_SIZE))) {
      List<TopicPartition> partitions = new ArrayList<>(targetsByPartition.keySet());
      consumer.assign(partitions);

      Map<TopicPartition, Long> endOffsets = consumer.endOffsets(partitions);
      Map<TopicPartition, Long> maxTargets = new HashMap<>();

      for (TopicPartition tp : partitions) {
        long minOffset = targetsByPartition.get(tp).stream().mapToLong(Long::longValue).min().orElse(0L);
        long maxOffset = targetsByPartition.get(tp).stream().mapToLong(Long::longValue).max().orElse(0L);
        maxTargets.put(tp, maxOffset);
        long end = endOffsets.getOrDefault(tp, 0L);
        if (minOffset >= end) {
          remaining.remove(tp);
        } else {
          consumer.seek(tp, minOffset);
        }
      }

      int attempts = 0;
      while (!remaining.isEmpty() && attempts < MAX_POLL_ATTEMPTS) {
        attempts++;
        ConsumerRecords<Bytes, Bytes> polled = consumer.poll(POLL_TIMEOUT);
        if (polled.isEmpty()) {
          continue;
        }
        for (ConsumerRecord<Bytes, Bytes> rec : polled) {
          TopicPartition tp = new TopicPartition(rec.topic(), rec.partition());
          Set<Long> wanted = remaining.get(tp);
          if (wanted != null && wanted.remove(rec.offset())) {
            result.computeIfAbsent(tp, k -> new TreeMap<>()).put(rec.offset(), rec);
            if (wanted.isEmpty()) {
              remaining.remove(tp);
            }
          }
          if (remaining.containsKey(tp) && rec.offset() >= maxTargets.getOrDefault(tp, Long.MAX_VALUE)) {
            remaining.remove(tp);
          }
        }
      }
    }
    return result;
  }

  static FilteredHeaders filterHeaders(
      org.apache.kafka.common.header.Headers sourceHeaders,
      boolean stripDlqHeaders) {
    RecordHeaders output = new RecordHeaders();
    int stripped = 0;
    int kept = 0;
    if (sourceHeaders != null) {
      for (Header h : sourceHeaders) {
        String key = h.key();
        if (stripDlqHeaders && key != null && isDlqHeader(key)) {
          stripped++;
        } else {
          output.add(new RecordHeader(key, h.value()));
          kept++;
        }
      }
    }
    return new FilteredHeaders(output, stripped, kept);
  }

  static boolean isDlqHeader(String key) {
    String lower = key.toLowerCase();
    for (String prefix : DEFAULT_DLQ_HEADER_PREFIXES) {
      if (lower.startsWith(prefix)) {
        return true;
      }
    }
    return false;
  }

  @Nullable
  private String previewBytes(@Nullable Bytes bytes) {
    if (bytes == null || bytes.get() == null) {
      return null;
    }
    return truncatePreview(new String(bytes.get(), StandardCharsets.UTF_8));
  }

  private String truncatePreview(String text) {
    if (text.length() <= PREVIEW_CHAR_LIMIT) {
      return text;
    }
    return text.substring(0, PREVIEW_CHAR_LIMIT) + "...";
  }

  public record FilteredHeaders(RecordHeaders headers, int strippedCount, int remainingCount) {}

  @Data
  @Builder
  @NoArgsConstructor
  @AllArgsConstructor
  @JsonIgnoreProperties(ignoreUnknown = true)
  public static class MessageCoordinate {
    private int partition;
    private long offset;
  }

  @Data
  @Builder
  @NoArgsConstructor
  @AllArgsConstructor
  @JsonIgnoreProperties(ignoreUnknown = true)
  public static class TopicReplayRequest {
    private String targetTopic;
    private List<MessageCoordinate> items;
    @Builder.Default
    private boolean dryRun = true;
    @Builder.Default
    private boolean stripDlqHeaders = true;
    private String overrideValue;
    private Integer targetPartition;
  }

  @Data
  @Builder
  @NoArgsConstructor
  @AllArgsConstructor
  public static class ReplayItemResult {
    private int sourcePartition;
    private long sourceOffset;
    private boolean found;
    private Integer targetPartition;
    private Long targetOffset;
    private int strippedHeadersCount;
    private int remainingHeadersCount;
    private String previewKey;
    private String previewValue;
    private String error;
  }

  @Data
  @Builder
  @NoArgsConstructor
  @AllArgsConstructor
  public static class TopicReplayResponse {
    private boolean dryRun;
    private String sourceTopic;
    private String targetTopic;
    private int requestedCount;
    private int foundCount;
    private int missingCount;
    private int replayedCount;
    private int failedCount;
    private List<ReplayItemResult> items;
  }
}
