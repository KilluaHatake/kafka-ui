import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BASE_PARAMS } from 'lib/constants';
import { ServerResponse, showAlert } from 'lib/errorHandling';
import { clusterApprovalsPath } from 'lib/paths';

export type ApprovalStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXECUTED'
  | 'EXECUTION_FAILED'
  | 'CANCELLED';

export type ApprovalTargetType =
  | 'TOPIC_CREATE'
  | 'TOPIC_CONFIG_UPDATE'
  | 'CONNECTOR_CREATE'
  | 'CONNECTOR_UPDATE'
  | 'CONNECTOR_ACTION'
  | 'BROKER_CONFIG_UPDATE'
  | 'CONSUMER_GROUP_DELETE'
  | 'CONNECTOR_RESET_OFFSETS'
  | 'DLQ_REPLAY';

export interface ApprovalRequest {
  id: string;
  clusterName: string;
  type: ApprovalTargetType;
  targetName: string;
  connectName?: string;
  requesterEmail: string;
  requesterRoles: string[];
  status: ApprovalStatus;
  createdAt: string;
  updatedAt: string;
  approverEmail?: string;
  rejectionReason?: string;
  executionError?: string;
  oldConfig?: Record<string, unknown>;
  newConfig?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface ApprovalProperties {
  enabled: boolean;
  topic: string;
  partitions?: number;
  topicProperties?: Record<string, string>;
  requireTopicCreation: boolean;
  requireTopicConfigUpdates: boolean;
  requireConnectorDeployments: boolean;
  requireBrokerConfigUpdates: boolean;
  requireConsumerGroupDelete: boolean;
  requireConnectorResetOffsets: boolean;
  requireDlqReplay?: boolean;
  approverRoles: string[];
  directApplyRoles: string[];
}

export interface ApprovalPermissions {
  username: string;
  roles: string[];
  canApprove: boolean;
  canViewApprovals?: boolean;
  canManageWorkflowSettings?: boolean;
}

export interface ApprovalQueuedResponse {
  status: 202;
  code?: number;
  message?: string;
  approvalId?: string;
  approval_id?: string;
}

const getBaseUrl = () => BASE_PARAMS.basePath || '';

const buildServerError = async (
  res: Response,
  fallbackPrefix: string
): Promise<ServerResponse> => {
  const errBody = (await res.json().catch(() => ({}))) as {
    message?: string;
  };
  return {
    status: res.status,
    statusText: res.statusText,
    url: res.url,
    message: errBody.message || `${fallbackPrefix}: ${res.statusText}`,
  };
};

export async function unwrapApprovalOrValue<T>(resp: {
  raw: Response;
  value(): Promise<T>;
}): Promise<T | ApprovalQueuedResponse> {
  if (resp.raw.status === 202) {
    const body = (await resp.raw.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    return {
      ...body,
      status: 202,
    };
  }
  return resp.value();
}

export const approvalsApi = {
  getApprovals: async (
    clusterName: string,
    status?: ApprovalStatus,
    type?: ApprovalTargetType
  ): Promise<ApprovalRequest[]> => {
    const params = new URLSearchParams();
    if (status) params.append('status', status);
    if (type) params.append('type', type);
    const qs = params.toString() ? `?${params.toString()}` : '';

    const res = await fetch(
      `${getBaseUrl()}/api/clusters/${encodeURIComponent(clusterName)}/approvals${qs}`,
      {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      }
    );
    if (!res.ok) {
      throw await buildServerError(res, 'Failed to fetch approvals');
    }
    return res.json();
  },

  getApproval: async (
    clusterName: string,
    id: string
  ): Promise<ApprovalRequest> => {
    const res = await fetch(
      `${getBaseUrl()}/api/clusters/${encodeURIComponent(clusterName)}/approvals/${encodeURIComponent(id)}`,
      {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      }
    );
    if (!res.ok) {
      throw await buildServerError(res, 'Failed to fetch approval');
    }
    return res.json();
  },

  approveRequest: async (
    clusterName: string,
    id: string
  ): Promise<ApprovalRequest> => {
    const res = await fetch(
      `${getBaseUrl()}/api/clusters/${encodeURIComponent(clusterName)}/approvals/${encodeURIComponent(id)}/approve`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      }
    );
    if (!res.ok) {
      throw await buildServerError(res, 'Failed to approve request');
    }
    return res.json();
  },

  rejectRequest: async (
    clusterName: string,
    id: string,
    reason?: string
  ): Promise<ApprovalRequest> => {
    const res = await fetch(
      `${getBaseUrl()}/api/clusters/${encodeURIComponent(clusterName)}/approvals/${encodeURIComponent(id)}/reject`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      }
    );
    if (!res.ok) {
      throw await buildServerError(res, 'Failed to reject request');
    }
    return res.json();
  },

  getSettings: async (clusterName?: string): Promise<ApprovalProperties> => {
    const url = clusterName
      ? `${getBaseUrl()}/api/clusters/${encodeURIComponent(clusterName)}/approval-settings`
      : `${getBaseUrl()}/api/admin/approval-settings`;
    const res = await fetch(url, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) {
      throw await buildServerError(res, 'Failed to fetch approval settings');
    }
    return res.json();
  },

