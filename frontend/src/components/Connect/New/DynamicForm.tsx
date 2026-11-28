import React, { useState } from 'react';
import * as InputStyled from 'components/common/Input/Input.styled';
import { FormError } from 'components/common/Input/Input.styled';
import Switch from 'components/common/Switch/Switch';
import Select from 'components/common/Select/Select';
import Tooltip from 'components/common/Tooltip/Tooltip';

import * as S from './New.styled';

export interface ConnectorPluginConfigDefinition {
  name?: string;
  type?: string;
  required?: boolean;
  defaultValue?: string;
  importance?: string;
  documentation?: string;
  group?: string;
  width?: string;
  displayName?: string;
}

export interface ConnectorPluginConfigValue {
  name?: string;
  value?: string;
  recommendedValues?: string[];
  errors?: string[];
  visible?: boolean;
}

export interface ConnectorPluginConfigItem {
  definition?: ConnectorPluginConfigDefinition;
  value?: ConnectorPluginConfigValue;
}

interface DynamicFormProps {
  configs: ConnectorPluginConfigItem[];
  values: Record<string, string | number | boolean>;
  onChange: (key: string, value: string | number | boolean) => void;
  disabled?: boolean;
}

const isBooleanTrue = (val: string | number | boolean): boolean =>
  val === true || String(val).trim().toLowerCase() === 'true';

const extractSelectValue = (opt: string | { value?: string }): string => {
  if (typeof opt === 'object' && opt !== null) {
    return opt.value ?? '';
  }
  return opt;
};

