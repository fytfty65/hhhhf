'use client';
import { useState } from 'react';
import JourneyPlanner, { type JourneyStop } from '../components/JourneyPlanner';
import { JourneySeasonProvider } from '../components/JourneySeasonProvider';
// Development-only fixtures; never used as production trip or weather data.
const routes: JourneyStop[] = [
  { name:'武威文庙', lnglat:[102.645,37.923], day:1, time:'09:00', category:'人文古迹', color:'#a25360', desc:'在古柏与碑刻之间，读一段凉州往事。预留充足时间，慢慢走过院落。', cost:'门票待确认', transport:'步行时间待确认' },
  { name:'西夏博物馆', lnglat:[102.646,37.922], day:1, time:'11:00', category:'博物馆', color:'#a25360', desc:'了解西夏的文字与历史，入馆时间及预约要求请以官方信息为准。', cost:'费用待确认', transport:'交通方式待确认' },
  { name:'南城门广场', lnglat:[102.639,37.920], day:1, time:'14:00', category:'城市漫步', color:'#a25360', desc:'把下午留给街巷与阳光，走累了就找一处小店坐坐。', cost:'0', transport:'交通方式待确认' },
  { name:'雷台汉墓', lnglat:[102.639,37.947], day:1, time:'16:00', category:'历史遗迹', color:'#a25360', desc:'沿着河西走廊的历史，认识这座城市的另一面。', cost:'门票待确认' },
  { name:'天梯山石窟', lnglat:[102.70,37.65], day:2, time:'09:30', category:'人文古迹', color:'#a25360', desc:'山水之间，留出完整的半天感受石窟艺术。请提前核实开放与交通信息。', cost:'门票待确认' },
  { name:'武威市博物馆', lnglat:[102.634,37.936], day:3, time:'10:00', category:'博物馆', color:'#a25360', desc:'旅程的最后一天，用一场展览慢慢收尾。', cost:'费用待确认' },
];
export default function Preview(){
  const [day,setDay]=useState(0),[selected,setSelected]=useState<number|null>(0),[visited,setVisited]=useState(new Set<string>()),[message,setMessage]=useState('');
  return <JourneySeasonProvider><JourneyPlanner city="武威" routes={routes} days={[1,2,3]} activeDayIndex={day} selectedIndex={selected} onSelect={setSelected} onDay={setDay} budgetTotal={null} members={[]} roomCode="" connected={false} comments={[]} onSave={async()=>false} onShare={()=>setMessage('预览不生成真实海报；正式行程连接已有分享功能。')} onBudget={()=>setMessage('预览不写入账本；正式行程使用真实预算接口。')} onBack={()=>history.back()} onTools={()=>setMessage('这是独立视觉预览，完整工具位于正式行程。')} onReset={()=>setMessage('预览不发起规划；正式行程将回到旅行想法页面。')} onSwap={()=>setMessage('预览不替换地点；正式行程将请求后端重新规划。')} onVisited={name=>setVisited(v=>new Set([...v,name]))} visited={visited} error={message} preview /></JourneySeasonProvider>;
}
