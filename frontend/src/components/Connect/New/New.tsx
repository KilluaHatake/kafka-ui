import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import useAppParams from 'lib/hooks/useAppParams';
import { Controller, FormProvider, useForm } from 'react-hook-form';
import { ErrorMessage } from '@hookform/error-message';
import { yupResolver } from '@hookform/resolvers/yup';
import {
  clusterConnectConnectorPath,
  clusterConnectorsPath,
  ClusterNameRoute,
} from 'lib/paths';
import { showAlert } from 'lib/errorHandling';
import { handleApprovalRedirect } from 'lib/hooks/api/approvals';
import yup from 'lib/yupExtended';
import Editor from 'components/common/Editor/Editor';
import Select from 'components/common/Select/Select';
import { FormError } from 'components/common/Input/Input.styled';
import Input from 'components/common/Input/Input';
import { Button } from 'components/common/Button/Button';
import Heading from 'components/common/heading/Heading.styled';
import {
  useConnects,
  useConnectorPlugins,
  useValidateConnectorPluginConfig,
  useCreateConnector,
} from 'lib/hooks/api/kafkaConnect';
import { Connect, SchemaType } from 'generated-sources';
import ResourcePageHeading from 'components/common/ResourcePageHeading/ResourcePageHeading';

import { DynamicForm, ConnectorPluginConfigItem } from './DynamicForm';
import * as S from './New.styled';

const extractSelectValue = (val: string | { value?: string }): string => {
  if (typeof val === 'object' && val !== null) {
    return val.value ?? '';
  }
  return val;
};

const getPluginClassName = (plugin: object): string => {
  const found = Object.entries(plugin).find(
    ([key]) => key === '_class' || key === 'class'
  )?.[1];
  return typeof found === 'string' ? found : '';
};

const validationSchema = yup.object().shape({
  name: yup.string().required(),
  config: yup.string().required().isJsonObject(),
});

interface FormValues {
  connectName: Connect['name'];
  name: string;
  config: string;
}

