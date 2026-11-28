import styled from 'styled-components';

export const FooterActions = styled.div`
  display: flex;
  justify-content: flex-end;
  gap: 8px;
`;

export const FormStack = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
`;

export const CheckboxLabel = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
  color: ${({ theme }) => theme.default.color.normal};
`;

export const PayloadTextarea = styled.textarea`
  width: 100%;
  margin-top: 6px;
  font-family: monospace;
  font-size: 12px;
  padding: 8px;
  border-radius: 4px;
  box-sizing: border-box;
  border: 1px solid ${({ theme }) => theme.input.borderColor.normal};
  background-color: ${({ theme }) => theme.input.backgroundColor.normal};
  color: ${({ theme }) => theme.input.color.normal};

  &:focus {
    outline: none;
    border-color: ${({ theme }) => theme.input.borderColor.focus};
  }
`;

export const SummaryLine = styled.div`
  font-size: 13px;
  margin-bottom: 8px;
  color: ${({ theme }) => theme.default.color.normal};
`;

export const PreviewValueCell = styled.td`
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;
