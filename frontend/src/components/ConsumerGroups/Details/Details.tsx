import React, { useContext } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import useAppParams from 'lib/hooks/useAppParams';
import {
  clusterConnectConnectorPath,
  clusterConsumerGroupResetRelativePath,
  clusterConsumerGroupsPath,
  ClusterGroupParam,
} from 'lib/paths';
import Search from 'components/common/Search/Search';
import ClusterContext from 'components/contexts/ClusterContext';
import * as Metrics from 'components/common/Metrics';
import { Tag } from 'components/common/Tag/Tag.styled';
import getTagColor from 'components/common/Tag/getTagColor';
import { Dropdown } from 'components/common/Dropdown';
import { ControlPanelWrapper } from 'components/common/ControlPanel/ControlPanel.styled';
import { Action, ConsumerGroupState, ResourceType } from 'generated-sources';
import { ActionDropdownItem } from 'components/common/ActionComponent';
import {
  useConsumerGroupDetails,
  useConsumerGroupLagTrend,
  useDeleteConsumerGroupMutation,
} from 'lib/hooks/api/consumers';
import Tooltip from 'components/common/Tooltip/Tooltip';
import { CONSUMER_GROUP_STATE_TOOLTIPS } from 'lib/constants';
import ResourcePageHeading from 'components/common/ResourcePageHeading/ResourcePageHeading';
import { exportTableCSV, TableProvider } from 'components/common/NewTable';
import { Button } from 'components/common/Button/Button';
import ExportIcon from 'components/common/Icons/ExportIcon';
import PageLoader from 'components/common/PageLoader/PageLoader';
import ErrorPage from 'components/ErrorPage/ErrorPage';
import { getConnectorNameFromConsumerGroup } from 'lib/utils/connectorUtils';
import { LagTrendComponent } from 'lib/consumerGroups';
import { RefreshRateSelect } from 'components/common/RefreshRateSelect/RefreshRateSelect';
import { useConnectors } from 'lib/hooks/api/kafkaConnect';
import { useGetConsumerGroupLagsInfo } from 'components/ConsumerGroups/Details/useGetConsumerGroupLagsInfo';
import { handleApprovalRedirect } from 'lib/hooks/api/approvals';

import { TopicsTable } from './TopicsTable/TopicsTable';

const isConnect = (groupId: string | undefined) =>
  groupId?.startsWith('connect-');