export const DynamicForm: React.FC<DynamicFormProps> = ({
  configs,
  values,
  onChange,
  disabled = false,
}) => {
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});

  const toggleSecret = (key: string) => {
    setShowSecrets((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // Filter out 'name' and 'connector.class' because New.tsx has dedicated top-level inputs for them
  const filteredConfigs = React.useMemo(() => {
    return configs.filter(
      (item) =>
        item.definition?.name !== 'name' &&
        item.definition?.name !== 'connector.class'
    );
  }, [configs]);

  // Group configs by group name
  const groupedConfigs = React.useMemo(() => {
    const groups: Record<string, ConnectorPluginConfigItem[]> = {};

    filteredConfigs.forEach((item) => {
      const groupName = item.definition?.group || 'General Configuration';
      if (!groups[groupName]) {
        groups[groupName] = [];
      }
      groups[groupName].push(item);
    });

    return groups;
  }, [filteredConfigs]);

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    filteredConfigs.forEach((item) => {
      const groupName = item.definition?.group || 'General Configuration';
      initial[groupName] = true;
    });
    return initial;
  });

  const toggleGroup = (groupName: string) => {
    setOpenGroups((prev) => ({
      ...prev,
      [groupName]: !prev[groupName],
    }));
  };

  const renderFieldInput = (
    def: ConnectorPluginConfigDefinition,
    key: string,
    type: string,
    currentValue: string | number | boolean,
    recommended: string[]
  ) => {
    const isPassword =
      type === 'PASSWORD' ||
      key.toLowerCase().includes('password') ||
      key.toLowerCase().includes('secret');
    const stringValue =
      currentValue !== undefined && currentValue !== null
        ? String(currentValue)
        : '';

    if (isPassword) {
      return (
        <S.PasswordWrapper>
          <InputStyled.Input
            inputSize="M"
            search={false}
            type={showSecrets[key] ? 'text' : 'password'}
            name={key}
            autoComplete="new-password"
            placeholder={
              def.defaultValue
                ? `Default: ${def.defaultValue}`
                : 'Enter password / secret'
            }
            value={stringValue}
            disabled={disabled}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              onChange(key, e.target.value)
            }
          />
          <S.PasswordToggleBtn
            type="button"
            aria-label={showSecrets[key] ? 'Hide password' : 'Show password'}
            onClick={() => toggleSecret(key)}
          >
            {showSecrets[key] ? 'Hide' : 'Show'}
          </S.PasswordToggleBtn>
        </S.PasswordWrapper>
      );
    }

    if (type === 'BOOLEAN') {
      const checked = isBooleanTrue(currentValue);
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Switch
            name={key}
            checked={checked}
            onChange={() => onChange(key, !checked)}
          />
          <S.ToggleText $checked={checked}>
            {checked ? 'true' : 'false'}
          </S.ToggleText>
        </div>
      );
    }

    if (
      type === 'INT' ||
      type === 'LONG' ||
      type === 'SHORT' ||
      type === 'DOUBLE'
    ) {
      return (
        <InputStyled.Input
          inputSize="M"
          search={false}
          type="number"
          step={type === 'DOUBLE' ? 'any' : '1'}
          name={key}
          placeholder={
            def.defaultValue ? `Default: ${def.defaultValue}` : undefined
          }
          value={stringValue}
          disabled={disabled}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            const val = e.target.value;
            if (val === '') {
              onChange(key, '');
              return;
            }
            const num = Number(val);
            onChange(key, Number.isNaN(num) ? val : num);
          }}
        />
      );
    }

    if (type === 'LIST') {
      return (
        <InputStyled.Input
          inputSize="M"
          search={false}
          type="text"
          name={key}
          placeholder={
            def.defaultValue
              ? `Default: ${def.defaultValue}`
              : 'Comma-separated values (e.g. val1, val2)'
          }
          value={stringValue}
          disabled={disabled}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            onChange(key, e.target.value)
          }
        />
      );
    }

    if (recommended.length > 0) {
      return (
        <Select<string | { value?: string }>
          selectSize="M"
          name={key}
          disabled={disabled}
          value={stringValue}
          options={recommended.map((v) => ({
            value: String(v),
            label: String(v),
          }))}
          onChange={(opt) => onChange(key, extractSelectValue(opt))}
        />
      );
    }

    return (
      <InputStyled.Input
        inputSize="M"
        search={false}
        type="text"
        name={key}
        placeholder={
          def.defaultValue ? `Default: ${def.defaultValue}` : undefined
        }
        value={stringValue}
        disabled={disabled}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
          onChange(key, e.target.value)
        }
      />
    );
  };

  const renderField = (item: ConnectorPluginConfigItem) => {
    const def = item.definition;
    if (
      !def ||
      !def.name ||
      def.name === 'name' ||
      def.name === 'connector.class'
    ) {
      return null;
    }

    const key = def.name;
    const type = def.type?.toUpperCase() || 'STRING';
    const currentValue =
      values[key] !== undefined ? values[key] : (def.defaultValue ?? '');
    const errors = item.value?.errors;
    const recommended = item.value?.recommendedValues || [];

    return (
      <S.FieldWrapper key={key}>
        <S.LabelRow>
          <span>{def.displayName || def.name}</span>
          {def.required && <S.RequiredMark>*</S.RequiredMark>}
          {def.documentation && (
            <Tooltip
              content={def.documentation}
              value={<S.InfoBadge>?</S.InfoBadge>}
            />
          )}
        </S.LabelRow>

        {renderFieldInput(def, key, type, currentValue, recommended)}

        {def.documentation && !def.displayName && (
          <S.HelperText>{def.documentation}</S.HelperText>
        )}

        {errors && errors.length > 0 && (
          <FormError>
            {errors.map((err) => (
              <div key={err}>{err}</div>
            ))}
          </FormError>
        )}
      </S.FieldWrapper>
    );
  };

  return (
    <div>
      {Object.entries(groupedConfigs).map(([groupName, items]) => {
        const isOpen = openGroups[groupName] !== false;
        return (
          <S.GroupCard key={groupName}>
            <S.GroupHeader onClick={() => toggleGroup(groupName)}>
              <span>
                {groupName} ({items.length})
              </span>
              <span>{isOpen ? '▲' : '▼'}</span>
            </S.GroupHeader>
            {isOpen && (
              <S.GroupContent>{items.map(renderField)}</S.GroupContent>
            )}
          </S.GroupCard>
        );
      })}
    </div>
  );
};

export default DynamicForm;