const New: React.FC = () => {
  const { clusterName } = useAppParams<ClusterNameRoute>();
  const navigate = useNavigate();

  const { data: connects = [] } = useConnects(clusterName);
  const mutation = useCreateConnector(clusterName);
  const validateMutation = useValidateConnectorPluginConfig(clusterName);

  const [selectedConnect, setSelectedConnect] = useState<string>('');
  const [selectedPlugin, setSelectedPlugin] = useState<string>('');
  const [pluginConfigs, setPluginConfigs] = useState<
    ConnectorPluginConfigItem[]
  >([]);
  const [formConfigValues, setFormConfigValues] = useState<
    Record<string, string | number | boolean>
  >({});
  const [viewMode, setViewMode] = useState<'form' | 'json'>('form');

  const methods = useForm<FormValues>({
    mode: 'all',
    resolver: yupResolver(validationSchema),
    defaultValues: {
      connectName: '',
      name: '',
      config: '',
    },
  });

  const {
    handleSubmit,
    control,
    formState: { isDirty, isSubmitting, isValid, errors },
    getValues,
    setValue,
  } = methods;

  useEffect(() => {
    if (connects && connects.length > 0 && !selectedConnect) {
      const initialConnect = connects[0].name;
      setSelectedConnect(initialConnect);
      setValue('connectName', initialConnect);
    }
  }, [connects, selectedConnect, setValue]);

  const { data: plugins = [], isLoading: isPluginsLoading } =
    useConnectorPlugins(clusterName, selectedConnect);

  const handleConnectChange = (newConnect: string) => {
    setSelectedConnect(newConnect);
    setValue('connectName', newConnect);
    setSelectedPlugin('');
    setPluginConfigs([]);
    setFormConfigValues({});
    setValue('config', '');
  };

  const handlePluginChange = async (pluginClass: string) => {
    setSelectedPlugin(pluginClass);
    try {
      const initialBody = { 'connector.class': pluginClass };
      const validationResponse = await validateMutation.mutateAsync({
        connectName: selectedConnect,
        pluginName: pluginClass,
        requestBody: initialBody,
      });

      if (validationResponse && validationResponse.configs) {
        setPluginConfigs(
          validationResponse.configs as ConnectorPluginConfigItem[]
        );

        const initialValues: Record<string, string | number | boolean> = {
          'connector.class': pluginClass,
        };

        validationResponse.configs.forEach((cfg) => {
          const defaultVal =
            cfg.definition?.defaultValue !== undefined
              ? cfg.definition.defaultValue
              : cfg.value?.value;
          if (
            cfg.definition?.name &&
            cfg.definition.name !== 'name' &&
            cfg.definition.name !== 'connector.class' &&
            defaultVal !== undefined &&
            defaultVal !== null &&
            defaultVal !== ''
          ) {
            initialValues[cfg.definition.name] = defaultVal;
          }
        });

        try {
          const existingRaw = getValues().config;
          if (existingRaw && existingRaw.trim()) {
            const existingParsed = JSON.parse(existingRaw);
            if (typeof existingParsed === 'object' && existingParsed !== null) {
              Object.assign(initialValues, existingParsed);
              initialValues['connector.class'] = pluginClass;
            }
          }
        } catch {
          // ignore invalid JSON
        }

        if (getValues().name && !initialValues.name) {
          initialValues.name = getValues().name;
        }

        setFormConfigValues(initialValues);
        setValue('config', JSON.stringify(initialValues, null, 2), {
          shouldDirty: true,
          shouldValidate: true,
        });
        setViewMode('form');
      }
    } catch {
      const fallbackConfig: Record<string, string | number | boolean> = {
        'connector.class': pluginClass,
      };
      if (getValues().name) {
        fallbackConfig.name = getValues().name;
      }
      setFormConfigValues(fallbackConfig);
      setValue('config', JSON.stringify(fallbackConfig, null, 2), {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
  };

  const handleFormFieldChange = (
    key: string,
    value: string | number | boolean
  ) => {
    const updatedValues = {
      ...formConfigValues,
      [key]: value,
    };
    setFormConfigValues(updatedValues);
    setValue('config', JSON.stringify(updatedValues, null, 2), {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  const handleSwitchMode = (mode: 'form' | 'json') => {
    if (mode === 'form') {
      try {
        const rawJson = getValues().config;
        if (rawJson && rawJson.trim()) {
          const parsed = JSON.parse(rawJson);
          if (typeof parsed === 'object' && parsed !== null) {
            if (parsed.name && typeof parsed.name === 'string') {
              setValue('name', parsed.name, {
                shouldDirty: true,
                shouldValidate: true,
              });
            }
            if (
              parsed['connector.class'] &&
              typeof parsed['connector.class'] === 'string'
            ) {
              setSelectedPlugin(parsed['connector.class']);
            }
            setFormConfigValues(parsed);
          }
        }
      } catch {
        showAlert('warning', {
          title: 'Invalid JSON',
          message:
            'Unable to parse raw JSON. Please fix JSON syntax errors before switching to Form Builder.',
        });
        return;
      }
    } else if (mode === 'json') {
      const currentName = getValues().name;
      const jsonConfig: Record<string, unknown> = {
        ...(currentName ? { name: currentName } : {}),
        ...(selectedPlugin ? { 'connector.class': selectedPlugin } : {}),
        ...formConfigValues,
      };

      setValue('config', JSON.stringify(jsonConfig, null, 2), {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
    setViewMode(mode);
  };

  const onSubmit = async (values: FormValues) => {
    try {
      const rawConfig = values.config?.trim() || '';
      let baseConfig: Record<string, string | number | boolean> = {};
      if (viewMode === 'form' && Object.keys(formConfigValues).length > 0) {
        baseConfig = formConfigValues;
      } else if (rawConfig) {
        baseConfig = JSON.parse(rawConfig);
      }

      const connectorClass =
        baseConfig['connector.class'] || selectedPlugin || undefined;

      const connectorName = values.name || (baseConfig.name as string) || '';

      const finalConfig = {
        ...baseConfig,
        ...(connectorClass ? { 'connector.class': connectorClass } : {}),
      };

      const connector = await mutation.createResource({
        connectName: values.connectName || selectedConnect,
        newConnector: {
          name: connectorName,
          config: finalConfig,
        },
      });

      if (
        handleApprovalRedirect(
          connector,
          clusterName,
          navigate,
          'Connector creation request submitted to approval queue.'
        )
      ) {
        return;
      }

      if (
        connector &&
        'connect' in connector &&
        connector.connect &&
        connector.name
      ) {
        navigate(
          clusterConnectConnectorPath(
            clusterName,
            connector.connect,
            connector.name
          )
        );
      }
    } catch (e: unknown) {
      handleApprovalRedirect(
        e,
        clusterName,
        navigate,
        'Connector creation request submitted to approval queue.'
      );
    }
  };

  const connectOptions = connects.map(({ name: connectName }) => ({
    value: connectName,
    label: connectName,
  }));

  const pluginOptions = plugins.map((plugin) => {
    const className = getPluginClassName(plugin);
    return {
      value: className,
      label: className,
    };
  });

  return (
    <FormProvider {...methods}>
      <ResourcePageHeading
        text="Create new connector"
        backTo={clusterConnectorsPath(clusterName)}
        backText="Connectors"
      />
      <S.NewConnectFormStyled
        onSubmit={handleSubmit(onSubmit)}
        aria-label="Create connect form"
      >
        <S.Filed $hidden={connects?.length <= 1}>
          <Heading level={3}>Connect *</Heading>
          <Select<string | { value?: string }>
            selectSize="M"
            name="connectName"
            disabled={isSubmitting}
            onChange={(val) => handleConnectChange(extractSelectValue(val))}
            value={selectedConnect}
            minWidth="100%"
            options={connectOptions}
          />
          <FormError>
            <ErrorMessage errors={errors} name="connectName" />
          </FormError>
        </S.Filed>

        <div>
          <Heading level={3}>Connector Plugin *</Heading>
          <Select<string | { value?: string }>
            selectSize="M"
            name="pluginName"
            searchable
            searchPlaceholder="Search connector plugins..."
            disabled={
              isSubmitting || isPluginsLoading || pluginOptions.length === 0
            }
            placeholder={
              isPluginsLoading
                ? 'Loading plugins...'
                : 'Select connector plugin'
            }
            onChange={(val) => handlePluginChange(extractSelectValue(val))}
            value={selectedPlugin}
            minWidth="100%"
            options={pluginOptions}
          />
        </div>

        <div>
          <Heading level={3}>Name *</Heading>
          <Input
            inputSize="M"
            placeholder="Connector Name"
            name="name"
            autoFocus
            autoComplete="off"
            disabled={isSubmitting}
          />
          <FormError>
            <ErrorMessage errors={errors} name="name" />
          </FormError>
        </div>

        <div>
          <S.ModeSwitcherWrapper>
            <Heading level={3}>Configuration</Heading>
            <S.ModeButtonGroup>
              <S.ModeButton
                type="button"
                $active={viewMode === 'form'}
                onClick={() => handleSwitchMode('form')}
              >
                Form Builder
              </S.ModeButton>
              <S.ModeButton
                type="button"
                $active={viewMode === 'json'}
                onClick={() => handleSwitchMode('json')}
              >
                Raw JSON
              </S.ModeButton>
            </S.ModeButtonGroup>
          </S.ModeSwitcherWrapper>

          {viewMode === 'form' && pluginConfigs.length > 0 ? (
            <DynamicForm
              configs={pluginConfigs}
              values={formConfigValues}
              onChange={handleFormFieldChange}
              disabled={isSubmitting}
            />
          ) : (
            <Controller
              control={control}
              name="config"
              render={({ field }) => (
                <Editor
                  {...field}
                  schemaType={SchemaType.JSON}
                  readOnly={isSubmitting}
                  ref={null}
                />
              )}
            />
          )}

          <FormError>
            <ErrorMessage errors={errors} name="config" />
          </FormError>
        </div>

        <Button
          buttonSize="M"
          buttonType="primary"
          type="submit"
          disabled={!isValid || isSubmitting || !isDirty}
        >
          Submit
        </Button>
      </S.NewConnectFormStyled>
    </FormProvider>
  );
};

export default New;
