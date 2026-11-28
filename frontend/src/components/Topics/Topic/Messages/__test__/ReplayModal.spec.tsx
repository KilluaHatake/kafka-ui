import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from 'lib/testHelpers';
import ReplayModal from 'components/Topics/Topic/Messages/ReplayModal';
import { TopicMessage, TopicMessageTimestampTypeEnum } from 'generated-sources';
import { useReplayTopicMessagesMutation } from 'lib/hooks/api/topics';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('lib/hooks/api/topics', () => ({
  ...jest.requireActual('lib/hooks/api/topics'),
  useReplayTopicMessagesMutation: jest.fn(),
}));

describe('ReplayModal', () => {
  const dlqMessage: TopicMessage = {
    partition: 0,
    offset: 42,
    timestamp: new Date('2026-11-29T00:00:00Z'),
    timestampType: TopicMessageTimestampTypeEnum.CREATE_TIME,
    key: 'order-1',
    value: '{"id":1}',
    headers: {
      '__connect.errors.topic': 'orders',
      '__connect.errors.exception.message': 'TimeoutException',
    },
  };

  it('infers target topic from DLQ headers and runs dry-run preview', async () => {
    const mutateAsync = jest.fn().mockResolvedValue({
      dryRun: true,
      sourceTopic: 'orders.dlq',
      targetTopic: 'orders',
      requestedCount: 1,
      foundCount: 1,
      missingCount: 0,
      replayedCount: 0,
      failedCount: 0,
      items: [
        {
          sourcePartition: 0,
          sourceOffset: 42,
          found: true,
          strippedHeadersCount: 2,
          remainingHeadersCount: 0,
          previewValue: '{"id":1}',
        },
      ],
    });
    (useReplayTopicMessagesMutation as jest.Mock).mockReturnValue({
      mutateAsync,
      isPending: false,
    });

    render(
      <ReplayModal
        clusterName="local"
        sourceTopic="orders.dlq"
        messages={[dlqMessage]}
        onClose={jest.fn()}
      />
    );

    const targetInput = screen.getByLabelText(
      'Target Topic'
    ) as HTMLInputElement;
    expect(targetInput.value).toBe('orders');

    await userEvent.click(screen.getByRole('button', { name: 'Dry Run' }));

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          targetTopic: 'orders',
          dryRun: true,
          stripDlqHeaders: true,
        })
      );
    });
    expect(screen.getByTestId('dlq-replay-preview')).toHaveTextContent(
      '1 ready'
    );
  });
});
