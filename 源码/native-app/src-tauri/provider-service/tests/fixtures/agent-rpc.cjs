// No network or model SDK: exercises the JSON-RPC shapes of both official CLIs.
const readline=require('node:readline');
const scenario=process.argv[1]||'normal';
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
readline.createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line);
  const result=value=>send({jsonrpc:'2.0',id,result:value});
  if(method==='thread/start'){
    if(params.sandbox!=='read-only'||params.approvalPolicy!=='never'||params.ephemeral!==true)process.exit(4);
    return result({thread:{id:'fixture-thread'}});
  }
  if(method==='turn/start'){
    if(params.effort!=='high'||params.summary!=='auto')process.exit(5);
    const scope={threadId:'fixture-thread',turnId:'fixture-turn',itemId:'reasoning-1',summaryIndex:0};
    if(scenario==='remote-interrupted'){
      result({turn:{id:scope.turnId}});
      return send({method:'turn/completed',params:{threadId:scope.threadId,turn:{id:scope.turnId,status:'interrupted'}}});
    }
    if(scenario==='retry-success'||scenario==='retry-forever'){
      result({turn:{id:'fixture-turn'}});
      send({method:'error',params:{...scope,turnId:'foreign-turn',willRetry:false,error:{message:'PRIVATE_ERROR_MUST_NOT_LEAK',codexErrorInfo:'unauthorized'}}});
      send({method:'turn/completed',params:{threadId:scope.threadId,turn:{id:'foreign-turn',status:'failed',error:{message:'PRIVATE_ERROR_MUST_NOT_LEAK',codexErrorInfo:'unauthorized'}}}});
      const retry=()=>send({method:'error',params:{...scope,willRetry:true,error:{message:'PRIVATE_ERROR_MUST_NOT_LEAK',codexErrorInfo:{responseStreamDisconnected:{httpStatusCode:503}}}}});
      retry();
      if(scenario==='retry-forever'){setInterval(retry,5);return;}
      send({method:'item/agentMessage/delta',params:{...scope,turnId:'foreign-turn',delta:'FOREIGN_ANSWER_MUST_NOT_LEAK'}});
      send({method:'item/agentMessage/delta',params:{...scope,delta:'{"primary":"recovered"}'}});
      return send({method:'turn/completed',params:{threadId:scope.threadId,turn:{id:scope.turnId,status:'completed'}}});
    }
    if(scenario.startsWith('fatal-')){
      result({turn:{id:'fixture-turn'}});
      const info=scenario.slice(6);
      if(info==='contextWindowExceeded')return send({method:'turn/completed',params:{threadId:scope.threadId,turn:{id:scope.turnId,status:'failed',error:{message:'PRIVATE_ERROR_MUST_NOT_LEAK',codexErrorInfo:info}}}});
      return send({method:'error',params:{...scope,willRetry:false,error:{message:'PRIVATE_ERROR_MUST_NOT_LEAK',codexErrorInfo:info}}});
    }
    send({method:'item/reasoning/summaryTextDelta',params:{...scope,delta:'Checking the supplied '}});
    send({method:'item/reasoning/summaryTextDelta',params:{...scope,turnId:'other-turn',delta:'cross-turn leak'}});
    send({method:'item/reasoning/textDelta',params:{...scope,delta:'private raw reasoning'}});
    send({method:'item/started',params:{...scope,item:{id:'commentary',type:'agentMessage',phase:'commentary',text:''}}});
    send({method:'item/agentMessage/delta',params:{...scope,itemId:'commentary',delta:'ignore commentary'}});
    // Notification deliberately arrives before the RPC response.
    send({method:'item/agentMessage/delta',params:{...scope,delta:'{"primary":'}});
    result({turn:{id:'fixture-turn'}});
    send({method:'item/reasoning/summaryTextDelta',params:{...scope,delta:'evidence.'}});
    send({method:'item/completed',params:{threadId:'fixture-thread',turnId:'fixture-turn',item:{id:'reasoning-1',type:'reasoning',summary:['Checking the supplied evidence.'],content:['private raw reasoning']}}});
    send({method:'item/agentMessage/delta',params:{...scope,delta:'"fixture"}'}});
    return send({method:'turn/completed',params:{threadId:scope.threadId,turn:{id:scope.turnId,status:'completed'}}});
  }
  if(method==='session/new')return result({sessionId:'fixture-session'});
  if(method==='session/set_config_option'){if(!['model','thinking'].includes(params.configId)||params.value!==(params.configId==='model'?'fixture':'high'))process.exit(6);return result({});}
  if(method==='session/prompt'){
    send({method:'session/update',params:{sessionId:'other-session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'cross-session leak'}}}});
    send({method:'session/update',params:{sessionId:'fixture-session',update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'private Kimi thought'}}}});
    send({method:'session/update',params:{sessionId:'fixture-session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'{"primary":"fixture"}'}}}});
    return result({stopReason:'end_turn'});
  }
  result({});
});
