export const particleStyles = String.raw`
main[data-view="particles"]{max-width:none;padding:0;height:100%;overflow:hidden;display:flex;flex-direction:column}
.fx-workspace{display:flex;flex-direction:column;flex:1;min-height:0;height:100%;min-width:0}
.fx-subnav{flex:none;display:flex;align-items:center;gap:4px;padding:8px 18px;border-bottom:1px solid var(--border);background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(8px);z-index:5}
.fx-subnav button[role="tab"]{border:0;border-radius:var(--radius-sm);min-height:30px;padding:4px 14px;background:transparent;color:var(--muted);font-size:13px;font-weight:500}
.fx-subnav button[role="tab"]:hover:not(:disabled){background:var(--soft);color:var(--text)}
.fx-subnav button.is-active{background:var(--track-active);color:var(--text);font-weight:600}
.fx-subnav-spacer{margin-left:auto}
.fx-subnav-action{font-size:12px;padding:4px 10px;min-height:28px}
.fx-shell{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(355px,1fr);flex:1;min-height:0;background:var(--surface);container-type:inline-size}
.fx-editor-panel{flex:1;min-height:0;display:flex;flex-direction:column;background:#0e1012}
.fx-editor-frame{display:block;flex:1;width:100%;height:100%;min-height:0;border:0;background:#0e1012}
.fx-browser,.fx-details{display:flex;min-height:0;flex-direction:column;gap:12px;padding:18px;overflow:auto;min-width:0}
.fx-details{border-left:1px solid var(--border);background:color-mix(in srgb,var(--bg) 48%,var(--surface))}
.fx-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.fx-row button,.fx-row select{font-size:12px;padding:4px 10px;min-height:28px}
.fx-filters{display:grid;gap:8px}
.fx-filters .fx-row:first-of-type button{border-radius:var(--radius-pill)}
.fx-shell button[aria-pressed=true]{border-color:var(--primary);background:color-mix(in srgb,var(--primary) 10%,var(--soft));color:var(--text)}
.fx-meta,.fx-status{color:var(--muted);font-size:12px;overflow-wrap:anywhere}
.fx-status{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.fx-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,223px),1fr));align-content:start;gap:8px;overflow:auto;min-height:0;flex:1;padding-right:3px}
.fx-section-title{grid-column:1/-1;margin:8px 0 2px;font-size:12px;font-weight:600;color:var(--muted);display:flex;align-items:center;gap:8px}
.fx-section-title:first-child{margin-top:0}
.fx-card{padding:9px;gap:10px;justify-content:flex-start;text-align:left;min-width:0;background:transparent;border:1px solid var(--border);border-radius:10px;min-height:76px}
.fx-thumb{height:56px;width:76px;flex:none;display:grid;place-items:center;background:black;color:#b9bdc9;border-radius:6px;overflow:hidden;font-size:11px}
.fx-thumb img{width:100%;height:100%;object-fit:contain;min-height:0;grid-area:1/1}
.fx-thumb>*{grid-area:1/1}
.fx-info{min-width:0;display:grid;gap:4px}
.fx-info strong,.fx-info small{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.fx-tags{display:flex;gap:4px;overflow:hidden}
.fx-tags span{color:var(--muted);background:var(--soft);font-size:11px;padding:2px 5px;white-space:nowrap;border-radius:4px}
.fx-tags span:first-child{color:var(--text)}
.fx-stage{position:relative;min-height:240px;flex:1;max-height:540px;overflow:hidden;border-radius:12px;background:#101117;color:#c7cad5}
.fx-stage iframe,.fx-veil{position:absolute;inset:0;width:100%;height:100%;border:0}
.fx-veil{background:#101117;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;padding:16px;font-size:13px}
.fx-form{border-top:1px solid var(--border);padding-top:14px;display:grid;gap:8px;overflow-wrap:anywhere}
.fx-form input,.fx-filters input{width:100%;min-width:0}
.fx-form .fx-row input{flex:1 1 170px}
.fx-form .fx-row button{min-height:34px}
.fx-details strong{overflow-wrap:anywhere}
.fx-error{color:var(--red)}
.fx-list>.fx-status,.fx-list>.fx-more{grid-column:1/-1}
.fx-empty-card{grid-column:1/-1;display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:18px;border:1px dashed var(--border);border-radius:12px;background:color-mix(in srgb,var(--bg) 35%,var(--surface))}
.fx-auth-panel{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1px solid color-mix(in srgb,var(--primary) 35%,var(--border));border-radius:12px;background:color-mix(in srgb,var(--primary) 6%,var(--surface))}
.fx-auth-panel[hidden]{display:none}
.fx-auth-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.fx-auth-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.fx-auth-badge{font-size:11px;padding:2px 7px;border-radius:999px;background:var(--soft);color:var(--muted)}
.fx-auth-badge.is-warn{background:color-mix(in srgb,var(--red) 16%,transparent);color:var(--red)}
.fx-auth-link{font-size:12px;color:var(--primary);text-decoration:underline}
.fx-auth-note{margin:0;font-size:12px;color:var(--muted);line-height:1.5}
.fx-auth-waiting{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:8px;background:var(--soft);font-size:12px;color:var(--text)}
@container (max-width:1040px){.fx-thumb{width:60px;height:48px}.fx-tags{flex-wrap:wrap;max-height:21px}.fx-card{padding:7px;gap:7px}}
body:has(main[data-view="particles"]:not([hidden])) .mxs-corner-ornament{display:none}
@media(max-width:950px){main[data-view="particles"]{overflow:auto}.fx-shell{grid-template-columns:minmax(0,1fr);height:auto;min-height:100%}.fx-details{grid-row:1;border-left:none;border-bottom:1px solid var(--border)}.fx-stage{flex:none;height:33vh}.fx-list{overflow:visible}.fx-browser{overflow:visible}.fx-editor-panel{min-height:calc(100dvh - 110px)}}
`;

