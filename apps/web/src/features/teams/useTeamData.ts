import { useEffect, useState } from 'react';
import { readTeamData, refreshTeamData, teamDataChanged, teamStatus } from './teamStore.ts';
export function useTeamData() {
  const [,render]=useState(0);
  useEffect(()=>{
    const update=()=>render(n=>n+1);
    window.addEventListener(teamDataChanged,update);
    void refreshTeamData();
    const focus=()=>{void refreshTeamData();};
    window.addEventListener('focus',focus);
    return()=>{window.removeEventListener(teamDataChanged,update);window.removeEventListener('focus',focus);};
  },[]);
  return {data:readTeamData(),...teamStatus()};
}
