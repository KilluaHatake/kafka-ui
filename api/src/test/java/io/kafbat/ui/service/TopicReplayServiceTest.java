package io.kafbat.ui.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import io.kafbat.ui.exception.ValidationException;
import io.kafbat.ui.model.KafkaCluster;
import io.kafbat.ui.service.TopicReplayService.MessageCoordinate;
import io.kafbat.ui.service.TopicReplayService.TopicReplayRequest;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.stream.IntStream;
import org.apache.kafka.common.header.internals.RecordHeaders;
import org.junit.jupiter.api.Test;
import reactor.test.StepVerifier;

class TopicReplayServiceTest {

  @Test
  void filterHeadersStripsDlqPrefixesWhenEnabled() {
    final RecordHeaders headers = new RecordHeaders();
    headers.add("__connect.errors.exception.message", "boom".getBytes(StandardCharsets.UTF_8));
    headers.add("x-dlq-reason", "bad json".getBytes(StandardCharsets.UTF_8));
    headers.add("correlation-id", "abc-123".getBytes(StandardCharsets.UTF_8));

    final var stripped = TopicReplayService.filterHeaders(headers, true);
    assertThat(stripped.strippedCount()).isEqualTo(2);
    assertThat(stripped.remainingCount()).isEqualTo(1);
    assertThat(stripped.headers().lastHeader("correlation-id")).isNotNull();
    assertThat(stripped.headers().lastHeader("x-dlq-reason")).isNull();

    final var preserved = TopicReplayService.filterHeaders(headers, false);
    assertThat(preserved.strippedCount()).isZero();
    assertThat(preserved.remainingCount()).isEqualTo(3);
  }

  @Test
  void replayMessagesValidatesBatchBoundsAndOverrideSingleItem() {
    final TopicReplayService service = new TopicReplayService(
        mock(AdminClientService.class),
        mock(ConsumerGroupService.class));
    final KafkaCluster cluster = KafkaCluster.builder().name("local").build();

    final List<MessageCoordinate> tooMany = IntStream.range(0, 501)
        .mapToObj(i -> new MessageCoordinate(0, i))
        .toList();

    StepVerifier.create(service.replayMessages(
            cluster,
            "orders.dlq",
            TopicReplayRequest.builder().targetTopic("orders").items(tooMany).build()))
        .expectError(ValidationException.class)
        .verify();

    StepVerifier.create(service.replayMessages(
            cluster,
            "orders.dlq",
            TopicReplayRequest.builder()
                .targetTopic("orders")
                .items(List.of(new MessageCoordinate(0, 1L), new MessageCoordinate(0, 2L)))
                .overrideValue("{}")
                .build()))
        .expectError(ValidationException.class)
        .verify();
  }
}
