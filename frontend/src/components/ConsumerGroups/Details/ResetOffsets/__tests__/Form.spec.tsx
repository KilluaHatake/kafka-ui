import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from 'lib/testHelpers';
import Form from 'components/ConsumerGroups/Details/ResetOffsets/Form';
import { ConsumerGroupOffsetsResetType } from 'generated-sources';
import useAppParams from 'lib/hooks/useAppParams';
import {
  usePreviewConsumerGroupOffsetsResetMutation,
  useResetConsumerGroupOffsetsMutation,
} from 'lib/hooks/api/consumers';

jest.mock('lib/hooks/useAppParams');
jest.mock('lib/hooks/api/consumers');

describe('ResetOffsets Form Dry-Run Preview', () => {
  it('displays dry-run impact table when Preview Impact is clicked', async () => {
    jest.mocked(useAppParams).mockReturnValue({
      clusterName: 'local',
      consumerGroupID: 'orders-cg',
    });
    jest.mocked(useResetConsumerGroupOffsetsMutation).mockReturnValue({
      mutateAsync: jest.fn(),
      isPending: false,
    } as never);

    const previewMutateAsync = jest.fn().mockResolvedValue({
      groupId: 'orders-cg',
      topic: 'orders',
      resetType: ConsumerGroupOffsetsResetType.EARLIEST,
      groupState: 'STABLE',
      canResetDirectly: false,
      totalDeltaMessages: -25,
      totalMessagesAffected: 25,
      partitions: [
        {
          partition: 0,
          currentOffset: 25,
          targetOffset: 0,
          earliestOffset: 0,
          latestOffset: 30,
          deltaMessages: -25,
        },
      ],
    });
    jest.mocked(usePreviewConsumerGroupOffsetsResetMutation).mockReturnValue({
      mutateAsync: previewMutateAsync,
      isPending: false,
    } as never);

    render(
      <Form
        defaultValues={{
          topic: 'orders',
          resetType: ConsumerGroupOffsetsResetType.EARLIEST,
          partitions: [0],
          partitionsOffsets: [],
        }}
        topics={['orders']}
        partitions={[{ topic: 'orders', partition: 0 } as never]}
      />
    );

    const previewBtn = screen.getByRole('button', { name: 'Preview Impact' });
    await userEvent.click(previewBtn);

    await waitFor(() => {
      expect(previewMutateAsync).toHaveBeenCalled();
    });

    const previewPanel = screen.getByTestId('offsets-reset-preview');
    expect(previewPanel).toHaveTextContent('-25 (rewind)');
    expect(previewPanel).toHaveTextContent(
      'Group is currently in STABLE state'
    );
  });
});
