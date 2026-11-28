import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ConsumerGroupDetails,
  ConsumerGroupOffsetsReset,
  ConsumerGroupOffsetsResetType,
} from 'generated-sources';
import { ClusterGroupParam } from 'lib/paths';
import {
  Controller,
  FormProvider,
  useFieldArray,
  useForm,
} from 'react-hook-form';
import { MultiSelect, Option } from 'react-multi-select-component';
import 'react-datepicker/dist/react-datepicker.css';
import { ErrorMessage } from '@hookform/error-message';
import { InputLabel } from 'components/common/Input/InputLabel.styled';
import { Button } from 'components/common/Button/Button';
import Input from 'components/common/Input/Input';
import { FormError } from 'components/common/Input/Input.styled';
import useAppParams from 'lib/hooks/useAppParams';
import {
  OffsetsResetPreview,
  usePreviewConsumerGroupOffsetsResetMutation,
  useResetConsumerGroupOffsetsMutation,
} from 'lib/hooks/api/consumers';
import { FlexFieldset, StyledForm } from 'components/common/Form/Form.styled';
import ControlledSelect from 'components/common/Select/ControlledSelect';
import { useTimezone } from 'lib/hooks/useTimezones';
import { Table } from 'components/common/table/Table/Table.styled';
import TableHeaderCell from 'components/common/table/TableHeaderCell/TableHeaderCell';
import { showServerError } from 'lib/errorHandling';

import * as S from './ResetOffsets.styled';

interface FormProps {
  defaultValues: ConsumerGroupOffsetsReset;
  topics: string[];
  partitions: ConsumerGroupDetails['partitions'];
}

const formatDelta = (delta: number): string => {
  if (delta > 0) {
    return `Skip ${delta} ${delta === 1 ? 'message' : 'messages'} (+${delta})`;
  }
  if (delta < 0) {
    const count = Math.abs(delta);
    return `Reprocess ${count} ${count === 1 ? 'message' : 'messages'} (${delta})`;
  }
  return 'No change (0)';
};

const summarizePreviewImpact = (preview: OffsetsResetPreview) => {
  const skipped = preview.partitions.reduce(
    (sum, p) => sum + (p.deltaMessages > 0 ? p.deltaMessages : 0),
    0
  );
  const reprocessed = preview.partitions.reduce(
    (sum, p) => sum + (p.deltaMessages < 0 ? Math.abs(p.deltaMessages) : 0),
    0
  );

  if (skipped === 0 && reprocessed === 0) {
    return {
      headline: '0 messages affected (no offset changes)',
      explanation:
        'New offsets already match the current committed offsets — nothing will change.',
      netDirection: 0,
    };
  }
  if (skipped > 0 && reprocessed === 0) {
    const unit = skipped === 1 ? 'message' : 'messages';
    return {
      headline: `Skipping ${skipped.toLocaleString()} unread ${unit}`,
      explanation: `Moving offsets forward will skip ${skipped.toLocaleString()} unread ${unit} — consumers will not process them.`,
      netDirection: 1,
    };
  }
  if (reprocessed > 0 && skipped === 0) {
    const unit = reprocessed === 1 ? 'message' : 'messages';
    return {
      headline: `Reprocessing ${reprocessed.toLocaleString()} ${unit}`,
      explanation: `Moving offsets backward will reprocess ${reprocessed.toLocaleString()} earlier ${unit} when consumers resume.`,
      netDirection: -1,
    };
  }
  return {
    headline: `${skipped.toLocaleString()} skipped, ${reprocessed.toLocaleString()} reprocessed`,
    explanation:
      'Some partitions move forward (skip unread messages) and others move backward (reprocess earlier messages).',
    netDirection: preview.totalDeltaMessages,
  };
};

const resetTypeOptions = Object.values(ConsumerGroupOffsetsResetType).map(
  (value) => ({ value, label: value })
);

