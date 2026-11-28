import React from 'react';
import Modal from 'components/common/Modal/Modal';
import { Button } from 'components/common/Button/Button';
import DiffViewer from 'components/common/DiffViewer/DiffViewer';
import { SchemaType } from 'generated-sources';
import { ApprovalRequest } from 'lib/hooks/api/approvals';

import * as S from './Approvals.styled';

interface Props {
  request: ApprovalRequest | null;
  isOpen: boolean;
  onClose: () => void;
  onApprove: (id: string) => void;
  onRejectClick: (request: ApprovalRequest) => void;
  onDeleteClick?: (request: ApprovalRequest) => void;
  isApprover?: boolean;
}

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|credentials|passphrase|jaas|basic\.auth\.user\.info|connection\.uri|aws\.(access|secret|session)|(^|[._-])(key|auth)$)/i;

const maskSensitiveData = (data: unknown): unknown => {
  if (data === null || data === undefined) return data;
  if (Array.isArray(data)) {
    return data.map(maskSensitiveData);
  }
  if (typeof data === 'object') {
    return Object.entries(data as Record<string, unknown>).reduce<
      Record<string, unknown>
    >((acc, [key, value]) => {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        if (Array.isArray(value)) {
          acc[key] = value.map((item) =>
            item !== null && typeof item === 'object'
              ? maskSensitiveData(item)
              : '******'
          );
        } else if (value !== null && typeof value === 'object') {
          acc[key] = maskSensitiveData(value);
        } else {
          acc[key] = '******';
        }
      } else {
        acc[key] = maskSensitiveData(value);
      }
      return acc;
    }, {});
  }
  return data;
};

const ApprovalDetailsModal: React.FC<Props> = ({
  request,
  isOpen,
  onClose,
  onApprove,
  onRejectClick,
  onDeleteClick,
  isApprover = true,
}) => {
  if (!request) return null;

  const sanitizedOldConfig = maskSensitiveData(request.oldConfig) as
    | Record<string, unknown>
    | undefined;
  const sanitizedNewConfig = maskSensitiveData(request.newConfig) as
    | Record<string, unknown>
    | undefined;
  const sanitizedMetadata = maskSensitiveData(request.metadata) as
    | Record<string, unknown>
    | undefined;

  const oldJson = sanitizedOldConfig
    ? JSON.stringify(sanitizedOldConfig, null, 2)
    : '{}';
  const newJson = sanitizedNewConfig
    ? JSON.stringify(sanitizedNewConfig, null, 2)
    : '{}';

  const hasConfigDiff =
    (sanitizedOldConfig && Object.keys(sanitizedOldConfig).length > 0) ||
    (sanitizedNewConfig && Object.keys(sanitizedNewConfig).length > 0);

  const footer = (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
      <Button buttonType="secondary" buttonSize="M" onClick={onClose}>
        Close
      </Button>
      {request.status === 'PENDING' &&
        (isApprover ? (
          <>
            <Button
              buttonType="danger"
              buttonSize="M"
              onClick={() => {
                onClose();
                onRejectClick(request);
              }}
            >
              Reject
            </Button>
            <Button
              buttonType="primary"
              buttonSize="M"
              onClick={() => onApprove(request.id)}
            >
              Approve & Execute
            </Button>
          </>
        ) : (
          <>
            {onDeleteClick && (
              <Button
                buttonType="danger"
                buttonSize="M"
                onClick={() => {
                  onClose();
                  onDeleteClick(request);
                }}
              >
                Delete Request
              </Button>
            )}
            <Button
              buttonType="primary"
              buttonSize="M"
              disabled
              title="Only approver roles (Architect/Admin) can approve requests"
            >
              Approve & Execute
            </Button>
          </>
        ))}
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Approval Request: ${request.targetName} (${request.type})`}
      footer={footer}
      maxWidth="75vw"
    >
      <S.DetailsContainer>
        <S.InfoGrid>
          <S.InfoItem>
            <span>Target Name</span>
            <span>{request.targetName}</span>
          </S.InfoItem>
          <S.InfoItem>
            <span>Target Type</span>
            <span>{request.type}</span>
          </S.InfoItem>
          {request.connectName && (
            <S.InfoItem>
              <span>Kafka Connect Cluster</span>
              <span>{request.connectName}</span>
            </S.InfoItem>
          )}
          <S.InfoItem>
            <span>Status</span>
            <S.StatusBadge $status={request.status}>
              {request.status}
            </S.StatusBadge>
          </S.InfoItem>
          <S.InfoItem>
            <span>Requested By</span>
            <span>{request.requesterEmail}</span>
          </S.InfoItem>
          <S.InfoItem>
            <span>Submitted At</span>
            <span>{new Date(request.createdAt).toLocaleString()}</span>
          </S.InfoItem>
          {request.approverEmail && (
            <S.InfoItem>
              <span>Reviewed By</span>
              <span>{request.approverEmail}</span>
            </S.InfoItem>
          )}
          {request.rejectionReason && (
            <S.InfoItem style={{ gridColumn: 'span 2' }}>
              <span>Rejection Reason</span>
              <span style={{ color: '#ef4444', fontWeight: 500 }}>
                {request.rejectionReason}
              </span>
            </S.InfoItem>
          )}
          {request.executionError && (
            <S.InfoItem style={{ gridColumn: 'span 2' }}>
              <span>Execution Error</span>
              <span style={{ color: '#ef4444', fontWeight: 500 }}>
                {request.executionError}
              </span>
            </S.InfoItem>
          )}
          {sanitizedMetadata && Object.keys(sanitizedMetadata).length > 0 && (
            <S.InfoItem style={{ gridColumn: 'span 2' }}>
              <span>Metadata</span>
              <span>{JSON.stringify(sanitizedMetadata)}</span>
            </S.InfoItem>
          )}
        </S.InfoGrid>

        {hasConfigDiff && (
          <S.DiffContainer>
            <S.DiffHeader>
              <span>Current Configuration</span>
              <span>Proposed Configuration</span>
            </S.DiffHeader>
            <DiffViewer
              schemaType={SchemaType.JSON}
              value={[oldJson, newJson]}
              isFixedHeight
              height="350px"
            />
          </S.DiffContainer>
        )}
      </S.DetailsContainer>
    </Modal>
  );
};

export default ApprovalDetailsModal;
