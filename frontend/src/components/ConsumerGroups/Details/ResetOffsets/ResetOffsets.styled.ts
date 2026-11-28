import styled from 'styled-components';
import DatePicker from 'react-datepicker';

export const OffsetsWrapper = styled.div`
  display: flex;
  width: 100%;
  flex-wrap: wrap;
  gap: 16px;
`;

export const DatePickerInput = styled(DatePicker)`
  height: 40px;
  border: 1px ${({ theme }) => theme.select.borderColor.normal} solid;
  border-radius: 4px;
  font-size: 14px;
  width: 270px;
  padding-left: 12px;
  background-color: ${({ theme }) => theme.input.backgroundColor.normal};
  color: ${({ theme }) => theme.input.color.normal};
  &::placeholder {
    color: ${({ theme }) => theme.input.color.normal};
  }
  &:hover {
    cursor: pointer;
  }
  &:focus {
    outline: none;
  }
`;

export const ActionButtons = styled.div`
  display: flex;
  gap: 12px;
  align-items: center;
  margin-top: 8px;
`;

export const PreviewPanel = styled.div`
  margin-top: 16px;
  padding: 16px;
  border-radius: 6px;
  border: 1px solid ${({ theme }) => theme.layout.stuffBorderColor};
  background-color: ${({ theme }) => theme.table.tr.backgroundColor.normal};
  color: ${({ theme }) => theme.table.td.color.normal};
`;

export const PreviewHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 13px;
`;

export const PreviewSummary = styled.p`
  margin: 0 0 12px;
  font-size: 12px;
  color: ${({ theme }) => theme.table.th.color.normal};
`;

export const WarningBanner = styled.div`
  margin-bottom: 12px;
  padding: 8px 12px;
  border-radius: 4px;
  font-size: 13px;
  border: 1px solid ${({ theme }) => theme.alert.color.warning};
  color: ${({ theme }) => theme.alert.color.warning};
`;

export const DeltaText = styled.span<{ $delta: number }>`
  font-weight: 600;
  color: ${({ $delta, theme }) => {
    if ($delta < 0) return theme.lag.down;
    if ($delta > 0) return theme.lag.up;
    return theme.lag.same;
  }};
`;
