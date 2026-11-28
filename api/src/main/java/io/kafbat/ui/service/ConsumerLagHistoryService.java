package io.kafbat.ui.service;

import static io.kafbat.ui.util.ConsumerGroupUtil.calculateConsumerLag;

import io.kafbat.ui.service.metrics.scrape.ScrapedClusterState;
import jakarta.annotation.Nullable;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import lombok.Builder;
import lombok.Value;
import org.apache.kafka.common.TopicPartition;
import org.springframework.stereotype.Service;

@Service
public class ConsumerLagHistoryService {

  static final int MAX_SAMPLES_PER_GROUP = 24;
  static final int MAX_GROUPS_PER_CLUSTER = 500;
  private static final double STABLE_VELOCITY_THRESHOLD = 0.05d;

  private final Map<String, Map<String, Deque<LagSample>>> historyByCluster = new ConcurrentHashMap<>();

  public void recordClusterLagSnapshots(String clusterName, @Nullable ScrapedClusterState clusterState) {
    recordClusterLagSnapshots(clusterName, clusterState, Instant.now().toEpochMilli());
  }

  public void recordClusterLagSnapshots(
      String clusterName,
      @Nullable ScrapedClusterState clusterState,
      long timestampMs) {
    if (clusterName == null || clusterState == null || clusterState.getConsumerGroupsStates() == null) {
      return;
    }
    var topicStates = clusterState.getTopicStates();
    if (topicStates == null) {
      return;
    }

    Map<String, Deque<LagSample>> clusterMap =
        historyByCluster.computeIfAbsent(clusterName, k -> new ConcurrentHashMap<>());

    for (var entry : clusterState.getConsumerGroupsStates().entrySet()) {
      final String groupId = entry.getKey();
      var groupState = entry.getValue();
      if (groupState == null || groupState.committedOffsets() == null) {
        continue;
      }

      Map<TopicPartition, Long> endOffsets = new HashMap<>();
      for (TopicPartition tp : groupState.committedOffsets().keySet()) {
        var topicState = topicStates.get(tp.topic());
        if (topicState != null && topicState.endOffsets() != null) {
          Long end = topicState.endOffsets().get(tp.partition());
          if (end != null) {
            endOffsets.put(tp, end);
          }
        }
      }

      Long totalLag = calculateConsumerLag(groupState.committedOffsets(), endOffsets);
      if (totalLag == null) {
        continue;
      }

      if (!clusterMap.containsKey(groupId) && clusterMap.size() >= MAX_GROUPS_PER_CLUSTER) {
        continue;
      }
      Deque<LagSample> deque = clusterMap.computeIfAbsent(groupId, k -> new ArrayDeque<>());
      synchronized (deque) {
        LagSample last = deque.peekLast();
        if (last != null && last.getTimestampMs() >= timestampMs) {
          deque.removeLast();
        }
        deque.addLast(new LagSample(timestampMs, totalLag));
        while (deque.size() > MAX_SAMPLES_PER_GROUP) {
          deque.removeFirst();
        }
      }
    }
  }

  public ConsumerGroupLagTrend getGroupLagTrend(String clusterName, String groupId) {
    Map<String, Deque<LagSample>> clusterMap = historyByCluster.get(clusterName);
    Deque<LagSample> deque = clusterMap != null ? clusterMap.get(groupId) : null;
    if (deque == null) {
      return ConsumerGroupLagTrend.builder()
          .groupId(groupId)
          .direction("INSUFFICIENT_DATA")
          .samples(List.of())
          .build();
    }

    List<LagSample> snapshot;
    synchronized (deque) {
      snapshot = new ArrayList<>(deque);
    }

    if (snapshot.isEmpty()) {
      return ConsumerGroupLagTrend.builder()
          .groupId(groupId)
          .direction("INSUFFICIENT_DATA")
          .samples(List.of())
          .build();
    }

    long currentLag = snapshot.get(snapshot.size() - 1).getTotalLag();
    if (snapshot.size() < 2) {
      return ConsumerGroupLagTrend.builder()
          .groupId(groupId)
          .currentLag(currentLag)
          .direction("INSUFFICIENT_DATA")
          .samples(snapshot)
          .build();
    }

    LagSample first = snapshot.get(0);
    LagSample last = snapshot.get(snapshot.size() - 1);
    double elapsedSeconds = (last.getTimestampMs() - first.getTimestampMs()) / 1000.0d;
    if (elapsedSeconds < 1.0d) {
      return ConsumerGroupLagTrend.builder()
          .groupId(groupId)
          .currentLag(currentLag)
          .direction("INSUFFICIENT_DATA")
          .samples(snapshot)
          .build();
    }

    double velocity = (last.getTotalLag() - first.getTotalLag()) / elapsedSeconds;
    String direction;
    Long estimatedCatchupSeconds = null;
    if (velocity > STABLE_VELOCITY_THRESHOLD) {
      direction = "GROWING";
    } else if (velocity < -STABLE_VELOCITY_THRESHOLD) {
      direction = "DRAINING";
      if (currentLag > 0) {
        estimatedCatchupSeconds = Math.round(currentLag / -velocity);
      } else {
        estimatedCatchupSeconds = 0L;
      }
    } else {
      direction = "STABLE";
    }

    double roundedVelocity = Math.round(velocity * 100.0d) / 100.0d;
    return ConsumerGroupLagTrend.builder()
        .groupId(groupId)
        .currentLag(currentLag)
        .velocityMsgsPerSec(roundedVelocity)
        .direction(direction)
        .estimatedCatchupSeconds(estimatedCatchupSeconds)
        .samples(snapshot)
        .build();
  }

  @Value
  public static class LagSample {
    long timestampMs;
    long totalLag;
  }

  @Value
  @Builder
  public static class ConsumerGroupLagTrend {
    String groupId;
    Long currentLag;
    Double velocityMsgsPerSec;
    String direction;
    Long estimatedCatchupSeconds;
    List<LagSample> samples;
  }
}
