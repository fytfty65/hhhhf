'use client';
import { useState } from 'react';
import PlanningStudio from '../components/PlanningStudio';
export default function Preview(){
  const [intent,setIntent]=useState('想吃当地正宗老字号，不吃预制菜。下午留一点时间喝茶，走慢一点。');
  const [mode,setMode]=useState('coop'),[role,setRole]=useState('寻味探索'),[error,setError]=useState('');
  const [submitted,setSubmitted]=useState('');
  return <><PlanningStudio initialDestination="成都" userIntent={intent} setUserIntent={setIntent} activeMode={mode} activeRole={role} onModeChange={setMode} onRoleChange={setRole}
    roomCode="PREVIEW" members={[{id:'preview',name:'小萌',role,intent,avatarSeed:'preview'}]} user={{id:'preview',username:'preview',nickname:'小萌',avatarSeed:'preview',isLoggedIn:false}}
    connected followsHost={false} onBack={()=>{window.location.href='/';}} onSubmit={value=>{setSubmitted(value);setError('这是界面预览，已整理你的配置，未向规划服务提交。');}}
    generating={false} timedOut={false} elapsed={0} error={error} onRetry={()=>{}} onCancel={()=>{}} onReset={()=>setError('')}/>
    <span style={{position:'fixed',bottom:4,left:8,fontSize:8,color:'#747c74',pointerEvents:'none'}}>界面预览 · 示例房间与用户</span>
    {submitted&&<output hidden data-testid="submitted-studio-intent">{submitted}</output>}
  </>;
}