const Form: React.FC<FormProps> = ({ defaultValues, partitions, topics }) => {
  const navigate = useNavigate();
  const { getDateInCurrentTimezone } = useTimezone();
  const routerParams = useAppParams<ClusterGroupParam>();
  const reset = useResetConsumerGroupOffsetsMutation(routerParams);
  const previewMutation =
    usePreviewConsumerGroupOffsetsResetMutation(routerParams);
  const [preview, setPreview] = React.useState<OffsetsResetPreview | null>(
    null
  );
  const topicOptions = React.useMemo(
    () => topics.map((value) => ({ value, label: value })),
    [topics]
  );
  const methods = useForm<ConsumerGroupOffsetsReset>({
    mode: 'onChange',
    defaultValues,
  });

  const {
    handleSubmit,
    setValue,
    watch,
    control,
    formState: { errors },
  } = methods;
  const { fields } = useFieldArray({
    control,
    name: 'partitionsOffsets',
  });

  const resetTypeValue = watch('resetType');
  const topicValue = watch('topic');
  const offsetsValue = watch('partitionsOffsets');
  const partitionsValue = watch('partitions') || [];

  const partitionOptions =
    partitions
      ?.filter((p) => p.topic === topicValue)
      .map((p) => ({
        label: `Partition #${p.partition.toString()}`,
        value: p.partition,
      })) || [];

  const onSelectedPartitionsChange = (selected: Option[]) => {
    setValue(
      'partitions',
      selected.map(({ value }) => value)
    );

    setValue(
      'partitionsOffsets',
      selected.map(({ value }) => {
        const currentOffset = offsetsValue?.find(
          ({ partition }) => partition === value
        );
        return { offset: currentOffset?.offset, partition: value };
      })
    );
  };

  const prevTopicRef = React.useRef(topicValue);

  React.useEffect(() => {
    if (prevTopicRef.current !== topicValue) {
      prevTopicRef.current = topicValue;
      onSelectedPartitionsChange([]);
      setPreview(null);
    }
  }, [topicValue]);

  React.useEffect(() => {
    setPreview(null);
  }, [resetTypeValue]);

  const onPreview = async () => {
    try {
      const formValues = methods.getValues();
      const result = await previewMutation.mutateAsync(formValues);
      setPreview(result);
    } catch (err) {
      showServerError(err);
    }
  };

  const onSubmit = async (data: ConsumerGroupOffsetsReset) => {
    await reset.mutateAsync(data);
    navigate(-1);
  };

  return (
    <FormProvider {...methods}>
      <StyledForm onSubmit={handleSubmit(onSubmit)}>
        <FlexFieldset>
          <ControlledSelect
            name="topic"
            label="Topic"
            placeholder="Select Topic"
            options={topicOptions}
          />
          <ControlledSelect
            name="resetType"
            label="Reset Type"
            placeholder="Select Reset Type"
            options={resetTypeOptions}
          />
          <div>
            <InputLabel>Partitions</InputLabel>
            <MultiSelect
              options={partitionOptions}
              value={partitionsValue.map((p) => ({
                value: p,
                label: String(p),
              }))}
              onChange={onSelectedPartitionsChange}
              labelledBy="Select partitions"
            />
          </div>
          {resetTypeValue === ConsumerGroupOffsetsResetType.TIMESTAMP &&
            partitionsValue.length > 0 && (
              <div>
                <InputLabel>Timestamp</InputLabel>
                <Controller
                  control={control}
                  name="resetToTimestamp"
                  rules={{
                    required: 'Timestamp is required',
                  }}
                  render={({ field: { onChange, onBlur, value, ref } }) => (
                    <S.DatePickerInput
                      ref={ref}
                      showTimeInput
                      timeInputLabel="Time:"
                      dateFormat="MMMM d, yyyy h:mm aa"
                      selected={getDateInCurrentTimezone(
                        new Date(value as number)
                      )}
                      onChange={(selectedDate: Date | null) => {
                        onChange(selectedDate?.getTime());
                      }}
                      onBlur={onBlur}
                    />
                  )}
                />
                <ErrorMessage
                  errors={errors}
                  name="resetToTimestamp"
                  render={({ message }) => <FormError>{message}</FormError>}
                />
              </div>
            )}

          {resetTypeValue === ConsumerGroupOffsetsResetType.OFFSET &&
            partitionsValue.length > 0 && (
              <S.OffsetsWrapper>
                {fields.map((field, index) => (
                  <Input
                    key={field.id}
                    label={`Partition #${field.partition} Offset`}
                    type="number"
                    name={`partitionsOffsets.${index}.offset` as const}
                    hookFormOptions={{
                      shouldUnregister: true,
                      required: 'Offset is required',
                      min: {
                        value: 0,
                        message: 'must be greater than or equal to 0',
                      },
                    }}
                    withError
                  />
                ))}
              </S.OffsetsWrapper>
            )}
        </FlexFieldset>
        <S.ActionButtons>
          <Button
            buttonSize="M"
            buttonType="secondary"
            type="button"
            disabled={partitionsValue.length === 0 || previewMutation.isPending}
            onClick={onPreview}
          >
            {previewMutation.isPending ? 'Previewing...' : 'Preview Impact'}
          </Button>
          <Button
            buttonSize="M"
            buttonType="primary"
            type="submit"
            disabled={partitionsValue.length === 0}
          >
            Reset Offsets
          </Button>
        </S.ActionButtons>

        {preview &&
          (() => {
            const summary = summarizePreviewImpact(preview);
            return (
              <S.PreviewPanel data-testid="offsets-reset-preview">
                <S.PreviewHeader>
                  <div>
                    <strong>Dry-Run Impact ({preview.topic})</strong> — Group
                    State: <strong>{preview.groupState}</strong>
                    {preview.canResetDirectly
                      ? ' (Safe to reset — no active consumers)'
                      : ''}
                  </div>
                  <div>
                    <S.DeltaText $delta={summary.netDirection}>
                      {summary.headline}
                    </S.DeltaText>
                  </div>
                </S.PreviewHeader>
                <S.PreviewSummary>{summary.explanation}</S.PreviewSummary>
                {!preview.canResetDirectly && (
                  <S.WarningBanner>
                    Group is currently in {preview.groupState} state. Stop
                    consumers (EMPTY/DEAD) before applying reset.
                  </S.WarningBanner>
                )}
                <Table isFullwidth>
                  <thead>
                    <tr>
                      <TableHeaderCell title="Partition" />
                      <TableHeaderCell title="Current Offset" />
                      <TableHeaderCell title="New Offset" />
                      <TableHeaderCell title="Partition Range (Min – Max)" />
                      <TableHeaderCell title="Impact" />
                    </tr>
                  </thead>
                  <tbody>
                    {preview.partitions.map((row) => (
                      <tr key={row.partition}>
                        <td>{row.partition}</td>
                        <td>{row.currentOffset ?? 'Uncommitted'}</td>
                        <td>{row.targetOffset}</td>
                        <td>
                          {row.earliestOffset} – {row.latestOffset}
                        </td>
                        <td>
                          <S.DeltaText $delta={row.deltaMessages}>
                            {formatDelta(row.deltaMessages)}
                          </S.DeltaText>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </S.PreviewPanel>
            );
          })()}
      </StyledForm>
    </FormProvider>
  );
};

export default Form;
