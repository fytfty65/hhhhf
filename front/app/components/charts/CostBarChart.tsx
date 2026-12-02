"use client";

import { parseCostNumber, type RadarThemeMode } from "../../lib/radarTheme";
import styles from "../TripOverview.module.css";

export interface CostBarNode {
  name: string;
  cost: string;
  index?: number;
}
interface CostBarChartProps {
  mode: RadarThemeMode;
  nodes: CostBarNode[];
  maxNodeCost: number;
  onSelectNode: (name: string, index?: number) => void;
}

export default function CostBarChart({
  nodes,
  maxNodeCost,
  onSelectNode,
}: CostBarChartProps) {
  if (!nodes.length)
    return <p className={styles.empty}>补充节点价格后，可在这里比较花费。</p>;
  return (
    <ol className={styles.ranking} aria-label="节点成本分布">
      {nodes.map((node, index) => (
        <li key={node.index ?? index}>
          <button
            onClick={() => onSelectNode(node.name, node.index)}
            aria-label={"查看" + node.name + "，" + node.cost}
          >
            <span className={styles.rank}>
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className={styles.rankName}>{node.name}</span>
            <span className={styles.rankTrack}>
              <i
                style={{
                  width:
                    Math.min(
                      100,
                      (parseCostNumber(node.cost) / Math.max(1, maxNodeCost)) *
                        100,
                    ) + "%",
                  opacity: [1, 0.65, 0.4][Math.min(index, 2)],
                }}
              />
            </span>
            <span className={styles.rankCost}>{node.cost}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
