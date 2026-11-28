import PageLoader from 'components/common/PageLoader/PageLoader';
import { Table } from 'components/common/table/Table/Table.styled';
import TableHeaderCell from 'components/common/table/TableHeaderCell/TableHeaderCell';
import { TopicMessage } from 'generated-sources';
import React, { useCallback, useEffect, useState } from 'react';
import { Button } from 'components/common/Button/Button';
import * as S from 'components/common/NewTable/Table.styled';
import { usePaginateTopics, useIsLiveMode } from 'lib/hooks/useMessagesFilters';
import { useMessageFiltersStore } from 'lib/hooks/useMessageFiltersStore';
import useAppParams from 'lib/hooks/useAppParams';
import { RouteParamsClusterTopic } from 'lib/paths';
import { useLocalStorage } from 'lib/hooks/useLocalStorage';

import Message, { PreviewFilter } from './Message';
import PreviewModal from './PreviewModal';
import ReplayModal from './ReplayModal';

export interface MessagesTableProps {
  messages: TopicMessage[];
  isFetching: boolean;
}

interface MessagePreviewProps {
  [key: string]: {
    keyFilters: PreviewFilter[];
    contentFilters: PreviewFilter[];
  };
}

const MessagesTable: React.FC<MessagesTableProps> = ({
  messages,
  isFetching,
}) => {
  const paginate = usePaginateTopics();
  const [previewFor, setPreviewFor] = useState<'key' | 'content' | null>(null);
  const [keyFilters, setKeyFilters] = useState<PreviewFilter[]>([]);
  const [contentFilters, setContentFilters] = useState<PreviewFilter[]>([]);
  const nextCursor = useMessageFiltersStore((state) => state.nextCursor);
  const isLive = useIsLiveMode();
  const { clusterName = '', topicName } =
    useAppParams<RouteParamsClusterTopic>();
  const [selectedMap, setSelectedMap] = useState<Record<string, TopicMessage>>(
    {}
  );
  const [replayMessages, setReplayMessages] = useState<TopicMessage[] | null>(
    null
  );
  const [messagesPreview, setMessagesPreview] =
    useLocalStorage<MessagePreviewProps>('message-preview', {
      [topicName]: {
        keyFilters: [],
        contentFilters: [],
      },
    });

  useEffect(() => {
    setKeyFilters(messagesPreview[topicName]?.keyFilters || []);
    setContentFilters(messagesPreview[topicName]?.contentFilters || []);
  }, []);

  const setFilters = useCallback(
    (payload: PreviewFilter[]) => {
      if (previewFor === 'key') {
        setKeyFilters(payload);
        setMessagesPreview({
          ...messagesPreview,
          [topicName]: {
            ...messagesPreview[topicName],
            keyFilters: payload,
          },
        });
      } else {
        setContentFilters(payload);
        setMessagesPreview({
          ...messagesPreview,
          [topicName]: {
            ...messagesPreview[topicName],
            contentFilters: payload,
          },
        });
      }
    },
    [previewFor, messagesPreview, topicName]
  );

  const selectedList = Object.values(selectedMap);

  const toggleSelectMessage = useCallback((msg: TopicMessage) => {
    const msgKey = `${msg.partition}:${msg.offset}`;
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[msgKey]) {
        delete next[msgKey];
      } else {
        next[msgKey] = msg;
      }
      return next;
    });
  }, []);

  return (
    <div style={{ position: 'relative' }}>
      {replayMessages && replayMessages.length > 0 && (
        <ReplayModal
          clusterName={clusterName}
          sourceTopic={topicName}
          messages={replayMessages}
          onClose={() => {
            setReplayMessages(null);
            setSelectedMap({});
          }}
        />
      )}
      {previewFor !== null && (
        <PreviewModal
          values={previewFor === 'key' ? keyFilters : contentFilters}
          toggleIsOpen={() => setPreviewFor(null)}
          setFilters={setFilters}
        />
      )}
      {selectedList.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '8px 12px',
          }}
        >
          <span style={{ fontSize: '13px' }}>
            {selectedList.length} message(s) selected
          </span>
          <Button
            buttonType="primary"
            buttonSize="S"
            onClick={() => setReplayMessages(selectedList)}
          >
            Replay Selected ({selectedList.length})
          </Button>
          <Button
            buttonType="secondary"
            buttonSize="S"
            onClick={() => setSelectedMap({})}
          >
            Clear
          </Button>
        </div>
      )}
      <Table isFullwidth>
        <thead>
          <tr>
            <TableHeaderCell> </TableHeaderCell>
            <TableHeaderCell title="Offset" />
            <TableHeaderCell title="Partition" />
            <TableHeaderCell title="Timestamp" />
            <TableHeaderCell
              title="Key"
              previewText={`Preview ${
                keyFilters.length ? `(${keyFilters.length} selected)` : ''
              }`}
              onPreview={() => setPreviewFor('key')}
            />
            <TableHeaderCell
              title="Value"
              previewText={`Preview ${
                contentFilters.length
                  ? `(${contentFilters.length} selected)`
                  : ''
              }`}
              onPreview={() => setPreviewFor('content')}
            />
            <TableHeaderCell> </TableHeaderCell>
          </tr>
        </thead>
        <tbody>
          {messages.map((message: TopicMessage) => {
            const msgKey = `${message.partition}:${message.offset}`;
            return (
              <Message
                key={[
                  message.offset,
                  message.timestamp,
                  message.key,
                  message.partition,
                ].join('-')}
                message={message}
                keyFilters={keyFilters}
                contentFilters={contentFilters}
                selected={Boolean(selectedMap[msgKey])}
                onToggleSelect={toggleSelectMessage}
                onReplay={(msg) => setReplayMessages([msg])}
              />
            );
          })}
          {isFetching && !messages.length && (
            <tr>
              <td colSpan={10}>
                <PageLoader />
              </td>
            </tr>
          )}
          {messages.length === 0 && !isFetching && (
            <tr>
              <td colSpan={10}>No messages found</td>
            </tr>
          )}
        </tbody>
      </Table>
      <S.Pagination>
        <S.Pages>
          <Button
            disabled={isLive || isFetching || !nextCursor}
            buttonType="secondary"
            buttonSize="L"
            onClick={paginate}
          >
            Next →
          </Button>
        </S.Pages>
      </S.Pagination>
    </div>
  );
};

export default MessagesTable;