  updateSettings: async (
    settings: ApprovalProperties,
    clusterName?: string
  ): Promise<ApprovalProperties> => {
    const url = clusterName
      ? `${getBaseUrl()}/api/clusters/${encodeURIComponent(clusterName)}/approval-settings`
      : `${getBaseUrl()}/api/admin/approval-settings`;
    const res = await fetch(url, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    if (!res.ok) {
      throw await buildServerError(res, 'Failed to update approval settings');
    }
    return res.json();
  },

  getPermissions: async (clusterName: string): Promise<ApprovalPermissions> => {
    const res = await fetch(
      `${getBaseUrl()}/api/clusters/${encodeURIComponent(clusterName)}/approvals/permissions`,
      {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      }
    );
    // Fail-closed: if the server can't confirm a user's privileges, deny by default.
    if (!res.ok) {
      return {
        username: '',
        roles: [],
        canApprove: false,
        canViewApprovals: false,
        canManageWorkflowSettings: false,
      };
    }
    return res.json();
  },

  deleteApproval: async (clusterName: string, id: string): Promise<void> => {
    const res = await fetch(
      `${getBaseUrl()}/api/clusters/${encodeURIComponent(clusterName)}/approvals/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      }
    );
    if (!res.ok) {
      throw await buildServerError(res, 'Failed to delete approval request');
    }
  },
};

export function useApprovalPermissions(clusterName: string) {
  return useQuery({
    queryKey: ['clusters', clusterName, 'approvals', 'permissions'],
    queryFn: () => approvalsApi.getPermissions(clusterName),
    staleTime: 30000,
  });
}

export function useDeleteApproval(clusterName: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => approvalsApi.deleteApproval(clusterName, id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['clusters', clusterName, 'approvals'],
      });
    },
  });
}

type ApprovalCandidate = {
  status?: number;
  code?: number;
  message?: string;
  approvalId?: string;
  approval_id?: string;
  response?: {
    status?: number;
    code?: number;
    message?: string;
  };
  data?: {
    status?: number;
    code?: number;
    message?: string;
  };
};

const asApprovalCandidate = (value: unknown): ApprovalCandidate | null =>
  typeof value === 'object' && value !== null
    ? (value as ApprovalCandidate)
    : null;

const extractApprovalMessage = (
  candidate: ApprovalCandidate | null
): string | undefined =>
  candidate?.message ||
  candidate?.response?.message ||
  candidate?.data?.message;

export const isApprovalResponse = (res: unknown): boolean => {
  const candidate = asApprovalCandidate(res);
  if (!candidate) return false;
  if (candidate.status === 202 || candidate.code === 4022) return true;
  if (
    candidate.response &&
    (candidate.response.status === 202 || candidate.response.code === 4022)
  ) {
    return true;
  }
  if (
    candidate.data &&
    (candidate.data.status === 202 || candidate.data.code === 4022)
  ) {
    return true;
  }
  if (candidate.approvalId || candidate.approval_id) return true;
  const msg = extractApprovalMessage(candidate);
  if (
    typeof msg === 'string' &&
    (msg.toLowerCase().includes('submitted for approval') ||
      msg.toLowerCase().includes('approval required'))
  ) {
    return true;
  }
  return false;
};

export const handleApprovalRedirect = (
  resOrError: unknown,
  clusterName: string,
  navigate: (path: string) => void,
  defaultMessage = 'Request submitted to approval queue.'
): boolean => {
  if (isApprovalResponse(resOrError)) {
    const msg =
      extractApprovalMessage(asApprovalCandidate(resOrError)) || defaultMessage;
    showAlert('warning', {
      title: 'Sent for Approval',
      message: msg,
    });
    navigate(clusterApprovalsPath(clusterName));
    return true;
  }
  return false;
};

export function useApprovals(
  clusterName: string,
  status?: ApprovalStatus,
  type?: ApprovalTargetType,
  enabled: boolean = true
) {
  return useQuery({
    queryKey: ['clusters', clusterName, 'approvals', { status, type }],
    queryFn: () => approvalsApi.getApprovals(clusterName, status, type),
    refetchInterval: enabled ? 5000 : false,
    enabled,
  });
}

export function useApproval(clusterName: string, id: string) {
  return useQuery({
    queryKey: ['clusters', clusterName, 'approvals', id],
    queryFn: () => approvalsApi.getApproval(clusterName, id),
  });
}

export function useApproveRequest(clusterName: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => approvalsApi.approveRequest(clusterName, id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['clusters', clusterName, 'approvals'],
      });
    },
  });
}

export function useRejectRequest(clusterName: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      approvalsApi.rejectRequest(clusterName, id, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['clusters', clusterName, 'approvals'],
      });
    },
  });
}

export function useApprovalSettings(
  clusterName?: string,
  enabled: boolean = true
) {
  return useQuery({
    queryKey: clusterName
      ? ['clusters', clusterName, 'approvalSettings']
      : ['admin', 'approvalSettings'],
    queryFn: () => approvalsApi.getSettings(clusterName),
    enabled,
    retry: false,
  });
}

export function useUpdateApprovalSettings(clusterName?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: ApprovalProperties) =>
      approvalsApi.updateSettings(settings, clusterName),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: clusterName
          ? ['clusters', clusterName, 'approvalSettings']
          : ['admin', 'approvalSettings'],
      });
      if (clusterName) {
        queryClient.invalidateQueries({
          queryKey: ['clusters', clusterName, 'approvals'],
        });
      }
    },
  });
}
