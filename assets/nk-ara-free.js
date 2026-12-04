!function(){
var STATUS_IDLE="Tap Talk to Ara, then speak. Ara answers in text on screen.";
var history=[],reqId=0,audio=null;
function stopAudio(){if(audio){try{audio.pause()}catch(e){}audio=null}}
function setStatus(t){var st=document.getElementById("ara-listen-status");if(st&&t)st.textContent=t}
function remember(role,text){history.push({role:role,text:String(text||"").slice(0,400)});if(history.length>6)history=history.slice(-6)}
// Free replies via /api/ara. The existing local line is always the fallback
// (offline, no key, error, timeout). Audio only plays if the server returns it
// (data:audio/mpeg) through an Audio element; speechSynthesis stays muted.
window.__nkAraAsk=function(text,fallback,show){
  var my=++reqId;stopAudio();
  if(navigator.onLine===false||!window.fetch){show(fallback);return}
  setStatus("Ara is thinking\u2026");
  var ctrl=window.AbortController?new AbortController():null;
  var timer=setTimeout(function(){if(ctrl)ctrl.abort()},20000);
  function fail(){clearTimeout(timer);if(my!==reqId)return;show(fallback)}
  try{
    fetch("/api/ara",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
      signal:ctrl?ctrl.signal:undefined,
      body:JSON.stringify({text:text,history:history,hour:new Date().getHours(),wantAudio:true})
    }).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(d){
      clearTimeout(timer);if(my!==reqId)return;
      var reply=d&&d.ok&&typeof d.text==="string"?d.text.trim():"";
      if(!reply){show(fallback);return}
      remember("narelle",text);remember("ara",reply);
      show(reply);setStatus(STATUS_IDLE);
      if(d.audio){
        try{
          var a=new Audio("data:"+(d.audioType||"audio/mpeg")+";base64,"+d.audio);
          audio=a;
          a.onended=function(){if(audio===a)audio=null};
          a.onerror=function(){if(audio===a)audio=null};
          var p=a.play();if(p&&p.catch)p.catch(function(){if(audio===a)audio=null});
        }catch(e){audio=null}
      }
    }).catch(fail);
  }catch(e){fail()}
};
function wire(){var b=document.getElementById("btn-ara-mic");if(b&&!b.__araFree){b.__araFree=1;b.addEventListener("click",stopAudio,true)}}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",wire);else wire();
setTimeout(wire,500);
}();
