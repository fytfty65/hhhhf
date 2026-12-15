'use client';

import { useState } from 'react';
import { BedDouble, Clock3, Wallet, Check } from 'lucide-react';
import type { TripOptions } from '../lib/planningStudio';
import styles from './PlanningStudio.module.css';

export default function TripOptionsPanel({days,options,save}:{days:number;options?:TripOptions;save:(value:TripOptions)=>void}) {
  const [value,setValue]=useState<TripOptions>(options||{});
  const stay=value.stay||{};
  const set=(patch:TripOptions)=>setValue(old=>({...old,...patch}));
  const lodging=(patch:TripOptions['stay'])=>set({stay:{...stay,...patch}});
  const reserve=(days-1)*(stay.rooms||1)*(stay.nightly||0);
  return <form className={styles.tripOptions} onSubmit={event=>{event.preventDefault(); save(value);}}>
    <h3><Clock3 size={16}/> 什么时候出发</h3>
    <div className={styles.paces}>{([['relaxed','松弛度假'],['steady','舒适漫游'],['deep','深度探索'],['fast','高效打卡']] as const).map(([id,title])=>
      <button key={id} type="button" aria-pressed={value.pace===id} onClick={()=>set({pace:value.pace===id?undefined:id})}>{title}</button>)}</div>
    <div className={styles.optionPair}>
      <label>每天最早出发<input type="time" value={value.departure||''} onChange={e=>set({departure:e.target.value})}/></label>
      <label>最后一天结束游玩<input type="time" value={value.returnBy||''} onChange={e=>set({returnBy:e.target.value})}/></label>
    </div>
    <p>不填也可以。写“晚点起床”会从 10:00 起安排，写“十点起床”会另外留 30 分钟准备。</p>
    <label>返程车站或机场<input maxLength={80} required={!!value.returnTime} placeholder="选填，请写全名，例如成都东站" value={value.returnStation||''} onChange={e=>set({returnStation:e.target.value})}/></label>
    <div className={styles.optionPair}>
      <label>车次或航班出发时间<input type="time" required={!!value.returnStation?.trim()} value={value.returnTime||''} onChange={e=>set({returnTime:e.target.value})}/></label>
      <label>提前到站（分钟）<input type="number" min={0} max={240} value={value.returnBuffer??40} onChange={e=>set({returnBuffer:e.target.value===''?undefined:Number(e.target.value)})}/></label>
    </div>
    <p>按你填写的班次倒推离开末站的时间。请根据车票或航班自行设置提前量。</p>
    <label>跨城怎么走<select value={value.intercity||''} onChange={e=>set({intercity:e.target.value})}><option value="">根据路程安排</option>{['高铁 / 火车','长途客车','飞机','自驾'].map(k=><option key={k}>{k}</option>)}</select></label>
    {days>1&&<>
      <h3><BedDouble size={16}/> 住在哪里 <small>{days-1} 晚</small></h3>
      <div className={styles.paces}>{['尽量连住','随行程移动','已订好','自行安排'].map(habit=><button key={habit} type="button" aria-pressed={(stay.habit||'尽量连住')===habit} onClick={()=>lodging({habit,address:''})}>{habit}</button>)}</div>
      {stay.habit==='已订好'&&<label>全程住处名称（会在行程里显示）<input required maxLength={80} placeholder="请填写酒店全名" value={stay.address||''} onChange={e=>lodging({address:e.target.value})}/></label>}
      {stay.habit!=='自行安排' && stay.habit!=='已订好'&&<>
        <div className={styles.optionPair}>
          <label>住宿类型<select value={stay.kind||''} onChange={e=>lodging({kind:e.target.value})}><option value="">不限</option>{['酒店','民宿','客栈','青年旅舍'].map(k=><option key={k}>{k}</option>)}</select></label>
          <label>优先住在<select value={stay.area||''} onChange={e=>lodging({area:e.target.value})}><option value="">两天都顺路</option>{['景区附近','市中心','交通便利','安静区域'].map(k=><option key={k}>{k}</option>)}</select></label>
        </div>
        <label>其他需要（到店前请核实）<input placeholder="例如停车、电梯、无烟房" value={stay.needs||''} maxLength={80} onChange={e=>lodging({needs:e.target.value})}/></label>
      </>}
      <div className={styles.optionPair}>
        <label>房间数量<input type="number" min={1} max={30} placeholder="1" value={stay.rooms||''} onChange={e=>lodging({rooms:Number(e.target.value)||undefined})}/></label>
        <label>每间每晚预留（元）<input type="number" min={1} max={999999} placeholder="可不填" value={stay.nightly||''} onChange={e=>lodging({nightly:Number(e.target.value)||undefined})}/></label>
      </div>
      {reserve>0&&<p>你为住宿预留了 ¥{reserve.toLocaleString()}，房价和余房需另行确认。</p>}
    </>}
    <h3><Wallet size={16}/> 旅行预算</h3>
    <label>所有人全程合计（元）<input type="number" min={1} max={9999999} placeholder="暂时不设上限" value={value.budget||''} onChange={e=>set({budget:Number(e.target.value)||undefined})}/></label>
    {value.budget&&reserve>value.budget?<p role="alert">住宿预留已超过总预算，请检查房间数量及金额。</p>:null}
    <button className={styles.confirm} type="submit">保存安排 <Check size={15}/></button>
  </form>;
}