const formatEtaSeconds = (seconds: number | null | undefined): string => {
  if (seconds === null || seconds === undefined) return '';
  if (seconds < 60) return `ETA ~${seconds}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `ETA ~${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `ETA ~${hrs}h ${remMins}m`;
};

const formatLagVelocityLabel = (
  lagTrend:
    | {
        direction: string;
        velocityMsgsPerSec: number | null;
        estimatedCatchupSeconds: number | null;
      }
    | undefined
): string => {
  if (!lagTrend || lagTrend.direction === 'INSUFFICIENT_DATA') {
    return 'Collecting...';
  }
  if (lagTrend.direction === 'DRAINING') {
    const eta = formatEtaSeconds(lagTrend.estimatedCatchupSeconds);
    return eta
      ? `${lagTrend.velocityMsgsPerSec} msg/s · ${eta}`
      : `${lagTrend.velocityMsgsPerSec} msg/s`;
  }
  if (lagTrend.direction === 'GROWING') {
    return `+${lagTrend.velocityMsgsPerSec} msg/s`;
  }
  return 'Stable (0 msg/s)';
};

const LagSparkline: React.FC<{
  samples: Array<{ timestampMs: number; totalLag: number }>;
}> = ({ samples }) => {
  if (samples.length < 2) return null;
  const width = 96;
  const height = 22;
  const lags = samples.map((s) => s.totalLag);
  const minLag = Math.min(...lags);
  const maxLag = Math.max(...lags);
  const span = maxLag - minLag || 1;
  const points = samples
    .map((s, idx) => {
      const x = (idx / (samples.length - 1)) * (width - 4) + 2;
      const y = height - 3 - ((s.totalLag - minLag) / span) * (height - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-label="Lag trend sparkline"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        points={points}
      />
    </svg>
  );
};

const Details: React.FC = () => {
  const navigate = useNavigate();
  const { isReadOnly, hasKafkaConnectConfigured } = useContext(ClusterContext);
  const routeParams = useAppParams<ClusterGroupParam>();
  const { clusterName, consumerGroupID } = routeParams;

  const {
    data: consumerGroup,
    error,
    isSuccess,
    refetch,
    isLoading,
  } = useConsumerGroupDetails(routeParams);
  const { data: lagTrend } = useConsumerGroupLagTrend(routeParams);
  const deleteConsumerGroup = useDeleteConsumerGroupMutation(routeParams);

  const { data: connectors = [] } = useConnectors(
    clusterName,
    undefined,
    undefined,
    { enabled: hasKafkaConnectConfigured && isConnect(consumerGroup?.groupId) }
  );

  const connector = connectors.find(
    (c) => c.consumer === consumerGroup?.groupId
  );

  const { consumerGroupLagInfo, topicsLagInfo, partitionsLagInfo } =
    useGetConsumerGroupLagsInfo({
      consumerGroupID,
      clusterName,
    });

  const onDelete = async () => {
    try {
      const res = await deleteConsumerGroup.mutateAsync();
      if (
        handleApprovalRedirect(
          res,
          clusterName,
          navigate,
          'Consumer group deletion submitted to approval queue.'
        )
      ) {
        return;
      }
      navigate('../');
    } catch (e: unknown) {
      handleApprovalRedirect(
        e,
        clusterName,
        navigate,
        'Consumer group deletion submitted to approval queue.'
      );
    }
  };

  const onResetOffsets = () => {
    navigate(clusterConsumerGroupResetRelativePath);
  };

  const hasAssignedTopics = consumerGroup?.topics !== 0;
  const connectorName = getConnectorNameFromConsumerGroup(consumerGroupID);

  return (
    <TableProvider>
      {({ table }) => {
        const handleExportClick = () => {
          exportTableCSV(table, { prefix: 'connector-topics' });
        };

        return (
          <>
            <div>
              <ResourcePageHeading
                text={consumerGroupID}
                backTo={clusterConsumerGroupsPath(clusterName)}
                backText="Consumers"
              >
                <Button
                  buttonType="secondary"
                  buttonSize="M"
                  onClick={handleExportClick}
                >
                  <ExportIcon /> Export CSV
                </Button>

                {!isReadOnly && (
                  <Dropdown>
                    <ActionDropdownItem
                      onClick={onResetOffsets}
                      permission={{
                        resource: ResourceType.CONSUMER,
                        action: Action.RESET_OFFSETS,
                        value: consumerGroupID,
                      }}
                      disabled={!hasAssignedTopics}
                    >
                      Reset offset
                    </ActionDropdownItem>
                    <ActionDropdownItem
                      confirm="Are you sure you want to delete this consumer group?"
                      onClick={onDelete}
                      danger
                      permission={{
                        resource: ResourceType.CONSUMER,
                        action: Action.DELETE,
                        value: consumerGroupID,
                      }}
                    >
                      Delete consumer group
                    </ActionDropdownItem>
                  </Dropdown>
                )}
              </ResourcePageHeading>
            </div>

            {isLoading && <PageLoader />}

            {error && (
              <ErrorPage
                status={error.status}
                onClick={refetch}
                resourceName={`Consumer Group ${consumerGroupID}`}
              />
            )}

            {isSuccess && (
              <>
                <Metrics.Wrapper>
                  <Metrics.Section>
                    <Metrics.Indicator label="State">
                      <Tooltip
                        value={
                          <Tag color={getTagColor(consumerGroup?.state)}>
                            {consumerGroup?.state}
                          </Tag>
                        }
                        content={
                          CONSUMER_GROUP_STATE_TOOLTIPS[
                            consumerGroup?.state || ConsumerGroupState.UNKNOWN
                          ]
                        }
                        placement="bottom-start"
                      />
                    </Metrics.Indicator>
                    <Metrics.Indicator label="Members">
                      {consumerGroup?.members}
                    </Metrics.Indicator>
                    <Metrics.Indicator label="Assigned Topics">
                      {consumerGroup?.topics}
                    </Metrics.Indicator>
                    <Metrics.Indicator label="Assigned Partitions">
                      {consumerGroup?.partitions?.length}
                    </Metrics.Indicator>
                    <Metrics.Indicator label="Coordinator ID">
                      {consumerGroup?.coordinator?.id}
                    </Metrics.Indicator>
                    <Metrics.Indicator label="Total lag">
                      <LagTrendComponent
                        lag={consumerGroupLagInfo.lag}
                        trend={consumerGroupLagInfo.trend}
                      />
                    </Metrics.Indicator>
                    <Metrics.Indicator label="Lag Velocity">
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                        }}
                      >
                        <LagSparkline samples={lagTrend?.samples ?? []} />
                        <span>{formatLagVelocityLabel(lagTrend)}</span>
                      </div>
                    </Metrics.Indicator>
                    {connectorName && connector && (
                      <Metrics.Indicator label="Connector">
                        <Link
                          to={clusterConnectConnectorPath(
                            clusterName,
                            connector.connect,
                            connectorName
                          )}
                        >
                          {connectorName}
                        </Link>
                      </Metrics.Indicator>
                    )}
                  </Metrics.Section>
                </Metrics.Wrapper>
                <ControlPanelWrapper hasInput style={{ margin: '16px 0 20px' }}>
                  <Search placeholder="Search by Topic Name" />

                  <RefreshRateSelect
                    storageKey={`consumer-group-${consumerGroupID}-refresh-rate`}
                  />
                </ControlPanelWrapper>
                <TopicsTable
                  partitions={consumerGroup?.partitions ?? []}
                  topicsLagInfo={topicsLagInfo}
                  partitionsLagInfo={partitionsLagInfo}
                />
              </>
            )}
          </>
        );
      }}
    </TableProvider>
  );
};

export default Details;
