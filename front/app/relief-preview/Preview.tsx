'use client';
import dynamic from 'next/dynamic';
const View=dynamic(()=>import('../components/WorldSafetyGlobe'),{ssr:false});
export default function Preview(){return <View targetCity="西安" cityCoords={[108.94,34.34]} onClose={()=>history.back()} routePoints={[
{name:'浐灞湿地公园',lnglat:[109.02,34.42],day:1,transport:'驾车 25min'},
{name:'大明宫遗址',lnglat:[108.96,34.30],day:1,transport:'驾车 12min'},
{name:'永兴坊',lnglat:[108.97,34.27],day:1,transport:'步行 15min'},
{name:'钟楼',lnglat:[108.94,34.26],day:1,transport:'地铁 18min'},
{name:'陕西历史博物馆',lnglat:[108.95,34.22],day:1},
{name:'大雁塔',lnglat:[108.96,34.21],day:1,transport:'步行 10min'},
{name:'秦始皇帝陵博物院',lnglat:[109.28,34.38],day:2},
{name:'华清宫',lnglat:[109.21,34.36],day:2}
]} safetyInfo={{cii_score:15.2,risk_level:'LOW',is_estimated:true,source:'本地视觉验收示例数据',safety_advice:'这是视觉验收示例，非实时风险预测。'}} weatherCondition="示例：小雨 9°C" trafficSummary="示例：请以实时路况为准"/>}
