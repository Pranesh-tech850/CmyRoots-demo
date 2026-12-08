import React from "react";
import { BaseEdge } from "@xyflow/react";

const FamilyEdge = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  style,
  data,
}) => {
  const lane = data?.lane ?? 0.5;

  const middleY =
    sourceY + (targetY - sourceY) * lane;

  const edgePath = `
    M ${sourceX} ${sourceY}
    L ${sourceX} ${middleY}
    L ${targetX} ${middleY}
    L ${targetX} ${targetY}
  `;

  return (
    <BaseEdge
      id={id}
      path={edgePath}
      style={{
        ...style,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      }}
    />
  );
};

export default FamilyEdge;