import styled from 'styled-components';

export const Container = styled.div`
  padding: 0 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  color: ${({ theme }) => theme.default.color.normal};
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
  background-color: ${({ theme }) => theme.topology.canvasBackground};
  color: ${({ theme }) => theme.default.color.normal};
  overflow: auto;
  min-height: 460px;
  max-height: 74vh;
  padding: 12px;
`;

export const NodeGroup = styled.g`
  cursor: pointer;
  outline: none;

  &:focus-visible rect:first-of-type {
    stroke: ${({ theme }) => theme.topology.nodeSelectedBorder};
    stroke-width: 2.5px;
  }
`;

export const InspectorCard = styled.div`
  border: 1px solid ${({ theme }) => theme.layout.stuffBorderColor};
  border-radius: 8px;
  background-color: ${({ theme }) => theme.topology.cardBackground};
  color: ${({ theme }) => theme.default.color.normal};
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
  color: ${({ theme }) => theme.default.color.normal};
`;

export const InspectorSectionLabel = styled.div`
  font-size: 12px;
  font-weight: 600;
  color: ${({ theme }) => theme.topology.nodeSubtitle};
`;

export const MetaRow = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid ${({ theme }) => theme.layout.stuffBorderColor};
  padding-bottom: 6px;
  color: ${({ theme }) => theme.default.color.normal};

  span {
    color: ${({ theme }) => theme.topology.nodeSubtitle};
  }
`;

export const TopicList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 220px;
  overflow-y: auto;
`;

export const TopicListItem = styled.button`
  text-align: left;
  padding: 6px 8px;
  border-radius: 4px;
  border: 1px solid ${({ theme }) => theme.layout.stuffBorderColor};
  background-color: ${({ theme }) => theme.topology.nodeBackground};
  color: ${({ theme }) => theme.default.color.normal};
  font-size: 12px;
  cursor: pointer;
  word-break: break-all;

  &:hover {
    background-color: ${({ theme }) => theme.topology.nodeHoverBackground};
  }

  &:focus-visible {
    outline: 2px solid ${({ theme }) => theme.topology.nodeSelectedBorder};
    outline-offset: 1px;
  }
`;

export const Legend = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  font-size: 12px;
  color: ${({ theme }) => theme.default.color.normal};
`;

export const LegendItem = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
`;

export const Banner = styled.div`
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 13px;
  background-color: ${({ theme }) => theme.alertBadge.background};
  border: 1px solid ${({ theme }) => theme.alertBadge.icon.color};
  color: ${({ theme }) => theme.alertBadge.content.color};
`;
