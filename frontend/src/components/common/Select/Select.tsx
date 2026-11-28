import React, { useState, useRef, useEffect, useMemo } from 'react';
import useClickOutside from 'lib/hooks/useClickOutside';
import DropdownArrowIcon from 'components/common/Icons/DropdownArrowIcon';

import * as S from './Select.styled';

export interface SelectProps<T> {
  options?: SelectOption<T>[];
  id?: string;
  name?: string;
  selectSize?: 'M' | 'L';
  minWidth?: string;
  value?: T;
  defaultValue?: T;
  placeholder?: string;
  disabled?: boolean;
  onChange?: (option: T) => void;
  isThemeMode?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  formatSelectedOption?: (option: SelectOption<T>) => string;
}

export interface SelectOption<T> {
  label: string | number | React.ReactElement;
  value: T;
  disabled?: boolean;
}

const getOptionSearchText = <T,>(option: SelectOption<T>): string => {
  if (typeof option.label === 'string' || typeof option.label === 'number') {
    return String(option.label);
  }
  return String(option.value);
};

const scoreTokenMatch = (
  text: string,
  lowerText: string,
  token: string
): number | null => {
  const exactIdx = lowerText.indexOf(token);
  if (exactIdx !== -1) {
    const simpleNameStart = lowerText.lastIndexOf('.') + 1;
    const atBoundary =
      exactIdx === 0 ||
      exactIdx === simpleNameStart ||
      '.-_ '.includes(lowerText[exactIdx - 1]);
    return 1000 + (atBoundary ? 300 : 0) - exactIdx;
  }

  let qi = 0;
  let score = 0;
  let prevMatchIdx = -2;
  for (let ti = 0; ti < lowerText.length && qi < token.length; ti += 1) {
    if (lowerText[ti] === token[qi]) {
      if (ti === prevMatchIdx + 1) {
        score += 15;
      } else {
        const ch = text[ti];
        const prev = ti > 0 ? text[ti - 1] : '';
        const isBoundary =
          ti === 0 ||
          '.-_ '.includes(prev) ||
          (ch >= 'A' && ch <= 'Z' && prev >= 'a' && prev <= 'z');
        score += isBoundary ? 20 : 2;
      }
      prevMatchIdx = ti;
      qi += 1;
    }
  }
  return qi === token.length ? score : null;
};

export const fuzzyMatchScore = (text: string, query: string): number | null => {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return 0;
  }
  const lowerText = text.toLowerCase();
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  let total = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const tokenScore = scoreTokenMatch(text, lowerText, tokens[i]);
    if (tokenScore === null) {
      return null;
    }
    total += tokenScore;
  }
  return total;
};

// Use the generic type T for forwardRef
const Select = <T extends object>(
  {
    options = [],
    value,
    defaultValue,
    selectSize = 'L',
    placeholder = '',
    disabled = false,
    onChange,
    isThemeMode,
    searchable = false,
    searchPlaceholder = 'Search...',
    formatSelectedOption,
    ...props
  }: SelectProps<T>,
  ref?: React.Ref<HTMLUListElement>
) => {
  const [selectedOption, setSelectedOption] = useState(value);
  const [showOptions, setShowOptions] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setSelectedOption(value);
  }, [value]);

  useEffect(() => {
    if (!showOptions) {
      setSearchQuery('');
    }
  }, [showOptions]);

  const showOptionsHandler = () => {
    if (!disabled) setShowOptions(!showOptions);
  };

  const selectContainerRef = useRef(null);
  const clickOutsideHandler = () => setShowOptions(false);
  useClickOutside(selectContainerRef, clickOutsideHandler);

  const updateSelectedOption = (option: SelectOption<T>) => {
    if (!option.disabled) {
      setSelectedOption(option.value);

      if (onChange) {
        onChange(option.value);
      }

      setShowOptions(false);
      setSearchQuery('');
    }
  };

  const visibleOptions = useMemo(() => {
    if (!searchable || !searchQuery.trim()) {
      return options;
    }
    return options
      .map((option, index) => ({
        option,
        index,
        score: fuzzyMatchScore(getOptionSearchText(option), searchQuery),
      }))
      .filter(
        (
          entry
        ): entry is { option: SelectOption<T>; index: number; score: number } =>
          entry.score !== null
      )
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((entry) => entry.option);
  }, [options, searchable, searchQuery]);

  const displayedOption = options.find(
    (option) => option.value === (defaultValue || selectedOption)
  );

  let displayedOptionLabel: string | number | React.ReactElement = placeholder;
  if (displayedOption) {
    displayedOptionLabel = formatSelectedOption
      ? formatSelectedOption(displayedOption)
      : displayedOption.label;
  }

  return (
    <div ref={selectContainerRef}>
      <S.Select
        role="listbox"
        selectSize={selectSize}
        disabled={disabled}
        onClick={showOptionsHandler}
        onKeyDown={showOptionsHandler}
        isThemeMode={isThemeMode}
        ref={ref}
        tabIndex={0}
        {...props}
      >
        <S.SelectedOptionWrapper>
          <S.SelectedOption
            role="option"
            tabIndex={0}
            isThemeMode={isThemeMode}
          >
            {displayedOptionLabel}
          </S.SelectedOption>
        </S.SelectedOptionWrapper>
        {showOptions && (
          <S.OptionList $fullWidth={searchable}>
            {searchable && (
              <S.SearchWrapper
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                <S.SearchInput
                  type="text"
                  autoFocus
                  value={searchQuery}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                      setShowOptions(false);
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      const firstEnabled = visibleOptions.find(
                        (opt) => !opt.disabled
                      );
                      if (firstEnabled) {
                        updateSelectedOption(firstEnabled);
                      }
                    }
                  }}
                />
              </S.SearchWrapper>
            )}
            {visibleOptions.length === 0 ? (
              <S.EmptyOption onClick={(e) => e.stopPropagation()}>
                No matching options
              </S.EmptyOption>
            ) : (
              visibleOptions.map((option) => (
                <S.Option
                  value={option.value.toString()}
                  key={option.value.toString()}
                  disabled={option.disabled}
                  onClick={() => updateSelectedOption(option)}
                  tabIndex={0}
                  role="option"
                >
                  {option.label}
                </S.Option>
              ))
            )}
          </S.OptionList>
        )}
        <DropdownArrowIcon isOpen={showOptions} />
      </S.Select>
    </div>
  );
};

Select.displayName = 'Select';

export default React.forwardRef(Select) as <T>(
  props: SelectProps<T> & React.RefAttributes<HTMLUListElement>
) => React.ReactElement;
