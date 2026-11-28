import styled from 'styled-components';

export const Container = styled.div`
  padding: 0 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
`;

export const Toolbar = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
`;

export const FilterGroup = styled.label`
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: ${({ theme }) => theme.default.color.normal};
  cursor: pointer;
`;

export const Workspace = styled.div`
  display: grid;
  grid-template-columns: 1fr 320px;
  gap: 16px;
  align-items: start;

  @media (max-width: 1024px) {
    grid-template-columns: 1fr;
  }
`;

export const CanvasWrapper = styled.div`
  border: 1px solid ${({ theme }) => theme.layout.stuffBorderColor};
  border-radius: 8px;
  background-color: ${({ theme }) => theme.layout.mainBackgroundColor};
  overflow: auto;
  min-height: 460px;
  max-height: 70vh;
  padding: 12px;
`;

export const InspectorCard = styled.div`
  border: 1px solid ${({ theme }) => theme.layout.stuffBorderColor};
  border-radius: 8px;
  background-color: ${({ theme }) => theme.layout.mainBackgroundColor};
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
`;

export const InspectorTitle = styled.h3`
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  word-break: break-word;
`;

export const MetaRow = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid ${({ theme }) => theme.layout.stuffBorderColor};
  padding-bottom: 6px;
`;

export const Legend = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 12px;
  color: ${({ theme }) => theme.default.color.normal};
`;

export const Banner = styled.div`
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 13px;
  border: 1px solid ${({ theme }) => theme.alert.color.warning};
  color: ${({ theme }) => theme.alert.color.warning};
`;
