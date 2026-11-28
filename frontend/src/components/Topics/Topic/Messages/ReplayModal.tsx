import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TopicMessage } from 'generated-sources';
import Modal from 'components/common/Modal/Modal';
import { Button } from 'components/common/Button/Button';
import Input from 'components/common/Input/Input';
import { InputLabel } from 'components/common/Input/InputLabel.styled';
import {
  TopicReplayResponse,
  useReplayTopicMessagesMutation,
} from 'lib/hooks/api/topics';
import {
  handleApprovalRedirect,
  isApprovalResponse,
} from 'lib/hooks/api/approvals';
import { showServerError } from 'lib/errorHandling';
import { Table } from 'components/common/table/Table/Table.styled';
import TableHeaderCell from 'components/common/table/TableHeaderCell/TableHeaderCell';

interface ReplayModalProps {
  clusterName: string;
  sourceTopic: string;
  messages: TopicMessage[];
  onClose: () => void;
}

const inferDefaultTargetTopic = (
  sourceTopic: string,
  messages: TopicMessage[]
): string => {
  const firstHeaders = messages[0]?.headers || {};
  const headerTopic =
    firstHeaders['__connect.errors.topic'] ||
    firstHeaders.originalTopic ||
    firstHeaders['x-original-topic'];
  if (headerTopic) return headerTopic;
  return sourceTopic.replace(/(\.dlq|-dlq|_dlq)$/i, '') || sourceTopic;
};

const ReplayModal: React.FC<ReplayModalProps> = ({
  clusterName,
  sourceTopic,
  messages,
  onClose,
}) => {
  const navigate = useNavigate();
  const replayMutation = useReplayTopicMessagesMutation({
    clusterName,
    topicName: sourceTopic,
  });

  const inferredTarget = useMemo(
    () => inferDefaultTargetTopic(sourceTopic, messages),
    [sourceTopic, messages]
  );

  const [targetTopic, setTargetTopic] = useState(inferredTarget);
  const [stripDlqHeaders, setStripDlqHeaders] = useState(true);
  const [overrideValue, setOverrideValue] = useState(
    messages.length === 1 ? (messages[0].value ?? '') : ''
  );
  const [editPayload, setEditPayload] = useState(false);
  const [preview, setPreview] = useState<TopicReplayResponse | null>(null);

  const coordinates = useMemo(
    () =>
      messages.map((m) => ({
        partition: m.partition,
        offset: m.offset,
      })),
    [messages]
  );

  const runReplay = async (dryRun: boolean) => {
    try {
      const res = await replayMutation.mutateAsync({
        targetTopic: targetTopic.trim(),
        items: coordinates,
        dryRun,
        stripDlqHeaders,
        overrideValue:
          messages.length === 1 && editPayload ? overrideValue : undefined,
      });
      if (isApprovalResponse(res)) {
        handleApprovalRedirect(
          res,
          clusterName,
          navigate,
          'DLQ replay submitted for approval.'
        );
        onClose();
        return;
      }
      if ('dryRun' in res && dryRun) {
        setPreview(res);
      } else {
        onClose();
      }
    } catch (err) {
      if (
        !handleApprovalRedirect(
          err,
          clusterName,
          navigate,
          'DLQ replay submitted for approval.'
        )
      ) {
        showServerError(err);
      } else {
        onClose();
      }
    }
  };

  const footer = (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
      <Button buttonType="secondary" buttonSize="M" onClick={onClose}>
        Cancel
      </Button>
      <Button
        buttonType="secondary"
        buttonSize="M"
        disabled={!targetTopic.trim() || replayMutation.isPending}
        onClick={() => runReplay(true)}
      >
        Dry Run
      </Button>
      <Button
        buttonType="primary"
        buttonSize="M"
        disabled={!targetTopic.trim() || replayMutation.isPending}
        onClick={() => runReplay(false)}
      >
        {replayMutation.isPending
          ? 'Replaying...'
          : `Replay (${messages.length})`}
      </Button>
    </div>
  );

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`DLQ Triage & Replay (${messages.length} message${
        messages.length === 1 ? '' : 's'
      })`}
      footer={footer}
      maxWidth="680px"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div>
          <InputLabel htmlFor="replay-target-topic">Target Topic</InputLabel>
          <Input
            id="replay-target-topic"
            type="text"
            value={targetTopic}
            onChange={(e) => {
              setTargetTopic(e.target.value);
              setPreview(null);
            }}
            placeholder="Enter target topic name"
          />
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '13px',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={stripDlqHeaders}
            onChange={(e) => {
              setStripDlqHeaders(e.target.checked);
              setPreview(null);
            }}
          />
          Strip Connect / DLQ error headers (`__connect.errors.*`, `x-dlq-*`)
        </label>

        {messages.length === 1 && (
          <div>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '13px',
                marginBottom: '6px',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={editPayload}
                onChange={(e) => {
                  setEditPayload(e.target.checked);
                  setPreview(null);
                }}
              />
              Edit payload before replaying
            </label>
            {editPayload && (
              <textarea
                aria-label="Override replay payload"
                rows={5}
                value={overrideValue}
                onChange={(e) => setOverrideValue(e.target.value)}
                style={{
                  width: '100%',
                  fontFamily: 'monospace',
                  fontSize: '12px',
                  padding: '8px',
                  borderRadius: '4px',
                  border: '1px solid #ccc',
                }}
              />
            )}
          </div>
        )}

        {preview && (
          <div data-testid="dlq-replay-preview">
            <div style={{ fontSize: '13px', marginBottom: '8px' }}>
              <strong>Dry-Run Summary:</strong> {preview.foundCount} ready,{' '}
              {preview.missingCount} missing &rarr;{' '}
              <strong>{preview.targetTopic}</strong>
            </div>
            <Table isFullwidth>
              <thead>
                <tr>
                  <TableHeaderCell title="Partition" />
                  <TableHeaderCell title="Offset" />
                  <TableHeaderCell title="Status" />
                  <TableHeaderCell title="Headers Stripped" />
                  <TableHeaderCell title="Payload Preview" />
                </tr>
              </thead>
              <tbody>
                {preview.items.map((item) => (
                  <tr key={`${item.sourcePartition}-${item.sourceOffset}`}>
                    <td>{item.sourcePartition}</td>
                    <td>{item.sourceOffset}</td>
                    <td>{item.found ? 'Ready' : 'Missing'}</td>
                    <td>{item.strippedHeadersCount}</td>
                    <td
                      style={{
                        maxWidth: '220px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.error || item.previewValue || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default ReplayModal;
