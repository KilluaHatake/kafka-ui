package io.kafbat.ui.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.common.collect.HashBasedTable;
import com.google.common.collect.Table;
import io.kafbat.ui.model.ConsumerGroupOffsetsResetDTO;
import io.kafbat.ui.model.ConsumerGroupOffsetsResetTypeDTO;
import io.kafbat.ui.model.KafkaCluster;
import io.kafbat.ui.model.PartitionOffsetDTO;
import io.kafbat.ui.service.metrics.scrape.ScrapedClusterState;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.apache.kafka.clients.admin.ConsumerGroupDescription;
import org.apache.kafka.clients.admin.OffsetSpec;
import org.apache.kafka.common.ConsumerGroupState;
import org.apache.kafka.common.TopicPartition;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

class OffsetsResetPreviewAndLagTest {

  @Test
  void previewResetOffsetsComputesDeltasAndActiveGroupFlag() {
    final AdminClientService adminClientService = mock(AdminClientService.class);
    final ReactiveAdminClient adminClient = mock(ReactiveAdminClient.class);
    final KafkaCluster cluster = KafkaCluster.builder().name("local").build();
    when(adminClientService.get(cluster)).thenReturn(Mono.just(adminClient));

    final TopicPartition tp0 = new TopicPartition("orders", 0);
    final TopicPartition tp1 = new TopicPartition("orders", 1);
    final ConsumerGroupDescription description = new ConsumerGroupDescription(
        "orders-cg", false, List.of(), "range", ConsumerGroupState.STABLE, null);

    when(adminClient.listConsumerGroupNames()).thenReturn(Mono.just(List.of("orders-cg")));
    when(adminClient.describeConsumerGroups(List.of("orders-cg")))
        .thenReturn(Mono.just(Map.of("orders-cg", description)));

    final Table<String, TopicPartition, Long> committed = HashBasedTable.create();
    committed.put("orders-cg", tp0, 100L);
    committed.put("orders-cg", tp1, 50L);
    when(adminClient.listConsumerGroupOffsets(eq(List.of("orders-cg")), any()))
        .thenReturn(Mono.just(committed));

    when(adminClient.listOffsets(any(), any(OffsetSpec.EarliestSpec.class), anyBoolean()))
        .thenReturn(Mono.just(Map.of(tp0, 10L, tp1, 0L)));
    when(adminClient.listOffsets(any(), any(OffsetSpec.LatestSpec.class), anyBoolean()))
        .thenReturn(Mono.just(Map.of(tp0, 150L, tp1, 80L)));

    final OffsetsResetService service = new OffsetsResetService(adminClientService);
    final ConsumerGroupOffsetsResetDTO resetDto = new ConsumerGroupOffsetsResetDTO()
        .topic("orders")
        .resetType(ConsumerGroupOffsetsResetTypeDTO.OFFSET)
        .partitionsOffsets(List.of(
            new PartitionOffsetDTO().partition(0).offset(60L),
            new PartitionOffsetDTO().partition(1).offset(90L) // clamped to 80
        ));

    StepVerifier.create(service.previewResetOffsets(cluster, "orders-cg", resetDto))
        .assertNext(preview -> {
          assertThat(preview.isCanResetDirectly()).isFalse();
          assertThat(preview.getGroupState()).isEqualTo("STABLE");
          assertThat(preview.getPartitions()).hasSize(2);
          assertThat(preview.getPartitions().get(0).getTargetOffset()).isEqualTo(60L);
          assertThat(preview.getPartitions().get(0).getDeltaMessages()).isEqualTo(-40L);
          assertThat(preview.getPartitions().get(1).getTargetOffset()).isEqualTo(80L);
          assertThat(preview.getPartitions().get(1).getDeltaMessages()).isEqualTo(30L);
          assertThat(preview.getTotalDeltaMessages()).isEqualTo(-10L);
          assertThat(preview.getTotalMessagesAffected()).isEqualTo(70L);
        })
        .verifyComplete();
  }

  @Test
  void lagHistoryServiceComputesDrainingVelocityAndCatchupEta() {
    final ConsumerLagHistoryService service = new ConsumerLagHistoryService();
    final TopicPartition tp0 = new TopicPartition("orders", 0);

    final ScrapedClusterState t0State = ScrapedClusterState.builder()
        .scrapeFinishedAt(Instant.now())
        .nodesStates(Map.of())
        .topicStates(Map.of("orders", new ScrapedClusterState.TopicState(
            "orders", null, List.of(), Map.of(0, 0L), Map.of(0, 1000L), null, null)))
        .consumerGroupsStates(Map.of("cg-1", new ScrapedClusterState.ConsumerGroupState(
            "cg-1", null, Map.of(tp0, 400L))))
        .build();

    final ScrapedClusterState t1State = ScrapedClusterState.builder()
        .scrapeFinishedAt(Instant.now())
        .nodesStates(Map.of())
        .topicStates(Map.of("orders", new ScrapedClusterState.TopicState(
            "orders", null, List.of(), Map.of(0, 0L), Map.of(0, 1000L), null, null)))
        .consumerGroupsStates(Map.of("cg-1", new ScrapedClusterState.ConsumerGroupState(
            "cg-1", null, Map.of(tp0, 700L))))
        .build();

    service.recordClusterLagSnapshots("local", t0State, 10_000L);
    service.recordClusterLagSnapshots("local", t1State, 40_000L);

    final var trend = service.getGroupLagTrend("local", "cg-1");
    assertThat(trend.getCurrentLag()).isEqualTo(300L);
    assertThat(trend.getDirection()).isEqualTo("DRAINING");
    assertThat(trend.getVelocityMsgsPerSec()).isEqualTo(-10.0d);
    assertThat(trend.getEstimatedCatchupSeconds()).isEqualTo(30L);
    assertThat(trend.getSamples()).hasSize(2);
  }
}
