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
    expect(previewPanel).toHaveTextContent('Reprocess 25 messages (-25)');
    expect(previewPanel).toHaveTextContent('Reprocessing 25 messages');
    expect(previewPanel).toHaveTextContent(
      'Group is currently in STABLE state'
    );
  });

  it('explains skipped unread messages in plain language for forward resets', async () => {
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
      resetType: ConsumerGroupOffsetsResetType.LATEST,
      groupState: 'EMPTY',
      canResetDirectly: true,
      totalDeltaMessages: 3,
      totalMessagesAffected: 3,
      partitions: [
        {
          partition: 0,
          currentOffset: 0,
          targetOffset: 2,
          earliestOffset: 0,
          latestOffset: 2,
          deltaMessages: 2,
        },
        {
          partition: 1,
          currentOffset: 0,
          targetOffset: 1,
          earliestOffset: 0,
          latestOffset: 1,
          deltaMessages: 1,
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
          resetType: ConsumerGroupOffsetsResetType.LATEST,
          partitions: [0, 1],
          partitionsOffsets: [],
        }}
        topics={['orders']}
        partitions={[
          { topic: 'orders', partition: 0 } as never,
          { topic: 'orders', partition: 1 } as never,
        ]}
      />
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Preview Impact' })
    );

    const previewPanel = await screen.findByTestId('offsets-reset-preview');
    expect(previewPanel).toHaveTextContent('Skipping 3 unread messages');
    expect(previewPanel).toHaveTextContent('Skip 2 messages (+2)');
    expect(previewPanel).toHaveTextContent('Skip 1 message (+1)');
    expect(previewPanel).toHaveTextContent(
      'Safe to reset — no active consumers'
    );
  });
});
