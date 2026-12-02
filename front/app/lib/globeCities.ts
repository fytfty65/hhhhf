import { CII_HIGH_THRESHOLD, CII_WARN_THRESHOLD } from "./radarTheme";

export const GLOBAL_CITIES: {
  name: string;
  lat: number;
  lng: number;
  region: string;
  regionGroup: string;
}[] = [
  {
    name: "北京",
    lat: 39.9,
    lng: 116.4,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "上海",
    lat: 31.23,
    lng: 121.47,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "东京",
    lat: 35.68,
    lng: 139.76,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "首尔",
    lat: 37.57,
    lng: 126.98,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "香港",
    lat: 22.32,
    lng: 114.17,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "台北",
    lat: 25.03,
    lng: 121.57,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "新加坡",
    lat: 1.35,
    lng: 103.82,
    region: "东南亚",
    regionGroup: "SE_ASIA",
  },
  {
    name: "曼谷",
    lat: 13.75,
    lng: 100.5,
    region: "东南亚",
    regionGroup: "SE_ASIA",
  },
  {
    name: "吉隆坡",
    lat: 3.14,
    lng: 101.69,
    region: "东南亚",
    regionGroup: "SE_ASIA",
  },
  {
    name: "雅加达",
    lat: -6.21,
    lng: 106.85,
    region: "东南亚",
    regionGroup: "SE_ASIA",
  },
  {
    name: "马尼拉",
    lat: 14.6,
    lng: 120.98,
    region: "东南亚",
    regionGroup: "SE_ASIA",
  },
  {
    name: "河内",
    lat: 21.03,
    lng: 105.85,
    region: "东南亚",
    regionGroup: "SE_ASIA",
  },
  {
    name: "孟买",
    lat: 19.08,
    lng: 72.88,
    region: "南亚",
    regionGroup: "SOUTH_ASIA",
  },
  {
    name: "新德里",
    lat: 28.61,
    lng: 77.23,
    region: "南亚",
    regionGroup: "SOUTH_ASIA",
  },
  {
    name: "迪拜",
    lat: 25.2,
    lng: 55.27,
    region: "中东",
    regionGroup: "MIDDLE_EAST",
  },
  {
    name: "利雅得",
    lat: 24.71,
    lng: 46.68,
    region: "中东",
    regionGroup: "MIDDLE_EAST",
  },
  {
    name: "伊斯坦布尔",
    lat: 41.01,
    lng: 28.98,
    region: "中东",
    regionGroup: "MIDDLE_EAST",
  },
  {
    name: "德黑兰",
    lat: 35.69,
    lng: 51.39,
    region: "中东",
    regionGroup: "MIDDLE_EAST",
  },
  {
    name: "莫斯科",
    lat: 55.75,
    lng: 37.62,
    region: "东欧",
    regionGroup: "EAST_EUROPE",
  },
  {
    name: "基辅",
    lat: 50.45,
    lng: 30.52,
    region: "东欧",
    regionGroup: "EAST_EUROPE",
  },
  {
    name: "伦敦",
    lat: 51.51,
    lng: -0.13,
    region: "西欧",
    regionGroup: "WEST_EUROPE",
  },
  {
    name: "巴黎",
    lat: 48.86,
    lng: 2.35,
    region: "西欧",
    regionGroup: "WEST_EUROPE",
  },
  {
    name: "柏林",
    lat: 52.52,
    lng: 13.4,
    region: "西欧",
    regionGroup: "WEST_EUROPE",
  },
  {
    name: "罗马",
    lat: 41.9,
    lng: 12.5,
    region: "南欧",
    regionGroup: "WEST_EUROPE",
  },
  {
    name: "马德里",
    lat: 40.42,
    lng: -3.7,
    region: "南欧",
    regionGroup: "WEST_EUROPE",
  },
  {
    name: "纽约",
    lat: 40.71,
    lng: -74.01,
    region: "北美",
    regionGroup: "NORTH_AMERICA",
  },
  {
    name: "洛杉矶",
    lat: 34.05,
    lng: -118.24,
    region: "北美",
    regionGroup: "NORTH_AMERICA",
  },
  {
    name: "芝加哥",
    lat: 41.88,
    lng: -87.63,
    region: "北美",
    regionGroup: "NORTH_AMERICA",
  },
  {
    name: "多伦多",
    lat: 43.65,
    lng: -79.38,
    region: "北美",
    regionGroup: "NORTH_AMERICA",
  },
  {
    name: "墨西哥城",
    lat: 19.43,
    lng: -99.13,
    region: "拉美",
    regionGroup: "LATIN_AMERICA",
  },
  {
    name: "圣保罗",
    lat: -23.55,
    lng: -46.63,
    region: "拉美",
    regionGroup: "LATIN_AMERICA",
  },
  {
    name: "布宜诺斯艾利斯",
    lat: -34.6,
    lng: -58.38,
    region: "拉美",
    regionGroup: "LATIN_AMERICA",
  },
  {
    name: "开罗",
    lat: 30.04,
    lng: 31.24,
    region: "北非",
    regionGroup: "AFRICA",
  },
  {
    name: "拉各斯",
    lat: 6.45,
    lng: 3.4,
    region: "西非",
    regionGroup: "AFRICA",
  },
  {
    name: "内罗毕",
    lat: -1.29,
    lng: 36.82,
    region: "东非",
    regionGroup: "AFRICA",
  },
  {
    name: "约翰内斯堡",
    lat: -26.2,
    lng: 28.05,
    region: "南非",
    regionGroup: "AFRICA",
  },
  {
    name: "悉尼",
    lat: -33.87,
    lng: 151.21,
    region: "大洋洲",
    regionGroup: "OCEANIA",
  },
  {
    name: "墨尔本",
    lat: -37.81,
    lng: 144.96,
    region: "大洋洲",
    regionGroup: "OCEANIA",
  },
  {
    name: "成都",
    lat: 30.57,
    lng: 104.07,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "乌鲁木齐",
    lat: 43.83,
    lng: 87.62,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "拉萨",
    lat: 29.65,
    lng: 91.11,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "昆明",
    lat: 25.04,
    lng: 102.68,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "广州",
    lat: 23.13,
    lng: 113.26,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "深圳",
    lat: 22.54,
    lng: 114.06,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "杭州",
    lat: 30.27,
    lng: 120.15,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "西安",
    lat: 34.26,
    lng: 108.94,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "重庆",
    lat: 29.56,
    lng: 106.55,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "武汉",
    lat: 30.59,
    lng: 114.31,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "长沙",
    lat: 28.23,
    lng: 112.94,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "南京",
    lat: 32.06,
    lng: 118.8,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "天津",
    lat: 39.14,
    lng: 117.18,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "青岛",
    lat: 36.07,
    lng: 120.38,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "大连",
    lat: 38.91,
    lng: 121.61,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "哈尔滨",
    lat: 45.8,
    lng: 126.53,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "厦门",
    lat: 24.48,
    lng: 118.09,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "三亚",
    lat: 18.25,
    lng: 109.51,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
  {
    name: "桂林",
    lat: 25.28,
    lng: 110.29,
    region: "东亚",
    regionGroup: "EAST_ASIA",
  },
];

export type AtlasCity = (typeof GLOBAL_CITIES)[number];
export type RiskLevel = "LOW" | "MEDIUM" | "HIGH";
export const levelText = { LOW: "低风险", MEDIUM: "中风险", HIGH: "高风险" };

export function riskLevelOf(snapshot?: {
  cii_score?: number;
  risk_level?: RiskLevel;
}) {
  if (snapshot?.risk_level && snapshot.risk_level in levelText)
    return snapshot.risk_level;
  const score = snapshot?.cii_score;
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  return score >= CII_HIGH_THRESHOLD
    ? "HIGH"
    : score >= CII_WARN_THRESHOLD
      ? "MEDIUM"
      : "LOW";
}

export function continent(city: AtlasCity) {
  if (city.regionGroup.endsWith("EUROPE")) return "欧洲";
  if (city.regionGroup.endsWith("AMERICA")) return "美洲";
  if (city.regionGroup === "AFRICA" || city.regionGroup === "MIDDLE_EAST")
    return "其他";
  return "亚太";
}

// Two representatives per region. Keep the actual destination in its regional pair.
export function globeDirectory(destination: AtlasCity) {
  const regions = new Set(GLOBAL_CITIES.map((city) => city.regionGroup));
  return [...regions].flatMap((region) => {
    const candidates = GLOBAL_CITIES.filter(
      (city) => city.regionGroup === region && city.name !== destination.name,
    );
    if (region === destination.regionGroup) candidates.unshift(destination);
    return candidates.slice(0, 2);
  });
}
