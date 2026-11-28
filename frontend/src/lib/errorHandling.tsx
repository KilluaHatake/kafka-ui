import React from 'react';
import Alert from 'components/common/Alert/Alert';
import toast, { ToastType } from 'react-hot-toast';
import { ErrorResponse } from 'generated-sources';
import { BASE_PARAMS } from 'lib/constants';

export interface ServerResponse {
  status?: number;
  statusText: string;
  url?: string;
  message?: ErrorResponse['message'];
}
export type ToastTypes = ToastType | 'warning';

export const getResponse = async (error: unknown): Promise<ServerResponse> => {
  if (error instanceof Response) {
    let body;

    try {
      body = await error.json();
    } catch {
      // do nothing
    }

    const apiError: ServerResponse = {
      status: error.status,
      statusText: error.statusText,
      url: error.url,
      message: body?.message,
    };

    return apiError;
  }

  return {
    statusText: 'Unknown error',
    message: error instanceof Error ? error.message : 'Unknown error',
  };
};

export const apiFetch = async <T,>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    throw await getResponse(e);
  }
};

interface AlertOptions {
  id?: string;
  title?: string;
  message: React.ReactNode;
}

export const showAlert = (
  type: ToastTypes,
  { title, message, id }: AlertOptions
) => {
  toast.custom(
    (t) => (
      <Alert
        title={title || ''}
        type={type}
        message={message}
        onDissmiss={() => toast.remove(t.id)}
      />
    ),
    { id }
  );
};

export const showSuccessAlert = (options: AlertOptions) => {
  showAlert('success', {
    ...options,
    title: options.title || 'Success',
  });
};

type ErrorLike = {
  status?: number;
  statusText?: string;
  url?: string;
  code?: number;
  message?: string;
  error?: string;
  json?: () => Promise<Record<string, unknown>>;
  clone?: () => { json: () => Promise<Record<string, unknown>> };
};

export const showServerError = async (
  response: Response | ServerResponse | Error | unknown,
  options?: AlertOptions
) => {
  let body: Record<string, unknown> = {};
  const resp =
    typeof response === 'object' && response !== null
      ? (response as ErrorLike)
      : undefined;

  if (resp && typeof resp.json === 'function') {
    try {
      const cloned = typeof resp.clone === 'function' ? resp.clone() : resp;
      body = (await cloned.json?.()) ?? {};
    } catch {
      // do nothing
    }
  }

  const status = resp?.status || (body.status as number | undefined);
  const statusText = resp?.statusText || '';
  const bodyMessage = typeof body.message === 'string' ? body.message : '';
  const message =
    bodyMessage ||
    resp?.message ||
    resp?.error ||
    (response instanceof Error ? response.message : '') ||
    'An error occurred';

  const isApprovalNotification =
    status === 202 ||
    body.code === 4022 ||
    resp?.code === 4022 ||
    (status !== 403 &&
      status !== 401 &&
      status !== 404 &&
      status !== 500 &&
      typeof message === 'string' &&
      (message.toLowerCase().includes('submitted for approval') ||
        message.toLowerCase().includes('approval required')));

  if (isApprovalNotification) {
    showAlert('warning', {
      id: resp?.url || 'approval-sent',
      title: 'Sent for Approval',
      message:
        message || 'Your change request has been submitted for approval.',
      ...options,
    });
    return;
  }

  if (status) {
    showAlert('error', {
      id: resp?.url,
      title: `${status} ${statusText}`.trim(),
      message,
      ...options,
    });
  } else {
    showAlert('error', {
      id: 'server-error',
      title: `Something went wrong`,
      message,
      ...options,
    });
  }
};

export interface JsonRequestOptions extends RequestInit {
  acceptApproval202?: boolean;
}

export async function fetchJson<T>(
  path: string,
  options: JsonRequestOptions = {},
  fallbackPrefix = 'Request failed'
): Promise<T> {
  const { acceptApproval202, headers, ...fetchOptions } = options;
  const baseUrl = BASE_PARAMS.basePath || '';
  const url = path.startsWith('http') ? path : `${baseUrl}${path}`;
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...fetchOptions,
    headers: {
      ...(fetchOptions.body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
  });

  if (acceptApproval202 && res.status === 202) {
    const body = (await res.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
      approvalId?: string;
      approval_id?: string;
    };
    return {
      status: 202,
      code: body.code ?? 4022,
      message: body.message ?? 'Submitted for approval',
      approvalId: body.approvalId ?? body.approval_id,
    } as T;
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as {
      message?: string;
    };
    throw {
      status: res.status,
      statusText: res.statusText,
      url: res.url,
      message: errBody.message || `${fallbackPrefix}: ${res.statusText}`,
    } satisfies ServerResponse;
  }

  return (await res.json()) as T;
}
