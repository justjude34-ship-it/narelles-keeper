!function(){function hide(){var btn=document.getElementById("btn-ara-voice");if(btn){try{btn.remove()}catch(e){btn.hidden=!0;btn.style.display="none"}}}
function hint(){var st=document.getElementById("ara-listen-status");if(st&&(!st.textContent||/Ara voice|Ara text on/i.test(st.textContent))){st.textContent="Tap Talk to Ara, then speak. Ara answers in text on screen."}}
function wire(){hide();hint()}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",wire);else wire();
}();
