import React, { useState, useEffect } from 'react';
import Modal from 'components/common/Modal/Modal';
import { Button } from 'components/common/Button/Button';
import {
  useApprovalSettings,
  useUpdateApprovalSettings,
  ApprovalProperties,
} from 'lib/hooks/api/approvals';

import * as S from './Approvals.styled';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  clusterName?: string;
}

const parseRoles = (raw: string): string[] =>
  raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const ApprovalSettingsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  clusterName,
}) => {
  const { data: settings, isLoading } = useApprovalSettings(
    clusterName,
    isOpen
  );
  const updateSettings = useUpdateApprovalSettings(clusterName);

  const [formState, setFormState] = useState<ApprovalProperties>({
    enabled: true,
    topic: '__kui-approval-requests',
    requireTopicCreation: true,
    requireTopicConfigUpdates: true,
    requireConnectorDeployments: true,
    requireBrokerConfigUpdates: true,
    requireConsumerGroupDelete: true,
    requireConnectorResetOffsets: true,
    requireDlqReplay: false,
    approverRoles: ['Architect', 'Admin'],
    directApplyRoles: ['Architect', 'Admin'],
  });
  const [approverRolesInput, setApproverRolesInput] =
    useState('Architect, Admin');
  const [directApplyRolesInput, setDirectApplyRolesInput] =
    useState('Architect, Admin');

  useEffect(() => {
    if (settings) {
      setFormState(settings);
      setApproverRolesInput(settings.approverRoles?.join(', ') || '');
      setDirectApplyRolesInput(settings.directApplyRoles?.join(', ') || '');
    }
  }, [settings]);

  const handleSave = () => {
    const payload: ApprovalProperties = {
      ...formState,
      approverRoles: parseRoles(approverRolesInput),
      directApplyRoles: parseRoles(directApplyRolesInput),
    };
    setFormState(payload);
    updateSettings.mutate(payload, {
      onSuccess: () => {
        onClose();
      },
    });
  };

  const footer = (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
      <Button buttonType="secondary" buttonSize="M" onClick={onClose}>
        Cancel
      </Button>
      <Button
        buttonType="primary"
        buttonSize="M"
        onClick={handleSave}
        inProgress={updateSettings?.isPending}
      >
        Save Settings
      </Button>
    </div>
  );

  if (!isOpen) {
    return null;
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        clusterName
          ? `Approval Workflow Settings (${clusterName})`
          : 'Approval Workflow Settings'
      }
      footer={footer}
      maxWidth="550px"
    >
      {isLoading ? (
        <div>Loading settings...</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <S.SettingCheckboxLabel>
              <input
                type="checkbox"
                checked={formState.requireTopicCreation}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    requireTopicCreation: e.target.checked,
                  }))
                }
              />
              Require approval for Topic Creation
            </S.SettingCheckboxLabel>
            <S.SettingDescription>
              When enabled, non-architects cannot create topics directly.
            </S.SettingDescription>
          </div>

          <div>
            <S.SettingCheckboxLabel>
              <input
                type="checkbox"
                checked={formState.requireTopicConfigUpdates}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    requireTopicConfigUpdates: e.target.checked,
                  }))
                }
              />
              Require approval for Topic Configuration Changes
            </S.SettingCheckboxLabel>
            <S.SettingDescription>
              When enabled, topic property edits require approval.
            </S.SettingDescription>
          </div>

          <div>
            <S.SettingCheckboxLabel>
              <input
                type="checkbox"
                checked={formState.requireConnectorDeployments}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    requireConnectorDeployments: e.target.checked,
                  }))
                }
              />
              Require approval for Kafka Connect Deployments & Mutations
            </S.SettingCheckboxLabel>
            <S.SettingDescription>
              When enabled, creating or editing connectors requires architect
              approval.
            </S.SettingDescription>
          </div>

          <div>
            <S.SettingCheckboxLabel>
              <input
                type="checkbox"
                checked={formState.requireBrokerConfigUpdates}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    requireBrokerConfigUpdates: e.target.checked,
                  }))
                }
              />
              Require approval for Broker Configuration Changes
            </S.SettingCheckboxLabel>
            <S.SettingDescription>
              When enabled, updating broker configuration properties requires
              architect review.
            </S.SettingDescription>
          </div>

          <div>
            <S.SettingCheckboxLabel>
              <input
                type="checkbox"
                checked={formState.requireConsumerGroupDelete}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    requireConsumerGroupDelete: e.target.checked,
                  }))
                }
              />
              Require approval for Consumer Group Deletion
            </S.SettingCheckboxLabel>
            <S.SettingDescription>
              When enabled, deleting a consumer group requires architect
              approval.
            </S.SettingDescription>
          </div>

          <div>
            <S.SettingCheckboxLabel>
              <input
                type="checkbox"
                checked={formState.requireConnectorResetOffsets}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    requireConnectorResetOffsets: e.target.checked,
                  }))
                }
              />
              Require approval for Kafka Connect Offset Resets
            </S.SettingCheckboxLabel>
            <S.SettingDescription>
              When enabled, resetting connector offsets requires architect
              approval.
            </S.SettingDescription>
          </div>

          <div>
            <S.SettingCheckboxLabel>
              <input
                type="checkbox"
                checked={Boolean(formState.requireDlqReplay)}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    requireDlqReplay: e.target.checked,
                  }))
                }
              />
              Require approval for DLQ Message Replay
            </S.SettingCheckboxLabel>
            <S.SettingDescription>
              When enabled, replaying DLQ messages to another topic requires
              approval.
            </S.SettingDescription>
          </div>

          <div>
            <S.SettingInputLabel htmlFor="approver-roles-input">
              Approver Roles (comma-separated):
            </S.SettingInputLabel>
            <S.SettingInput
              id="approver-roles-input"
              type="text"
              value={approverRolesInput}
              onChange={(e) => setApproverRolesInput(e.target.value)}
              onBlur={() =>
                setFormState((prev) => ({
                  ...prev,
                  approverRoles: parseRoles(approverRolesInput),
                }))
              }
            />
          </div>

          <div>
            <S.SettingInputLabel htmlFor="direct-apply-roles-input">
              Direct Apply Roles (Bypass Approval, comma-separated):
            </S.SettingInputLabel>
            <S.SettingInput
              id="direct-apply-roles-input"
              type="text"
              value={directApplyRolesInput}
              onChange={(e) => setDirectApplyRolesInput(e.target.value)}
              onBlur={() =>
                setFormState((prev) => ({
                  ...prev,
                  directApplyRoles: parseRoles(directApplyRolesInput),
                }))
              }
            />
          </div>
        </div>
      )}
    </Modal>
  );
};

export default ApprovalSettingsModal;
