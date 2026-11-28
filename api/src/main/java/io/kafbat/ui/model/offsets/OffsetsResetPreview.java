package io.kafbat.ui.model.offsets;

import io.kafbat.ui.model.ConsumerGroupOffsetsResetTypeDTO;
import java.util.List;
import lombok.Builder;
import lombok.Value;

@Value
@Builder
public class OffsetsResetPreview {
  String groupId;
  String topic;
  ConsumerGroupOffsetsResetTypeDTO resetType;
  String groupState;
  boolean canResetDirectly;
  long totalDeltaMessages;
  long totalMessagesAffected;
  List<PartitionOffsetPreview> partitions;

  @Value
  @Builder
  public static class PartitionOffsetPreview {
    int partition;
    Long currentOffset;
    long targetOffset;
    long earliestOffset;
    long latestOffset;
    long deltaMessages;
  }
}