export const particleScript = String.raw`
let particleSession;
let particleSubtab = 'library';
let initialParticleTabConsumed = false;
function normalizeParticleTab(raw){
  if(raw === 'editor' || raw === 'studio') return 'effect-editor';
  if(['library','project','effect-editor'].includes(raw)) return raw;
  return '';
}
function particleSubtabTitle(){
  if(particleSubtab === 'effect-editor') return '粒子 / 粒子编辑器';
  if(particleSubtab === 'project') return '粒子 / 项目粒子';
  return '粒子 / 公共粒子库';
}
function cleanupParticles(){
  particleSession?.dispose();
  particleSession = null;
}
function leaveParticleEditor(reason){
  if(particleSession?.isBusy?.()){
    notify('粒子编辑器正在保存，请等待保存完成后再离开。','warning');
    return false;
  }
  if(!particleSession?.isDirty?.()) return true;
  return consoleConfirm({
    title: '放弃未保存的粒子修改？',
    message: '粒子编辑器有未保存修改。' + (reason || '离开当前页面') + '会丢弃这些修改，确定继续？',
    confirmText: '放弃并继续',
    tone: 'danger',
  }).then(confirmed => {
    if(!confirmed) return false;
    particleSession?.clearDirty?.();
    return true;
  });
}
function renderParticles(effectPath, requestedTab){
  const project = currentProject();
  const key = project?.valid ? selected : '';
  const resolveTab = () => {
    if(effectPath) return 'project';
    const explicit = normalizeParticleTab(requestedTab);
    if(explicit) return explicit;
    if(!initialParticleTabConsumed){
      initialParticleTabConsumed = true;
      const fromUrl = normalizeParticleTab(initialQuery.get('tab'));
      if(fromUrl) return fromUrl;
    }
    if(!key) return 'effect-editor';
    return normalizeParticleTab(particleSubtab) || 'library';
  };
  if(particleSession?.key === key && particleSession.workspace.isConnected){
    particleSession.switchTab(resolveTab(), effectPath);
    return;
  }
  cleanupParticles();
  const base = key ? projectPath(key,'/particles/') : '/api/particles/';
  const editorApiBase = key ? projectPath(key,'/particle-editor/') : '/api/particle-editor/';
  const workspace = node('section',undefined,'fx-workspace');
  const subnav = node('aside',undefined,'fx-subnav');
  subnav.setAttribute('role','tablist');
  subnav.setAttribute('aria-label','粒子二级页签');
  subnav.setAttribute('aria-orientation','horizontal');
  const shell = node('div',undefined,'fx-shell');
  const effectEditorPanel = node('div',undefined,'fx-editor-panel');
  effectEditorPanel.hidden = true;
  const browser = node('div',undefined,'fx-browser'), details = node('aside',undefined,'fx-details');
  const filters = node('div',undefined,'fx-filters');
  const status = node('div',undefined,'fx-status'), authPanel = node('section',undefined,'fx-auth-panel'), list = node('div',undefined,'fx-list');
  authPanel.hidden = true;
  const title = node('strong','选择特效'), stage = node('div',undefined,'fx-stage');
  const controls = node('div',undefined,'fx-row'), form = node('div',undefined,'fx-form');
  status.setAttribute('role','status');
  browser.append(filters,status,authPanel,list);
  details.append(title,stage,controls,form);
  shell.append(browser,details);
  workspace.append(subnav,shell,effectEditorPanel);
  replace($('view'),[workspace]);

  const category={combat:'战斗打击',magic:'法术能量',environment:'环境氛围',ui:'界面反馈',general:'通用特效'};
  const themes={ember_hellfire:'地狱余烬',storm_lightning:'雷霆风暴',void_abyss:'虚空深渊',arcane_astral:'奥术星界',solar_gold:'曜金圣光',azure_anime:'苍蓝动漫',soul_necrotic:'幽魂死灵',crimson_blood:'绯红鲜血',blight_venom:'剧毒瘟疫',sacred_radiance:'圣洁光辉',glacial_frost:'冰霜寒冰',cyber_cyan:'赛博青蓝',meadow_nature:'自然森语',sakura_cel:'樱花赛璐璐',earthen_rock:'大地岩石',mecha_amber:'机甲琥珀',plasma_magenta:'等离子品红',candy_prism:'糖果棱镜'};
  const families={df_melee_slash:'近战斩击',df_ground_slam:'震地裂隙',df_nova_burst:'环形冲击波',df_sky_pillar:'天降光柱',df_vortex_singularity:'引力漩涡',df_rune_circle:'地面法阵',df_projectile_impact:'弹道爆破',df_channel_spray:'引导喷涌',df_aura_shield:'护盾光环',df_status_debuff:'异常状态',df_boss_telegraph:'Boss 预警',df_dark_env_loot:'环境战利品',uni_anime_slash:'二次元刀光',uni_anime_magic:'二次元魔导',uni_scifi_weapon:'科幻武器',uni_scifi_tech:'科幻机甲',uni_casual_merge:'休闲合成',uni_gacha_reward:'抽卡奖励',uni_micro_interact:'微交互反馈',uni_micro_env:'小尺度环境'};
  const query = new URLSearchParams();
  let mode='library', closed=false, searchTimer, sequence=0, requestId=0, active, frame, ready=false, pending, watchdog, failed=false;
  let lastPreviewBundle=null, lastPreviewItemId=null;
  let effectEditorFrame=null, effectEditorReady=false, pendingEffectBundle=null, effectEditorDirty=false, effectEditorSaving=false, effectEditorDocGen=0, effectEditorVersion=0, openEditorSeq=0;
  const veil=node('div','请选择一个粒子特效','fx-veil');
  stage.append(veil);
  let previewRequest, listRequest;
  let authPollTimer = null;
  let authOnRecovered = null;
  let authDismissible = false;

  function isAuthError(err){
    if(!err) return false;
    if(err.status === 401 || err.status === 403) return true;
    if(err.code === 'MAKER_AUTH_REQUIRED' || err.code === 'MAKER_AUTH_REJECTED') return true;
    const msg = String(err.message || '');
    return /请先登录 Maker|配置 PAT|粒子库访问权限|Maker 登录状态/.test(msg);
  }
  function stopAuthPoll(){
    if(authPollTimer){ clearTimeout(authPollTimer); authPollTimer = null; }
  }
  function hideAuthPanel(){
    stopAuthPoll();
    authPanel.hidden = true;
    authPanel.replaceChildren();
    authOnRecovered = null;
    authDismissible = false;
  }
  function authQuerySuffix(){
    return key ? ('?project=' + encodeURIComponent(key)) : '';
  }
  async function showAuthPanel(reasonMessage, options = {}){
    stopAuthPoll();
    authOnRecovered = typeof options.onRecovered === 'function' ? options.onRecovered : () => load(1);
    authDismissible = options.dismissible === true;
    authPanel.hidden = false;
    authPanel.replaceChildren(
      node('div', undefined, 'fx-status')
    );
    authPanel.firstChild.append(node('span', undefined, 'loading-spinner'), node('span', '正在读取 Maker 登录状态…'));

    let snapshot = null;
    try{
      snapshot = await api('/api/maker-auth/status' + authQuerySuffix());
    }catch{
      snapshot = null;
    }
    if(closed || authPanel.hidden) return;
    renderAuthPanelContent(reasonMessage, snapshot);
  }
  function renderAuthPanelContent(reasonMessage, snapshot){
    authPanel.replaceChildren();
    const envLabel = snapshot?.env === 'rnd' ? 'RND 测试环境' : '正式环境';

    const head = node('div', undefined, 'fx-auth-head');
    const titleEl = node('strong', '需要登录 Maker');
    const badges = node('div', undefined, 'fx-auth-badges');
    badges.append(node('span', envLabel, 'fx-auth-badge'));
    badges.append(node('span', snapshot?.authenticated ? '登录已失效' : '未登录', 'fx-auth-badge is-warn'));
    head.append(titleEl, badges);
    authPanel.append(head);

    if(reasonMessage){
      authPanel.append(node('p', reasonMessage, 'fx-auth-note'));
    }

    const feedback = node('div', undefined, 'fx-status');
    const waitArea = node('div', undefined, 'fx-auth-waiting');
    waitArea.hidden = true;

    const loginBtn = button('登录 Maker', async () => {
      loginBtn.disabled = true;
      feedback.className = 'fx-status';
      feedback.textContent = '正在打开 Maker 登录授权页…';
      try{
        const res = await api('/api/maker-auth/login/start', {
          method: 'POST',
          body: { ...(key ? { project: key } : {}), force: true },
        });
        if(closed || authPanel.hidden) return;
        const session = res.session;
        if(session?.authUrl){
          try{ window.open(session.authUrl, '_blank', 'noopener,noreferrer'); }catch{}
        }
        feedback.textContent = '';
        enterWaitingState(session);
      }catch(e){
        if(closed) return;
        feedback.className = 'fx-status fx-error';
        feedback.textContent = e.message;
        loginBtn.disabled = false;
      }
    }, { className: 'primary' });

    const actionRow = node('div', undefined, 'fx-row');
    actionRow.append(loginBtn);
    if(authDismissible){
      actionRow.append(button('收起', () => hideAuthPanel()));
    }
    authPanel.append(actionRow, waitArea, feedback);

    function enterWaitingState(session){
      stopAuthPoll();
      waitArea.hidden = false;
      waitArea.replaceChildren();
      waitArea.append(
        node('span', undefined, 'loading-spinner'),
        node('span', '请在打开的页面完成 Maker 登录授权，完成后会自动恢复加载…')
      );
      if(session?.authUrl){
        const link = node('a', '重新打开登录页 ↗', 'fx-auth-link');
        link.href = session.authUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        waitArea.append(link);
      }
      const cancelBtn = button('取消', async () => {
        stopAuthPoll();
        waitArea.hidden = true;
        loginBtn.disabled = false;
        try{ await api('/api/maker-auth/login/cancel', { method: 'POST', body: {} }); }catch{}
      });
      waitArea.append(cancelBtn);

      const expectedId = session?.id;
      const poll = async () => {
        if(closed || authPanel.hidden) return;
        try{
          const next = await api('/api/maker-auth/login/status' + authQuerySuffix());
          if(closed || authPanel.hidden) return;
          const cur = next.loginSession;
          if(cur && (!expectedId || cur.id === expectedId)){
            if(cur.status === 'authorized'){
              stopAuthPoll();
              const cb = authOnRecovered || (() => load(1));
              hideAuthPanel();
              announce('Maker 登录成功，正在加载公共粒子库…');
              cb();
              return;
            }
            if(cur.status === 'expired' || cur.status === 'error' || cur.status === 'cancelled'){
              stopAuthPoll();
              waitArea.hidden = true;
              loginBtn.disabled = false;
              if(cur.error){
                feedback.className = 'fx-status fx-error';
                feedback.textContent = cur.error;
              }
              return;
            }
          }
        }catch{}
        authPollTimer = setTimeout(poll, 1200);
      };
      authPollTimer = setTimeout(poll, 1200);
    }

    if(snapshot?.loginSession?.status === 'pending'){
      loginBtn.disabled = true;
      enterWaitingState(snapshot.loginSession);
    }
  }

  function stopPreview(){
    previewRequest?.abort();
    previewRequest=null;
    pending=null;
    clearTimeout(watchdog);
    if(ready)send({type:'clearEffect'});
  }
  const send = message => frame?.contentWindow?.postMessage(message,'*');
  function control(action,value=0){send({type:'liveControl',requestId,action,value});}
  const play=button('暂停',()=>control('togglePlay'));
  const loop=button('循环',()=>{
    const on=loop.getAttribute('aria-pressed')!=='true';
    loop.setAttribute('aria-pressed',String(on));control('setLoop',Number(on));
  });
  loop.setAttribute('aria-pressed','true');
  function selectBox(label,items,onchange){
    const box=node('select');box.setAttribute('aria-label',label);
    for(const [value,text] of Object.entries(items)) box.append(new Option(text,value));
    box.onchange=()=>onchange(box.value);return box;
  }
  const speed=selectBox('播放速度',{'1':'1×','0.5':'0.5×','0.25':'0.25×','0.1':'0.1×'},value=>control('setSpeed',Number(value)));
  const camera=selectBox('视角',{1:'主视',2:'顶视',3:'侧视',4:'正视'},value=>control('setCamera',Number(value)));
  const clock=node('span','','fx-meta');
  const seek=node('input');seek.type='range';seek.step='0.01';seek.min='0';seek.value='0';seek.style.width='100%';seek.setAttribute('aria-label','播放进度');
  seek.oninput=()=>control('seek',Number(seek.value));
  controls.append(seek,play,button('重播',()=>control('replay')),loop,speed,camera,clock);

  function ensureEffectEditorFrame(){
    if(effectEditorFrame) return effectEditorFrame;
    const ef = node('iframe',undefined,'fx-editor-frame');
    ef.title = 'UrhoX 原生粒子分层编辑器';
    const qs = new URLSearchParams({ embedded: '1' });
    if(key) qs.set('project', key);
    if(project?.name) qs.set('projectName', project.name);
    ef.src = '/particle-editor/effect.html?' + qs.toString();
    effectEditorPanel.replaceChildren(ef);
    effectEditorFrame = ef;
    return ef;
  }
  function postEffectEditor(message){
    if(effectEditorFrame?.contentWindow && effectEditorReady){
      effectEditorFrame.contentWindow.postMessage(message, window.location.origin);
    }
  }
  async function openInEffectEditor(item, sourceMode){
    const seq = ++openEditorSeq;
    let confirmedDocGen = effectEditorDocGen;
    let confirmedVersion = effectEditorVersion;
    const confirmedDirty = effectEditorDirty;
    if(confirmedDirty){
      const ok = await consoleConfirm({
        title: '放弃未保存的粒子修改？',
        message: '粒子编辑器中还有未保存修改，打开新粒子「' + item.name + '」会覆盖当前编辑内容，确定继续？',
        confirmText: '放弃并打开',
        tone: 'danger',
      });
      if(!ok || closed || seq !== openEditorSeq) return;
      confirmedDocGen = effectEditorDocGen;
      confirmedVersion = effectEditorVersion;
    }
    try{
      let bundle = lastPreviewItemId === item.id && lastPreviewBundle ? lastPreviewBundle : null;
      if(!bundle){
        const endpoint = sourceMode === 'project'
          ? base + 'project/preview?path=' + encodeURIComponent(item.id)
          : base + 'preview?id=' + encodeURIComponent(item.id);
        bundle = await api(endpoint, { timeoutMs: 40000 });
        if(closed || seq !== openEditorSeq) return;
      }
      // If editor changed document or got new unsaved edits during fetch, re-confirm against latest state.
      if(effectEditorDirty && (!confirmedDirty || effectEditorDocGen !== confirmedDocGen || effectEditorVersion !== confirmedVersion)){
        const ok = await consoleConfirm({
          title: '放弃未保存的粒子修改？',
          message: '加载期间粒子编辑器出现了新的未保存修改，打开「' + item.name + '」会覆盖这些修改，确定继续？',
          confirmText: '放弃并打开',
          tone: 'danger',
        });
        if(!ok || closed || seq !== openEditorSeq) return;
        confirmedDocGen = effectEditorDocGen;
        confirmedVersion = effectEditorVersion;
      }
      const payload = {
        id: item.id,
        name: item.name,
        source: sourceMode === 'project' ? 'project' : 'library',
        sourcePath: sourceMode === 'project' ? item.id : undefined,
        slug: item.slug || (sourceMode === 'project' ? item.id.split('/').slice(-2, -1)[0] : undefined),
        entry: bundle.entry,
        duration: bundle.duration,
        files: bundle.files,
      };
      const loadMsg = {
        type: 'maker-effect-editor:load-bundle',
        bundle: payload,
        expectedDocGeneration: confirmedDocGen,
        expectedEditVersion: confirmedVersion,
      };
      pendingEffectBundle = loadMsg;
      switchTab('effect-editor');
      if(effectEditorFrame && effectEditorReady){
        pendingEffectBundle = null;
        postEffectEditor(loadMsg);
      }
    }catch(e){
      if(seq !== openEditorSeq) return;
      if(sourceMode === 'library' && isAuthError(e)){
        void showAuthPanel(e.message, { dismissible: true, onRecovered: () => void openInEffectEditor(item, sourceMode) });
      }
      notify('打开粒子编辑器失败：' + e.message);
    }
  }

  function apply(){
    if(!ready || !pending || failed) return;
    veil.textContent='正在准备特效…';
    const files=pending.files.map(f=>({path:f.path,data:Uint8Array.from(atob(f.data),c=>c.charCodeAt(0)).buffer}));
    frame.contentWindow.postMessage({type:'loadBundle',requestId,bundleId:active.id,entry:pending.entry,duration:pending.duration,preserve:false,targetTime:-1,files},'*',files.map(f=>f.data));
    pending=null;
  }
  function fail(message,restart=false,authErr=false){
    stopPreview();failed=true;controls.hidden=true;veil.hidden=false;
    if(restart){frame?.remove();frame=null;ready=false;}
    const actions = [node('span',message)];
    if(authErr && mode === 'library'){
      actions.push(button('登录 Maker',()=>{
        void showAuthPanel(message,{dismissible:true,onRecovered:()=>{ if(active) preview(active); else load(1); }});
      },{className:'primary'}));
    }else{
      actions.push(button('重试预览',()=>preview(active)));
    }
    veil.replaceChildren(...actions);
  }
  function onMessage(event){
    if(effectEditorFrame && event.source === effectEditorFrame.contentWindow && event.origin === window.location.origin){
      const payload = event.data;
      if(payload?.type === 'maker-effect-editor:ready'){
        effectEditorReady = true;
        if(pendingEffectBundle){
          const msg = pendingEffectBundle;
          pendingEffectBundle = null;
          postEffectEditor(msg);
        }
        if(mode !== 'effect-editor'){
          postEffectEditor({ type: 'maker-effect-editor:pause' });
        }
      }else if(payload?.type === 'maker-effect-editor:dirty'){
        effectEditorDirty = Boolean(payload.dirty);
        if(typeof payload.docGeneration === 'number') effectEditorDocGen = payload.docGeneration;
        if(typeof payload.editVersion === 'number') effectEditorVersion = payload.editVersion;
      }else if(payload?.type === 'maker-effect-editor:saving'){
        effectEditorSaving = Boolean(payload.saving);
      }else if(payload?.type === 'maker-effect-editor:saved' && payload.path){
        announce('已保存项目粒子：' + payload.path);
      }else if(payload?.type === 'maker-effect-editor:view-project' && payload.path){
        switchTab('project', payload.path);
      }else if(payload?.type === 'maker-effect-editor:switch-tab' && payload.tab){
        switchTab(payload.tab);
      }
      return;
    }
    if(!frame || event.source!==frame.contentWindow || event.origin!=='null') return;
    const m=event.data;
    if(!m || (m.requestId!=null && m.requestId!==requestId)) return;
    if(m.type==='engineReady'){ready=true;apply();return;}
    if(m.type==='liveError' && m.requestId==null){
      if(active) fail(typeof m.error==='string'?m.error:'引擎启动失败',true);
      else {frame.remove();frame=null;ready=false;}
      return;
    }
    if(!active || failed) return;
    if(m.type==='engineProgress' && typeof m.text==='string') veil.textContent=m.text || '正在加载引擎…';
    if(m.type==='liveKey' && m.eventType==='keydown' && !m.repeat){
      if(m.code==='Space') control('togglePlay');
      if(m.code==='KeyR') control('replay');
    }
    if(m.type==='liveError') fail(typeof m.error==='string'?m.error:'粒子预览失败');
    if(m.type==='warmupReady'){
      clearTimeout(watchdog);
      send({type:'startPlayback',requestId});
    }
    if(m.type==='liveState' && typeof m.time==='number' && typeof m.duration==='number'){
      veil.hidden=true;controls.hidden=false;
      play.textContent=m.paused?'播放':'暂停';
      seek.max=String(Math.max(m.duration,0.01));
      if(!seek.matches(':active'))seek.value=m.time;
      clock.textContent=m.time.toFixed(2)+' / '+m.duration.toFixed(2)+' s';
    }
  }
  window.addEventListener('message',onMessage);

  async function preview(item){
    const id=++requestId;
    stopPreview();previewRequest=new AbortController();
    controls.hidden=true;veil.hidden=false;veil.textContent='正在加载粒子资源…';
    watchdog=setTimeout(()=>fail('预览超时，请检查网络和浏览器 WebGPU 支持。',true),60000);
    failed=false;
    if(!frame){
      frame=node('iframe');frame.title='UrhoX 3D 粒子预览';frame.setAttribute('sandbox','allow-scripts');
      frame.allow='cross-origin-isolated';frame.src=base+'viewer';stage.prepend(frame);
    }
    try{
      const isLocal = mode === 'project';
      const data=await api(base+(isLocal?'project/preview?path=':'preview?id=')+encodeURIComponent(item.id),{timeoutMs:40000,controller:previewRequest});
      if(closed || id!==requestId || failed) return;
      lastPreviewBundle=data;lastPreviewItemId=item.id;
      pending=data;apply();
    }catch(e){if(!closed && !failed && id===requestId) fail(e.message, false, isAuthError(e));}
  }
  function select(item,card){
    active=item;
    list.querySelectorAll('.fx-card').forEach(c=>c.setAttribute('aria-pressed',String(c===card)));
    title.textContent=item.name;
    form.replaceChildren();
    if(mode === 'project'){
      const row = node('div',undefined,'fx-row');
      row.append(
        button('在粒子编辑器打开',()=>void openInEffectEditor(item,'project'),{className:'primary'}),
        button('复制路径',async()=>{
          try{await navigator.clipboard.writeText(item.id);announce('粒子路径已复制');}catch{notify('请手动选择路径复制');}
        },{icon:'copy'})
      );
      form.append(node('code',item.id,'fx-meta'),row);
    }else{
      const editRow = node('div',undefined,'fx-row');
      editRow.append(button('进入粒子编辑器（调层 / 时间轴 / 染色）',()=>void openInEffectEditor(item,'library'),{className:'primary'}));
      form.append(editRow);
      if(key){
        const slug=node('input'), line=node('div',undefined,'fx-row'), path=node('code',undefined,'fx-meta');
        slug.value=item.slug;slug.maxLength=64;slug.setAttribute('aria-label','导入目录名');
        const result=node('div',undefined,'fx-status');result.setAttribute('role','status');
        const submit=button('导入项目', async()=>{
          submit.disabled=slug.disabled=true;result.className='fx-status';result.textContent='正在导入…';
          try{
            const imported=await api(base+'import',{method:'POST',body:{id:item.id,slug:slug.value},timeoutMs:45000});
            if(closed)return;
            result.replaceChildren(node('span','已导入 '+imported.count+' 个文件'),button('查看项目粒子',()=>switchTab('project',imported.path)));
            if(!result.isConnected)announce('已导入 '+imported.path);
          }catch(e){
            result.classList.add('fx-error');
            if(isAuthError(e)){
              result.replaceChildren(
                node('span',e.message),
                button('登录 Maker',()=>void showAuthPanel(e.message,{dismissible:true,onRecovered:()=>load(1)}))
              );
            }else{
              result.textContent=e.message;
            }
            if(!closed&&!result.isConnected) notify(e.message);
          }
          finally{submit.disabled=slug.disabled=false;}
        });
        slug.oninput=()=>{path.textContent='assets/particle/'+slug.value+'/'+item.entryPath;result.textContent='';};slug.oninput();
        line.append(slug,submit);
        form.append(node('strong','直接导入到 '+project.name),path,line,result);
      }else{
        form.append(node('span','选择本地项目后可直接导入到项目；现在也可以先点击上方「进入分层编辑」预览和调整图层。','fx-meta'));
      }
    }
    preview(item);
  }
  function makeCard(item){
    const card=button(item.name,()=>select(item,card),{className:'fx-card'});
    const info=node('span',undefined,'fx-info');info.append(node('strong',item.name));
    card.replaceChildren();
    if(mode === 'project'){
      info.append(node('small',item.id,'fx-meta'));
    }else{
      const thumb=node('span',undefined,'fx-thumb');
      if(item.hasThumbnail){
        let attempt=0;
        const loadThumb=()=>{
          const img=node('img');img.alt='';img.loading='lazy';
          thumb.replaceChildren(node('span',undefined,'loading-spinner'),img);
          img.onload=()=>{thumb.querySelector('.loading-spinner')?.remove();};
          img.onerror=()=>{thumb.textContent='点击重试';thumb.onclick=e=>{e.stopPropagation();thumb.onclick=null;loadThumb();};};
          img.src=base+'thumbnail?id='+encodeURIComponent(item.id)+'&attempt='+attempt++;
        };
        loadThumb();
      } else thumb.append(icon('sparkles'));
      const tags=node('span',undefined,'fx-tags'), labels=item.tags || [];
      for(const label of [category[item.category],labels.map(t=>families[t]).find(Boolean),labels.find(t=>/[一-龥]/.test(t)),labels.map(t=>themes[t]).find(Boolean)].filter(Boolean).slice(0,3)) tags.append(node('span',label));
      info.append(tags);card.append(thumb);
    }
    card.append(info);return card;
  }
  function clearSelection(){
    requestId++;stopPreview();active=null;lastPreviewBundle=null;lastPreviewItemId=null;
    title.textContent='粒子预览';controls.hidden=true;form.replaceChildren();
    veil.hidden=false;veil.textContent='请选择一个粒子特效';
    list.replaceChildren();
  }
  async function load(pageNumber=1,focusPath,moreBtn){
    if(mode === 'effect-editor') return;
    const seq=++sequence;
    listRequest?.abort();listRequest=new AbortController();
    clearTimeout(searchTimer);
    if(pageNumber===1)clearSelection();
    if(moreBtn && moreBtn.isConnected){
      moreBtn.disabled=true;
      moreBtn.replaceChildren(node('span',undefined,'loading-spinner'),node('span','正在加载更多…'));
    }
    if(mode === 'project' && !key){
      status.textContent='';
      const card = node('div',undefined,'fx-empty-card');
      card.append(
        node('strong','尚未选择本地项目'),
        node('p','选择本地 Maker 项目后可扫描和编辑项目里的 .effect 粒子；现在也可以直接打开「粒子编辑器」预览与调参。','fx-meta'),
        node('div',undefined,'fx-row')
      );
      card.lastChild.append(
        button('打开粒子编辑器',()=>switchTab('effect-editor'),{className:'primary'}),
        button('选择本地项目',()=>navigate('projects'))
      );
      list.append(card);
      veil.textContent='选择本地项目或切换到粒子编辑器';
      return;
    }
    const isLocal = mode === 'project';
    status.replaceChildren(node('span',undefined,'loading-spinner'),node('span',isLocal?'正在扫描项目粒子…':'正在加载公共粒子库…'));
    try{
      if(isLocal){
        const data = await api(base+'project/list',{controller:listRequest});
        if(closed||seq!==sequence)return;
        moreBtn?.remove();
        const items=data.effects.map(id=>({id,name:id.split('/').pop(),kind:'effect'}));
        if(focusPath && !data.effects.includes(focusPath)) {
          items.unshift({id:focusPath,name:focusPath.split('/').pop(),kind:'effect'});
        }
        status.textContent='共 '+items.length+' 个 .effect 粒子'+(data.truncated?' · 扫描达到上限，仅显示部分结果':'');
        if(!items.length){
          const empty = node('div',undefined,'fx-empty-card');
          empty.append(
            node('strong','项目里还没有粒子特效'),
            node('p','可以从「公共粒子库」挑选并导入，或在「粒子编辑器」中打开本地 .effect / .zip 粒子包编辑后写入项目。','fx-meta'),
            node('div',undefined,'fx-row')
          );
          empty.lastChild.append(
            button('打开粒子编辑器',()=>switchTab('effect-editor'),{className:'primary'}),
            button('去公共粒子库',()=>switchTab('library'))
          );
          list.append(empty);
          return;
        }
        const cards = items.map(makeCard);
        list.append(...cards);
        const i = focusPath ? Math.max(0, items.findIndex(item=>item.id===focusPath)) : 0;
        select(items[i], cards[i]);
        list.scrollTop=0;
        if(focusPath) cards[i].scrollIntoView({block:'nearest'});
        return;
      }
      const qs=query.toString();
      const data=await api(base+'list?'+(qs?qs+'&':'')+'page='+pageNumber,{controller:listRequest});
      if(closed||seq!==sequence)return;
      moreBtn?.remove();
      hideAuthPanel();
      const items=data.particles;
      status.textContent='共 '+data.pagination.total+' 个特效';
      if(!items.length && pageNumber===1){
        list.append(node('p','没有符合条件的特效，请调整搜索或筛选条件。','fx-status'));return;
      }
      const cards=items.map(makeCard);list.append(...cards);
      if(pageNumber===1){
        select(items[0],cards[0]);list.scrollTop=0;
      }
      if(data.pagination.hasMore){
        const more=button('加载更多',()=>load(pageNumber+1,undefined,more),{className:'fx-more'});list.append(more);
      }
    }catch(e){
      if(!closed && seq===sequence){
        if(!isLocal && isAuthError(e)){
          status.replaceChildren();
          veil.textContent='登录 Maker 后即可预览公共粒子';
          void showAuthPanel(e.message,{dismissible:false,onRecovered:()=>load(pageNumber,focusPath,moreBtn)});
        }else{
          status.replaceChildren(node('span',e.message,'fx-error'),button('重试',()=>load(pageNumber,focusPath,moreBtn)));
        }
        if(moreBtn && moreBtn.isConnected){
          moreBtn.disabled=false;
          moreBtn.replaceChildren(node('span','加载失败，点击重试'));
        }
      }
    }
  }
  function change(field,value){
    if(value)query.set(field,value);else query.delete(field);
    load();
  }
  function chips(row,field,items){
    const group=[];
    for(const [value,label] of Object.entries(items)){
      const b=button(label,()=>{
        const next=query.get(field)===value?'':value;
        for(const other of group)other.setAttribute('aria-pressed',String(other.value===next));
        change(field,next);
      });
      b.value=value;b.setAttribute('aria-pressed',String(value===''));group.push(b);row.append(b);
    }
  }
  const search=node('input');search.type='search';search.placeholder='搜索公共粒子库…';search.maxLength=100;
  search.oninput=()=>{
    sequence++;clearTimeout(searchTimer);
    searchTimer=setTimeout(()=>change('q',search.value.trim()),200);
  };
  const first=node('div',undefined,'fx-row'),second=node('div',undefined,'fx-row');
  chips(first,'category',{'':'全部',...category});
  chips(second,'cadence',{oneshot:'瞬发',loop:'循环'});
  chips(second,'track',{dark_fantasy:'暗黑奇幻',maker_universal:'通用高频'});
  second.append(selectBox('色系',{'':'全部色系',...themes},value=>change('theme',value)));
  filters.append(search,first,second);

  const tabSpecs = [
    ['library', '公共粒子库'],
    ['project', '项目粒子'],
    ['effect-editor', '粒子编辑器'],
  ];
  const tabButtons = {};
  for(const [id, label] of tabSpecs){
    const b = button(label, () => switchTab(id));
    b.setAttribute('role','tab');
    b.dataset.fxTab = id;
    b.setAttribute('aria-selected','false');
    tabButtons[id] = b;
    subnav.append(b);
  }
  const spacer = node('span',undefined,'fx-subnav-spacer');
  const refreshBtn = button('刷新', () => load(), { className: 'fx-subnav-action' });
  subnav.append(spacer, refreshBtn);

  function switchTab(nextTab, focusPath){
    const resolved = normalizeParticleTab(nextTab) || 'library';
    const previous = mode;
    mode = resolved;
    particleSubtab = resolved;
    for(const [id, btn] of Object.entries(tabButtons)){
      const activeTab = id === mode;
      btn.setAttribute('aria-selected', String(activeTab));
      btn.classList.toggle('is-active', activeTab);
    }
    const isEffectEditor = mode === 'effect-editor';
    const isBrowser = !isEffectEditor;
    shell.hidden = !isBrowser;
    effectEditorPanel.hidden = !isEffectEditor;
    refreshBtn.hidden = !isBrowser;
    filters.hidden = mode !== 'library';
    if(mode !== 'library') hideAuthPanel();
    updateChrome();

    if(previous === 'effect-editor' && !isEffectEditor){
      postEffectEditor({ type: 'maker-effect-editor:pause' });
    }
    if(isEffectEditor){
      stopPreview();
      ensureEffectEditorFrame();
      postEffectEditor({ type: 'maker-effect-editor:resume' });
      return;
    }
    if(search.value.trim())query.set('q',search.value.trim());else query.delete('q');
    load(1, focusPath);
  }

  particleSession={
    key,
    workspace,
    switchTab,
    isDirty(){ return effectEditorDirty; },
    isBusy(){ return effectEditorSaving; },
    clearDirty(){ effectEditorDirty = false; },
    dispose(){
      closed=true;effectEditorDirty=false;effectEditorSaving=false;stopAuthPoll();listRequest?.abort();stopPreview();clearTimeout(searchTimer);
      list.replaceChildren();
      window.removeEventListener('message',onMessage);
      frame?.remove();
      effectEditorFrame?.remove();
      effectEditorFrame=null;
      effectEditorReady=false;
    }
  };
  switchTab(resolveTab(), effectPath);
}
`;
